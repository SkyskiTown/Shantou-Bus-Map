/* Reusable audio clips. Audio files stay in IndexedDB, never in route JSON. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.Announce=factory();
})(typeof self!=='undefined'?self:this,function(){
'use strict';
const clean=v=>String(v??'').trim().normalize('NFKC');
const key=(kind,label)=>JSON.stringify([kind,clean(label)]);
const DEFAULT_TEMPLATE=[{kind:'station'},{kind:'prompt',label:'提示语'}];
const MAX_CLIP=15*1024*1024,MAX_TOTAL=100*1024*1024;
function validateTemplate(value){
  if(!Array.isArray(value)||!value.length||value.length>30)throw Error('报站顺序须有 1 至 30 个片段');
  return value.map(s=>{
    if(s?.kind==='station')return {kind:'station'};
    if(s?.kind==='prompt'&&typeof s.label==='string'&&clean(s.label)&&s.label.length<=300)return {kind:'prompt',label:clean(s.label)};
    throw Error('报站片段顺序无效');
  });
}
function resolveTemplate(template,station){
  return validateTemplate(template).map(s=>{
    const label=s.kind==='station'?clean(station):s.label;
    return {kind:s.kind,label,key:key(s.kind,label)};
  });
}
function stationList(route,direction){
  return (route?.[direction]?.stops||[]).map((s,i)=>({index:i+1,name:String(s.station||'').trim(),road:String(s.road||'').trim()})).filter(s=>s.name);
}
const clone=v=>JSON.parse(JSON.stringify(v));
let deps=null,dbPromise=null,clips=new Map(),template=clone(DEFAULT_TEMPLATE),ready=false;
let current=0,stations=[],ctx=null,sources=[],generation=0,timer=null,busy=false,uploading=false;
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const option=(v,s)=>'<option value="'+esc(v)+'">'+esc(s)+'</option>';
const msg=s=>{$('announce-message').textContent=s};
function db(){
  if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{
    const req=indexedDB.open('shantou-bus-announcement-audio-v1',1);
    req.onupgradeneeded=()=>{const d=req.result;d.createObjectStore('clips',{keyPath:'key'});d.createObjectStore('settings')};
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(Error('无法打开本机音频库'));req.onblocked=()=>reject(Error('音频库被其他页面占用，请关闭旧页面后重试'));
  });
  return dbPromise;
}
async function getAll(){
  const d=await db();
  return new Promise((resolve,reject)=>{
    const t=d.transaction(['clips','settings'],'readonly'),a=t.objectStore('clips').getAll(),b=t.objectStore('settings').get('template');
    t.oncomplete=()=>resolve({clips:a.result,template:b.result});t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error);
  });
}
async function write(mutator){
  const d=await db();
  return new Promise((resolve,reject)=>{
    const t=d.transaction(['clips','settings'],'readwrite');
    try{mutator(t.objectStore('clips'),t.objectStore('settings'))}catch(e){t.abort();reject(e)}
    t.oncomplete=()=>resolve();t.onerror=()=>reject(t.error||Error('音频保存失败'));t.onabort=()=>reject(t.error||Error('音频保存取消'));
  });
}
function route(){
  const v=$('announce-route').value;
  return v==='draft'?deps.draft():deps.routes().find(r=>'saved:'+r.id===v)||deps.draft();
}
function refresh(){
  if(!deps)return;
  const old=$('announce-route').value;
  $('announce-route').innerHTML=option('draft','当前草稿 · '+deps.routeText(deps.draft()))+deps.routes().map(r=>option('saved:'+r.id,deps.routeText(r))).join('');
  if([...$('announce-route').options].some(o=>o.value===old))$('announce-route').value=old;
  refreshStations(false);renderLibrary();
}
function refreshStations(reset=true){
  if(reset){stop();current=0}
  stations=stationList(route(),$('announce-direction').value);
  current=Math.max(0,Math.min(current,stations.length-1));renderPlayer();
}
function select(routeValue,direction,index){
  stop();if([...$('announce-route').options].some(o=>o.value===routeValue))$('announce-route').value=routeValue;
  $('announce-direction').value=direction==='inbound'?'inbound':'outbound';
  current=0;refreshStations(false);
  if(index!==undefined){const at=stations.findIndex(s=>s.index===index);if(at>=0)current=at}
  renderPlayer();
}
function setState(s){$('announce-play-state').textContent=s}
function renderPlayer(){
  const st=stations[current],next=stations[current+1];
  $('announce-position').textContent=st?(current+1)+' / '+stations.length:'0 / 0';
  $('announce-station-name').textContent=st?.name||'尚无站点';
  $('announce-next-name').textContent=next?'下一站：'+next.name:st?'终点站':'请先填写站名';
  $('announce-prev').disabled=!st||current===0;$('announce-next').disabled=!next;
  $('announce-play').disabled=!st||busy||!ready;$('announce-stop').disabled=!busy;
  $('audio-use-station').disabled=!st||uploading;
  $('announce-preview').innerHTML=st?resolveTemplate(template,st.name).map(s=>'<span class="audio-piece'+(!clips.has(s.key)?' missing':'')+'">'+esc(s.label)+(clips.has(s.key)?'':'（缺音频）')+'</span>').join('<span class="piece-plus">＋</span>'):'';
  $('announce-stations').innerHTML=stations.map((s,i)=>'<button type="button" class="announce-station'+(i===current?' selected':'')+'" data-station-index="'+i+'" aria-pressed="'+(i===current)+'"><b>'+s.index+'</b><span>'+esc(s.name)+'</span><small>'+esc(s.road||'')+'</small></button>').join('')||'<p class="field-note">该方向暂无已填写站点。</p>';
}
function renderLibrary(){
  const prompts=[...clips.values()].filter(c=>c.kind==='prompt').sort((a,b)=>a.label.localeCompare(b.label,'zh-CN'));
  const promptOptions=label=>{
    const choices=[...new Set([label,...prompts.map(c=>c.label)].filter(Boolean))];
    return choices.map(p=>option(p,p+(clips.has(key('prompt',p))?'':'（缺音频）'))).join('');
  };
  const pick=$('announce-prompt-choice');const old=pick.value;pick.innerHTML=promptOptions('提示语');if([...pick.options].some(o=>o.value===old))pick.value=old;
  $('announce-template').innerHTML=template.map((s,i)=>'<div class="template-row" data-template-index="'+i+'"><span class="template-order">'+(i+1)+'</span>'+(s.kind==='station'?'<strong>本站站名</strong>':'<label><span class="sr-only">提示语片段</span><select data-template-prompt>'+promptOptions(s.label)+'</select></label>')+'<div class="template-actions"><button type="button" class="small" data-template-action="up" '+(i===0?'disabled':'')+' aria-label="上移片段">↑</button><button type="button" class="small" data-template-action="down" '+(i===template.length-1?'disabled':'')+' aria-label="下移片段">↓</button><button type="button" class="small" data-template-action="delete" '+(template.length===1?'disabled':'')+'>删除</button></div></div>').join('');
  const list=[...clips.values()].sort((a,b)=>a.kind.localeCompare(b.kind)||a.label.localeCompare(b.label,'zh-CN'));
  const query=clean($('audio-search')?.value).toLowerCase(),filtered=list.filter(c=>c.label.toLowerCase().includes(query));
  $('audio-list').innerHTML=filtered.map(c=>'<div class="audio-asset"><span><strong>'+esc(c.label)+'</strong><small>'+ (c.kind==='station'?'站名':'提示语')+' · '+esc(c.filename)+' · '+Math.round(c.blob.size/1024)+' KB</small></span><button type="button" class="small" data-audio-action="play" data-audio-key="'+esc(c.key)+'">试听</button><button type="button" class="small" data-audio-action="delete" data-audio-key="'+esc(c.key)+'">删除</button></div>').join('')||'<p class="field-note">'+(list.length?'没有匹配片段':'暂未上传任何音频片段')+'</p>';
  renderPlayer();
}
async function changeTemplate(next){
  stop();if(!ready){msg('音频库尚未就绪');return}
  try{
    const checked=validateTemplate(next);
    await write((_,s)=>s.put(checked,'template'));
    template=checked;renderLibrary();msg('报站片段顺序已保存');
  }catch(e){msg('无法保存报站顺序：'+e.message);renderLibrary()}
}
function templateAction(i,action){
  const n=clone(template);
  if(action==='up'&&i>0)[n[i],n[i-1]]=[n[i-1],n[i]];
  else if(action==='down'&&i<n.length-1)[n[i],n[i+1]]=[n[i+1],n[i]];
  else if(action==='delete'&&n.length>1)n.splice(i,1);
  else return;
  changeTemplate(n);
}
function audioContext(){
  const AudioCtx=window.AudioContext||window.webkitAudioContext;if(!AudioCtx)throw Error('当前浏览器不支持音频拼接播放');
  return ctx||(ctx=new AudioCtx());
}
function stop(){
  generation++;clearTimeout(timer);timer=null;for(const src of sources){try{src.stop()}catch(_){}}sources=[];busy=false;
  if(deps){setState('就绪');renderPlayer()}
}
async function schedule(assets,onDone,token){
  const context=audioContext();
  // resume() is invoked before any asynchronous decode, from a user action.
  await context.resume();
  const buffers=await Promise.all(assets.map(async c=>context.decodeAudioData(await c.blob.arrayBuffer())));
  if(token!==generation)return;
  let start=context.currentTime+.06;
  sources=buffers.map((buffer,i)=>{
    const source=context.createBufferSource();source.buffer=buffer;source.connect(context.destination);
    if(i===buffers.length-1)source.onended=()=>{if(token===generation){sources=[];onDone()}};
    source.start(start);start+=buffer.duration;return source;
  });
  setState('播放中');
}
async function play(){
  stop();const st=stations[current];if(!st||!ready){msg('请先选择有效站点并加载音频库');return}
  const parts=resolveTemplate(template,st.name),missing=parts.filter(s=>!clips.has(s.key));
  if(missing.length){msg('缺少音频片段：'+missing.map(s=>s.label).join('、')+'。请上传或调整报站顺序。');return}
  const token=++generation;busy=true;setState('准备播放');renderPlayer();msg('');
  try{
    await schedule(parts.map(s=>clips.get(s.key)),()=>{
      if($('announce-auto').value==='1'&&current<stations.length-1){
        setState('等待下一站');const sec=Math.max(0,Math.min(120,Number($('announce-interval').value)||0));
        timer=setTimeout(()=>{if(token!==generation)return;current++;renderPlayer();play()},sec*1000);
      }else{busy=false;setState('播放完毕');renderPlayer()}
    },token);
  }catch(e){if(token===generation){stop();msg('播放失败：'+(e.message||'无法解码音频'))}}
}
function move(delta,autoPlay=false){stop();current=Math.max(0,Math.min(stations.length-1,current+delta));renderPlayer();if(autoPlay)play()}
async function previewClip(c){
  stop();const token=++generation;busy=true;setState('准备试听');renderPlayer();
  try{await schedule([c],()=>{busy=false;setState('试听完毕');renderPlayer()},token)}
  catch(e){if(token===generation){stop();msg('试听失败：'+e.message)}}
}
function totalSize(values){return [...values].reduce((n,c)=>n+c.blob.size,0)}
async function addClip(){
  if(!ready||uploading){msg('音频库尚未就绪或正在保存');return}
  const kind=$('audio-kind').value,label=clean($('audio-label').value),file=$('audio-file').files[0];
  if(!label||label.length>300||!file){msg('请填写片段名称并选择音频文件');return}
  if(file.size===0||file.size>MAX_CLIP){msg('每个音频文件必须小于或等于 15 MB');return}
  const k=key(kind,label),prior=clips.get(k);
  if(totalSize(clips.values())-(prior?.blob.size||0)+file.size>MAX_TOTAL){msg('音频库超过 100 MB，请先备份并减少素材');return}
  if(prior&&!confirm('替换同名音频片段「'+label+'」？旧音频将被替换，所有引用该片段的报站使用新音频。'))return;
  uploading=true;for(const id of ['audio-kind','audio-label','audio-file','audio-upload','audio-use-station'])$(id).disabled=true;
  msg('正在读取并保存音频：'+label);
  try{
    await audioContext().decodeAudioData(await file.arrayBuffer());
    const c={key:k,kind,label,filename:file.name.slice(0,300),blob:file};
    stop();await write(store=>store.put(c));clips.set(k,c);
    // If the initial generic prompt has not yet been uploaded, the first
    // real prompt can automatically fill that placeholder.
    if(kind==='prompt'&&label!=='提示语'&&[...clips.values()].filter(c=>c.kind==='prompt').length===1&&template.length===2&&template[0].kind==='station'&&template[1].kind==='prompt'&&template[1].label==='提示语'){
      const t=template.map(s=>s.kind==='prompt'&&s.label==='提示语'?{kind:'prompt',label}:s);
      await write((_,store)=>store.put(t,'template'));template=t;
    }
    $('audio-file').value='';renderLibrary();msg('音频片段已保存在本机：'+label);
  }catch(e){msg('无法保存音频，请检查文件格式、浏览器支持及存储空间：'+(e.message||'音频无法解码'))}
  finally{uploading=false;for(const id of ['audio-kind','audio-label','audio-file','audio-upload'])$(id).disabled=false;$('audio-use-station').disabled=!stations[current]}
}
async function deleteClip(c){
  if(!confirm('删除「'+c.label+'」的音频片段？报站顺序仍会保留该引用，请先确认已有备份。'))return;
  stop();try{await write(store=>store.delete(c.key));clips.delete(c.key);renderLibrary();msg('片段已删除')}catch(e){msg('删除失败：'+e.message)}
}
const blobData=blob=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(blob)});
async function exportAudio(){
  try{
    if(!ready)throw Error('音频库尚未就绪');
    const items=await Promise.all([...clips.values()].map(async c=>({kind:c.kind,label:c.label,filename:c.filename,data:await blobData(c.blob)})));
    const blob=new Blob([JSON.stringify({format:'shantou-bus-audio-library',version:1,template,clips:items})],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='汕头公交报站音频库.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);msg('已导出包含音频和报站顺序的备份');
  }catch(e){msg('无法导出音频备份：'+e.message)}
}
async function importAudio(file){
  if(!file||!ready)return;
  if(file.size>140*1024*1024){msg('音频备份过大');return}
  try{
    const p=JSON.parse(await file.text());
    if(p?.format!=='shantou-bus-audio-library'||p.version!==1||!Array.isArray(p.clips)||p.clips.length>10000)throw Error('不是有效的报站音频库备份');
    const t=validateTemplate(p.template),next=new Map(clips);
    for(const c of p.clips){
      if(!['station','prompt'].includes(c?.kind)||typeof c.label!=='string'||!clean(c.label)||c.label.length>300||typeof c.data!=='string'||!/^data:[^,]*;base64,/.test(c.data))throw Error('音频片段格式无效');
      // Parse the base64 without interpreting the backup as executable content.
      const raw=atob(c.data.split(',')[1]);if(!raw.length||raw.length>MAX_CLIP)throw Error('音频文件大小无效');
      const data=Uint8Array.from(raw,ch=>ch.charCodeAt(0)),blob=new Blob([data],{type:'application/octet-stream'});
      await audioContext().decodeAudioData(await blob.arrayBuffer());
      const label=clean(c.label),k=key(c.kind,label);
      next.set(k,{key:k,kind:c.kind,label,filename:String(c.filename||'音频').slice(0,300),blob});
      if(totalSize(next.values())>MAX_TOTAL)throw Error('合并后的音频库超过 100 MB');
    }
    if(!confirm('合并 '+p.clips.length+' 个音频片段？同名音频会被备份覆盖，报站顺序也将恢复为备份版本，其他音频保留。'))return;
    stop();await write((store,settings)=>{for(const c of next.values())store.put(c);settings.put(t,'template')});
    clips=next;template=t;renderLibrary();msg('音频库合并完成');
  }catch(e){msg('导入失败，原音频库未变更：'+e.message)}
  finally{$('audio-backup-file').value=''}
}
function init(options){
  deps=options;
  $('announce-route').onchange=()=>refreshStations();
  $('announce-direction').onchange=()=>refreshStations();
  $('announce-prev').onclick=()=>move(-1);$('announce-next').onclick=()=>move(1);
  $('announce-play').onclick=play;$('announce-stop').onclick=stop;
  $('announce-stations').onclick=e=>{const b=e.target.closest('[data-station-index]');if(!b)return;stop();current=Number(b.dataset.stationIndex);renderPlayer();play()};
  $('announce-template').onclick=e=>{const b=e.target.closest('[data-template-action]');if(b)templateAction(Number(b.closest('[data-template-index]').dataset.templateIndex),b.dataset.templateAction)};
  $('announce-template').onchange=e=>{if(!e.target.matches('[data-template-prompt]'))return;const t=clone(template);t[Number(e.target.closest('[data-template-index]').dataset.templateIndex)].label=e.target.value;changeTemplate(t)};
  $('announce-add-station').onclick=()=>changeTemplate([...template,{kind:'station'}]);
  $('announce-add-prompt').onclick=()=>changeTemplate([...template,{kind:'prompt',label:$('announce-prompt-choice').value||'提示语'}]);
  $('audio-use-station').onclick=()=>{const st=stations[current];if(st){$('audio-kind').value='station';$('audio-label').value=st.name}};
  $('audio-upload').onclick=addClip;$('audio-export').onclick=exportAudio;$('audio-import').onclick=()=>$('audio-backup-file').click();
  $('audio-backup-file').onchange=e=>importAudio(e.target.files[0]);
  $('audio-list').onclick=e=>{const b=e.target.closest('[data-audio-action]'),c=b&&clips.get(b.dataset.audioKey);if(c){if(b.dataset.audioAction==='play')previewClip(c);else deleteClip(c)}};
  if($('audio-search'))$('audio-search').oninput=renderLibrary;
  refresh();getAll().then(data=>{
    clips=new Map(data.clips.map(c=>[c.key,c]));if(data.template)template=validateTemplate(data.template);
    ready=true;renderLibrary();
  }).catch(e=>{msg('无法读取本机音频库：'+e.message);setState('不可用')});
}
return {init,refresh,select,play,stop,key,resolveTemplate,validateTemplate,stationList};
});
