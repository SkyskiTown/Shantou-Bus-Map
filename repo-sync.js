/* GitHub data sync: isolated public branch, no embedded/stored credential, no force pushes. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.RepoSync=factory();
})(typeof self!=='undefined'?self:this,function(){
'use strict';
const REPO='SkyskiTown/Shantou-Bus-Map',BRANCH='bus-data',BASE='https://api.github.com/repos/'+REPO;
const RAW_BASE='https://raw.githubusercontent.com/'+REPO+'/';
const ROUTES='data/routes.json',AUDIO='data/announcement.json',AUDIO_PATH=/^data\/audio\/[a-f0-9]{40}\.bin$/;
const STORAGE='shantou-bus-github-sync-v1',encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const isSha=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
const managed=p=>p===ROUTES||p===AUDIO||AUDIO_PATH.test(p);
const jsonBlob=value=>new Blob([JSON.stringify(value,null,2)+'\n'],{type:'application/json'});
async function gitSha(blob){
  const prefix=encoder.encode('blob '+blob.size+'\0'),raw=new Uint8Array(prefix.length+blob.size);
  raw.set(prefix);raw.set(new Uint8Array(await blob.arrayBuffer()),prefix.length);
  const hash=await crypto.subtle.digest('SHA-1',raw);
  return [...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join('');
}
function base64(bytes){
  let result='';for(let i=0;i<bytes.length;i+=32768)result+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(result);
}
function unbase64(s){
  if(typeof s!=='string')throw Error('仓库文件数据无效');
  return Uint8Array.from(atob(s.replace(/\s+/g,'')),ch=>ch.charCodeAt(0));
}
function createApi(token,fetcher=fetch){
  return async function(path,method='GET',body){
    if(typeof path!=='string'||!path.startsWith('/git/'))throw Error('不允许的 GitHub 请求');
    const headers={Accept:'application/vnd.github+json'};
    if(token)headers.Authorization='Bearer '+token;
    if(body!==undefined)headers['Content-Type']='application/json';
    let res;try{res=await fetcher(BASE+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',redirect:'error'})}
    catch(_){throw Object.assign(Error('GitHub 网络连接失败，请检查网络后重试'),{network:true})}
    if(!res.ok){
      const limited=res.status===429||res.headers?.get('x-ratelimit-remaining')==='0'||!!res.headers?.get('retry-after');
      const reading=method==='GET';
      const err=Error(limited?'GitHub API 请求频率受限，请稍后重试':res.status===401?'GitHub 授权无效或已过期':res.status===403?(reading?'GitHub API 读取受限（HTTP 403）':'GitHub 写入权限不足，请检查 Contents 写入权限和令牌有效期'):res.status===409||res.status===422?'GitHub 更新冲突或请求受限，请检查仓库后重试':'GitHub 请求失败（HTTP '+res.status+'）');
      err.status=res.status;throw err;
    }
    return res.json();
  };
}
async function remoteState(api){
  const ref=await api('/git/ref/heads/'+BRANCH),head=ref.object?.sha;
  if(!isSha(head))throw Error('无法确认数据分支版本');
  const commit=await api('/git/commits/'+head),tree=commit.tree?.sha;
  if(!isSha(tree))throw Error('数据分支目录无效');
  const data=await api('/git/trees/'+tree+'?recursive=1');
  if(data.truncated||!Array.isArray(data.tree))throw Error('仓库目录不完整，停止同步');
  const files=new Map(data.tree.filter(x=>x.type==='blob').map(x=>[x.path,x.sha]));
  const has=files.has(ROUTES)||files.has(AUDIO);
  if(has&&!(files.has(ROUTES)&&files.has(AUDIO)))throw Error('仓库资料不完整，停止覆盖，请先检查数据分支');
  return {head,tree,files,has};
}
async function desiredFiles(routes,audio){
  if(!audio||!Array.isArray(audio.clips)||!Array.isArray(audio.settings))throw Error('音频快照格式无效');
  const files=new Map(),records=[];
  for(const clip of audio.clips){
    const {blob,...meta}=clip;
    if(!(blob instanceof Blob)||blob.size<=0||blob.size>15*1024*1024)throw Error('音频快照大小无效');
    const sha=await gitSha(blob),path='data/audio/'+sha+'.bin';
    files.set(path,{sha,blob});
    records.push({...meta,path,sha,size:blob.size,mime:blob.type||'application/octet-stream'});
  }
  // Stable file order means no-op saves do not generate redundant commits.
  records.sort((a,b)=>a.key.localeCompare(b.key));
  for(const [path,value] of [[ROUTES,routes],[AUDIO,{format:'shantou-bus-repository-audio',version:1,settings:[...audio.settings].sort((a,b)=>String(a[0]).localeCompare(String(b[0]))),clips:records}]]){
    const blob=jsonBlob(value);if(blob.size>25*1024*1024)throw Error('资料索引超过 25 MB，请减少过大的文字资料');
    files.set(path,{sha:await gitSha(blob),blob});
  }
  return files;
}
async function pushSnapshot(api,remote,expected,routes,audio){
  if(remote.head!==expected)throw Error('仓库已有新版本，未覆盖：请先从仓库读取或明确选择覆盖');
  const desired=await desiredFiles(routes,audio),changes=[];
  for(const [path,{sha,blob}] of desired){
    if(remote.files.get(path)===sha)continue;
    const uploaded=await api('/git/blobs','POST',{encoding:'base64',content:base64(new Uint8Array(await blob.arrayBuffer()))});
    if(uploaded.sha!==sha)throw Error('上传文件校验失败，未更新分支');
    changes.push({path,mode:'100644',type:'blob',sha});
  }
  for(const path of remote.files.keys())if(managed(path)&&!desired.has(path))changes.push({path,mode:'100644',type:'blob',sha:null});
  if(!changes.length)return {head:remote.head,changed:false};
  const tree=await api('/git/trees','POST',{base_tree:remote.tree,tree:changes});
  if(!isSha(tree.sha))throw Error('无法建立资料目录');
  const actual=await api('/git/trees/'+tree.sha+'?recursive=1');
  if(actual.truncated||!Array.isArray(actual.tree))throw Error('无法校验资料目录');
  const actualFiles=new Map(actual.tree.filter(x=>x.type==='blob').map(x=>[x.path,x.sha]));
  for(const [path,{sha}] of desired)if(actualFiles.get(path)!==sha)throw Error('资料目录校验失败，未更新分支');
  for(const path of actualFiles.keys())if(managed(path)&&!desired.has(path))throw Error('资料目录删除校验失败，未更新分支');
  const commit=await api('/git/commits','POST',{message:'保存汕头公交线路及报站资料',tree:tree.sha,parents:[remote.head]});
  if(!isSha(commit.sha))throw Error('无法创建 GitHub 保存提交');
  const check=await api('/git/ref/heads/'+BRANCH);
  if(check.object?.sha!==expected)throw Error('同步期间仓库发生变化，未覆盖远程资料');
  const updated=await api('/git/refs/heads/'+BRANCH,'PATCH',{sha:commit.sha,force:false});
  if(updated.object?.sha!==commit.sha)throw Error('未确认 GitHub 保存成功');
  return {head:commit.sha,changed:true};
}
async function readFile(api,sha,max){
  if(!isSha(sha))throw Error('仓库文件标识无效');
  const f=await api('/git/blobs/'+sha);
  if(f.encoding!=='base64'||!Number.isInteger(f.size)||f.size>max||f.size<0)throw Error('仓库文件过大或无效');
  const bytes=unbase64(f.content),blob=new Blob([bytes]);
  if(bytes.length!==f.size||await gitSha(blob)!==sha)throw Error('仓库文件校验失败');
  return bytes;
}
async function decodeSnapshot(read,files){
  const routes=JSON.parse(decoder.decode(await read(ROUTES,files?.get(ROUTES),25*1024*1024)));
  const manifest=JSON.parse(decoder.decode(await read(AUDIO,files?.get(AUDIO),25*1024*1024)));
  if(manifest.format!=='shantou-bus-repository-audio'||manifest.version!==1||!Array.isArray(manifest.settings)||!Array.isArray(manifest.clips)||manifest.clips.length>10000)throw Error('音频索引格式无效');
  const cache=new Map(),clips=[];let total=0;
  for(const c of manifest.clips){
    if(!isSha(c.sha)||c.path!=='data/audio/'+c.sha+'.bin'||(files&&files.get(c.path)!==c.sha)||!Number.isInteger(c.size)||c.size<=0||c.size>15*1024*1024)throw Error('仓库音频索引校验失败');
    total+=c.size;if(total>100*1024*1024)throw Error('音频库超过 100 MB');
    if(!cache.has(c.sha))cache.set(c.sha,await read(c.path,c.sha,15*1024*1024));
    const bytes=cache.get(c.sha);if(bytes.length!==c.size)throw Error('仓库录音大小校验失败');
    const {path,sha,size,mime,...meta}=c;clips.push({...meta,blob:new Blob([bytes],{type:typeof mime==='string'?mime:'application/octet-stream'})});
  }
  return {routes,audio:{settings:manifest.settings,clips}};
}
async function pullSnapshot(api,remote){
  if(!remote.has)throw Error('数据分支尚无已保存资料');
  return decodeSnapshot((path,sha,max)=>readFile(api,sha,max),remote.files);
}
// Public raw reads never receive a token. With a verified API head, each
// payload is pinned to that immutable commit and checked against its tree.
// When the API itself is unavailable, read the branch and check both indexes
// again before restoring; do not pretend to know the head in this case.
let rawSequence=0;
async function readRawFile(path,ref,sha,max,fetcher=fetch){
  if(!managed(path)||!(ref===BRANCH||isSha(ref)))throw Error('公开资料文件路径无效');
  const live=ref===BRANCH,url=RAW_BASE+ref+'/'+path+(live?'?snapshot='+Date.now()+'-'+(++rawSequence):'');
  let res;try{res=await fetcher(url,{method:'GET',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'})}
  catch(_){throw Error('公开资料下载失败，请检查网络后重试')}
  if(!res.ok)throw Error('公开资料读取失败（HTTP '+res.status+'）');
  const declared=Number(res.headers?.get('content-length'));
  if(declared>max)throw Error('公开资料文件过大');
  const bytes=new Uint8Array(await res.arrayBuffer());
  if(bytes.length>max)throw Error('公开资料文件过大');
  const digest=await gitSha(new Blob([bytes]));
  if(sha&&digest!==sha)throw Error('公开资料文件校验失败，未恢复');
  return {bytes,sha:digest};
}
function validReadFiles(value){
  return !!value&&isSha(value.routes)&&isSha(value.audio);
}
function matchesReadFiles(remote,value){
  return remote.has&&validReadFiles(value)&&remote.files.get(ROUTES)===value.routes&&remote.files.get(AUDIO)===value.audio;
}
async function pullPublicSnapshot(remote=null,fetcher=fetch){
  if(remote&&!remote.has)throw Error('数据分支尚无已保存资料');
  const ref=remote?remote.head:BRANCH,readFiles={};
  const data=await decodeSnapshot(async(path,sha,max)=>{
    const f=await readRawFile(path,ref,sha,max,fetcher);
    if(path===ROUTES)readFiles.routes=f.sha;
    if(path===AUDIO)readFiles.audio=f.sha;
    return f.bytes;
  },remote?.files);
  if(!remote){
    // Audio files are content-addressed and verified above. A second, fresh
    // read of both indexes prevents restoring a moving branch unnoticed.
    const [routes,audio]=await Promise.all([readRawFile(ROUTES,ref,null,25*1024*1024,fetcher),readRawFile(AUDIO,ref,null,25*1024*1024,fetcher)]);
    if(routes.sha!==readFiles.routes||audio.sha!==readFiles.audio)throw Error('恢复期间仓库资料已改变，请重试');
  }
  return {data,head:remote?.head||null,readFiles:remote?null:readFiles,publicRead:true};
}
const canFallback=e=>e.network||[401,403,429,500,502,503,504].includes(e.status);
async function restoreSnapshot(reader,fetcher=fetch,onFallback=()=>{}){
  let remote=null;
  try{
    remote=await remoteState(reader);
    return {data:await pullSnapshot(reader,remote),head:remote.head,readFiles:null,publicRead:false};
  }catch(e){
    // Never retry integrity/format errors as though they were API limits.
    if(!canFallback(e))throw e;
    onFallback();
    return pullPublicSnapshot(remote,fetcher);
  }
}
// UI orchestration. A token exists only in this page's closure.
let deps=null,api=null,expected=null,busy=false,paused=false,revision=0,timer=null,pending=false,restoring=false,connected=false,prefs={head:null,readFiles:null,drafts:true,pending:false};
const $=id=>document.getElementById(id);
function storePrefs(){
  try{localStorage.setItem(STORAGE,JSON.stringify(prefs))}catch(_){}
}
function status(message,kind='idle'){
  if(!deps)return;
  $('repo-status').textContent=message;$('repo-status').dataset.state=kind;
  $('repo-sync-open').textContent=kind==='ok'?'GitHub 已同步':kind==='error'?'GitHub 待处理':kind==='working'?'GitHub 同步中':'GitHub 同步';
  $('repo-connect').disabled=busy||connected;
  $('repo-disconnect').disabled=!connected||busy;
  $('repo-sync-now').disabled=!connected||busy||paused;
  $('repo-pull').disabled=busy;
  $('repo-overwrite').disabled=!connected||busy;
  $('repo-token').disabled=busy||connected;
  $('repo-public').disabled=busy||connected;
  $('repo-drafts').disabled=busy;
}
function setPending(value){pending=value;prefs.pending=value;storePrefs()}
function changed(kind='data'){
  if(!deps||restoring)return;
  if(kind==='draft'&&!prefs.drafts)return;
  revision++;setPending(true);
  clearTimeout(timer);
  if(!connected){status('本机资料已保存，尚未同步 GitHub','idle');return}
  if(paused){status('本机存在待同步资料，请先处理仓库版本冲突','error');return}
  if(!busy){status('本机资料已保存，排队提交 GitHub','working');timer=setTimeout(syncNow,kind==='draft'?3500:600)}
}
async function syncNow(force=false){
  if(!connected||busy||paused&&!force)return;
  clearTimeout(timer);busy=true;const at=revision;status('正在提交线路、报站设置与音频至 GitHub…','working');
  try{
    const remote=await remoteState(api);
    if(!force&&expected!==remote.head)throw Object.assign(Error('仓库已出现新版本，未覆盖本机或仓库资料；请先从仓库读取或明确覆盖'),{conflict:true});
    if(force){
      if(!confirm('确定用当前本机全部资料替换 GitHub 数据分支中的当前快照？旧版本仍留在 Git 历史，请先备份。')){status('已取消覆盖，现有资料未变更',paused?'error':'idle');return}
      expected=remote.head;
    }
    const snapshot=deps.routes(prefs.drafts),audio=await deps.audio();
    const result=await pushSnapshot(api,remote,expected,snapshot,audio);
    expected=result.head;prefs.head=result.head;prefs.readFiles=null;paused=false;setPending(revision!==at);
    status(pending?'GitHub 已保存一版，仍有待同步修改':'GitHub 已同步 · '+result.head.slice(0,8),pending?'working':'ok');
  }catch(e){paused=!!e.conflict||/仓库.*变|更新冲突|未覆盖/.test(e.message);setPending(true);status(e.message,'error')}
  finally{busy=false;status($('repo-status').textContent,$('repo-status').dataset.state);if(pending&&!paused&&connected&&revision!==at)timer=setTimeout(syncNow,800)}
}
async function connect(){
  if(busy||connected)return;
  if(!$('repo-public').checked){status('请先确认了解公开仓库与提交历史的公开性','error');return}
  const token=$('repo-token').value.trim();$('repo-token').value='';
  if(!token){status('请在此页面填写限定本仓库的 GitHub 访问令牌','error');return}
  api=createApi(token);busy=true;status('正在检查 GitHub 数据分支…','working');
  try{
    const remote=await remoteState(api);
    expected=remote.head;connected=true;
    // A read-only fallback has no trusted branch head. Only resume writing
    // when the authenticated Git tree matches both downloaded indexes.
    if(matchesReadFiles(remote,prefs.readFiles)){prefs.head=remote.head;prefs.readFiles=null;storePrefs()}
    if(remote.has&&prefs.head!==remote.head){
      paused=true;status('仓库已有资料；请先从 GitHub 恢复，或确认用本机资料覆盖。未自动上传。','error');
    }else if(remote.has&&!pending){paused=false;status('GitHub 已连接 · '+remote.head.slice(0,8),'ok')}else{paused=false;setPending(true);status('已连接，准备同步本机全部资料','working')}
  }catch(e){api=null;connected=false;status(e.message,'error')}
  finally{busy=false;status($('repo-status').textContent,$('repo-status').dataset.state)}
  if(connected&&!paused&&pending)syncNow();
}
async function pull(){
  if(busy)return;
  if(!confirm('从 GitHub 读取将替换本机当前线路、草稿和整个音频库（包括报站格式和借用规则）。未同步修改将丢失，请先导出备份。是否继续？'))return;
  clearTimeout(timer);busy=true;restoring=true;status('正在下载并校验 GitHub 资料…','working');
  let applying=false;
  try{
    const reader=api||createApi(''),result=await restoreSnapshot(reader,fetch,()=>status('GitHub API 暂不可用，正在从公开文件下载并校验…','working'));
    applying=true;await deps.restore(result.data);
    expected=result.head;prefs.head=result.head;prefs.readFiles=result.readFiles;
    paused=connected&&!result.head;setPending(false);
    status(result.head?'已从 GitHub 恢复 · '+result.head.slice(0,8):'已从 GitHub 公开文件恢复；未确认提交版本，'+(connected?'请断开并重新连接以校验版本后同步':'连接写入时将校验仓库版本'),result.head?'ok':'idle');
  }catch(e){status('恢复失败：'+e.message+(applying?'':'；本机原有资料未覆盖'),'error')}
  finally{busy=false;restoring=false;status($('repo-status').textContent,$('repo-status').dataset.state)}
}
function init(options){
  deps=options;
  try{const p=JSON.parse(localStorage.getItem(STORAGE)||'{}');prefs={head:isSha(p.head)?p.head:null,readFiles:!isSha(p.head)&&validReadFiles(p.readFiles)?p.readFiles:null,drafts:p.drafts!==false,pending:!!p.pending}}catch(_){}
  pending=prefs.pending;
  $('repo-drafts').checked=prefs.drafts;
  $('repo-drafts').onchange=()=>{prefs.drafts=$('repo-drafts').checked;changed('data');storePrefs()};
  // A fixed dialog is positioned relative to the layout viewport by CSS.
  // On mobile that viewport can differ from what is visible after zoom,
  // navigation-bar movement, or the software keyboard; track its real bounds.
  const dialog=$('repo-dialog');
  const updateDialogViewport=()=>{
    const vv=window.visualViewport;
    const w=vv?.width||window.innerWidth,h=vv?.height||window.innerHeight;
    const x=vv?.offsetLeft||0,y=vv?.offsetTop||0;
    dialog.style.setProperty('--repo-vv-width',w+'px');
    dialog.style.setProperty('--repo-vv-height',h+'px');
    dialog.style.setProperty('--repo-vv-center-x',(x+w/2)+'px');
    dialog.style.setProperty('--repo-vv-center-y',(y+h/2)+'px');
  };
  const updateOpenDialog=()=>{if(dialog.open)updateDialogViewport()};
  window.addEventListener('resize',updateOpenDialog);
  window.visualViewport?.addEventListener('resize',updateOpenDialog);
  window.visualViewport?.addEventListener('scroll',updateOpenDialog);
  $('repo-sync-open').onclick=()=>{
    if(dialog.open)return;
    // Clear a stale horizontal document scroll without changing vertical position.
    if(window.scrollX&&(!window.visualViewport||window.visualViewport.scale===1))window.scrollTo(0,window.scrollY);
    updateDialogViewport();
    dialog.showModal();
    dialog.scrollTop=0;
    updateDialogViewport();
    window.requestAnimationFrame(updateOpenDialog);
  };
  $('repo-close').onclick=()=>$('repo-dialog').close();
  $('repo-dialog').addEventListener('close',()=>{$('repo-token').value=''});
  $('repo-connect').onclick=connect;$('repo-sync-now').onclick=()=>syncNow();
  $('repo-overwrite').onclick=()=>syncNow(true);$('repo-pull').onclick=pull;
  $('repo-disconnect').onclick=()=>{clearTimeout(timer);api=null;connected=false;expected=null;paused=false;$('repo-public').checked=false;status('已断开授权，后续保存仅在本机','idle')};
  window.addEventListener('beforeunload',e=>{if(connected&&(busy||pending)){e.preventDefault();e.returnValue=''}});
  status(pending?'本机有待同步资料，请连接 GitHub':'未授权 GitHub 写入；可读取公开数据分支','idle');
}
return {init,changed,createApi,gitSha,remoteState,desiredFiles,pushSnapshot,pullSnapshot,pullPublicSnapshot,restoreSnapshot,matchesReadFiles,managed,REPO,BRANCH};
});
