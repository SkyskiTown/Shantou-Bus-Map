/* Reusable audio clips. Audio files stay in IndexedDB, never in route JSON. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.Announce=factory();
})(typeof self!=='undefined'?self:this,function(){
'use strict';
const clean=v=>String(v??'').trim().normalize('NFKC');
// Empty scope is the pre-V9.3 global library. Its original keys are
// deliberately unchanged so a software upgrade never overwrites old audio.
const GLOBAL_SCOPE='';
function scopeForRoute(route){
  const company=clean(route?.company),period=clean(route?.period);
  return company||period?JSON.stringify([company,period]):GLOBAL_SCOPE;
}
function validScope(value){
  if(value===GLOBAL_SCOPE)return value;
  if(typeof value!=='string'||value.length>2500)throw Error('报站方案格式无效');
  let parts;try{parts=JSON.parse(value)}catch(_){throw Error('报站方案格式无效')}
  if(!Array.isArray(parts)||parts.length!==2||parts.some(p=>typeof p!=='string'||p.length>200)||scopeForRoute({company:parts[0],period:parts[1]})!==value)throw Error('报站方案格式无效');
  return value;
}
function scopeLabel(scope){
  if(!scope)return '通用素材（旧版）';
  const [company,period]=JSON.parse(scope);
  return (company||'未标注公司')+' · '+(period||'未标注时期');
}
const key=(kind,label,scope=GLOBAL_SCOPE)=>scope?JSON.stringify(['scope',scope,kind,clean(label)]):JSON.stringify([kind,clean(label)]);
const templateStorageKey=scope=>scope?'template:'+scope:'template';
const clipScope=c=>c.scope||GLOBAL_SCOPE;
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
function resolveTemplate(template,station,scope=GLOBAL_SCOPE){
  return validateTemplate(template).map(s=>{
    const label=s.kind==='station'?clean(station):s.label;
    return {kind:s.kind,label,key:key(s.kind,label,scope)};
  });
}
function stationList(route,direction){
  return (route?.[direction]?.stops||[]).map((s,i)=>({index:i+1,name:String(s.station||'').trim(),road:String(s.road||'').trim()})).filter(s=>s.name);
}
const clone=v=>JSON.parse(JSON.stringify(v));
let deps=null,dbPromise=null,clips=new Map(),templates=new Map(),scope=GLOBAL_SCOPE,template=clone(DEFAULT_TEMPLATE),ready=false;
const scopedClips=()=>[...clips.values()].filter(c=>clipScope(c)===scope);
const getTemplate=s=>clone(templates.get(s)||DEFAULT_TEMPLATE);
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
    const t=d.transaction(['clips','settings'],'readonly'),a=t.objectStore('clips').getAll(),settings=t.objectStore('settings'),keys=settings.getAllKeys(),values=settings.getAll();
    t.oncomplete=()=>resolve({clips:a.result,settings:keys.result.map((k,i)=>[k,values.result[i]])});t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error);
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
function profileOptions(reset=false){
  const select=$('announce-profile'),old=reset?'auto':select.value,automatic=scopeForRoute(route()),priorScope=scope;
  const scopes=[...new Set([GLOBAL_SCOPE,...deps.routes().map(scopeForRoute),scopeForRoute(deps.draft()),...[...clips.values()].map(clipScope),...templates.keys()])];
  select.innerHTML=option('auto','自动 · '+scopeLabel(automatic))+scopes.map(s=>option('profile:'+s,scopeLabel(s))).join('');
  if([...select.options].some(o=>o.value===old))select.value=old;
  const v=select.value;scope=v.startsWith('profile:')?v.slice(8):automatic;
  template=getTemplate(scope);
  if(priorScope!==scope&&!uploading){$('audio-file').value='';$('audio-label').value='';if($('audio-search'))$('audio-search').value=''}
  $('announce-profile-label').textContent='当前报站方案：'+scopeLabel(scope);
  $('audio-profile-label').textContent='素材保存到：'+scopeLabel(scope);
}
function chooseProfile(reset=false){
  stop();profileOptions(reset);renderLibrary();msg('');
}
function refresh(){
  if(!deps)return;
  const old=$('announce-route').value;
  $('announce-route').innerHTML=option('draft','当前草稿 · '+deps.routeText(deps.draft()))+deps.companyRouteOptions(deps.routes());
  if([...$('announce-route').options].some(o=>o.value===old))$('announce-route').value=old;
  profileOptions(true);refreshStations(false);renderLibrary();
}
function refreshStations(reset=true){
  if(reset){stop();current=0}
  stations=stationList(route(),$('announce-direction').value);
  current=Math.max(0,Math.min(current,stations.length-1));renderPlayer();
}
function select(routeValue,direction,index){
  stop();if([...$('announce-route').options].some(o=>o.value===routeValue))$('announce-route').value=routeValue;
  $('announce-direction').value=direction==='inbound'?'inbound':'outbound';
  current=0;profileOptions(true);refreshStations(false);renderLibrary();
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
  $('announce-preview').innerHTML=st?resolveTemplate(template,st.name,scope).map(s=>'<span class="audio-piece'+(!clips.has(s.key)?' missing':'')+'">'+esc(s.label)+(clips.has(s.key)?'':'（缺音频）')+'</span>').join('<span class="piece-plus">＋</span>'):'';
  $('announce-stations').innerHTML=stations.map((s,i)=>'<button type="button" class="announce-station'+(i===current?' selected':'')+'" data-station-index="'+i+'" aria-pressed="'+(i===current)+'"><b>'+s.index+'</b><span>'+esc(s.name)+'</span><small>'+esc(s.road||'')+'</small></button>').join('')||'<p class="field-note">该方向暂无已填写站点。</p>';
}
function renderLibrary(){
  const prompts=scopedClips().filter(c=>c.kind==='prompt').sort((a,b)=>a.label.localeCompare(b.label,'zh-CN'));
  const promptOptions=label=>{
    const choices=[...new Set([label,...prompts.map(c=>c.label)].filter(Boolean))];
    return choices.map(p=>option(p,p+(clips.has(key('prompt',p,scope))?'':'（缺音频）'))).join('');
  };
  const pick=$('announce-prompt-choice');const old=pick.value;pick.innerHTML=promptOptions('提示语');if([...pick.options].some(o=>o.value===old))pick.value=old;
  $('announce-template').innerHTML=template.map((s,i)=>'<div class="template-row" data-template-index="'+i+'"><span class="template-order">'+(i+1)+'</span>'+(s.kind==='station'?'<strong>本站站名</strong>':'<label><span class="sr-only">提示语片段</span><select data-template-prompt>'+promptOptions(s.label)+'</select></label>')+'<div class="template-actions"><button type="button" class="small" data-template-action="up" '+(i===0?'disabled':'')+' aria-label="上移片段">↑</button><button type="button" class="small" data-template-action="down" '+(i===template.length-1?'disabled':'')+' aria-label="下移片段">↓</button><button type="button" class="small" data-template-action="delete" '+(template.length===1?'disabled':'')+'>删除</button></div></div>').join('');
  const list=scopedClips().sort((a,b)=>a.kind.localeCompare(b.kind)||a.label.localeCompare(b.label,'zh-CN'));
  const query=clean($('audio-search')?.value).toLowerCase(),filtered=list.filter(c=>c.label.toLowerCase().includes(query));
  $('audio-list').innerHTML=filtered.map(c=>'<div class="audio-asset"><span><strong>'+esc(c.label)+'</strong><small>'+ (c.kind==='station'?'站名':'提示语')+' · '+esc(c.filename)+' · '+Math.round(c.blob.size/1024)+' KB</small></span><button type="button" class="small" data-audio-action="play" data-audio-key="'+esc(c.key)+'">试听</button><button type="button" class="small" data-audio-action="delete" data-audio-key="'+esc(c.key)+'">删除</button></div>').join('')||'<p class="field-note">'+(list.length?'没有匹配片段':'暂未上传任何音频片段')+'</p>';
  renderPlayer();
}
async function changeTemplate(next){
  stop();if(!ready){msg('音频库尚未就绪');return}
  try{
    const checked=validateTemplate(next),target=scope;
    await write((_,s)=>s.put(checked,templateStorageKey(target)));
    templates.set(target,checked);if(scope===target){template=checked;renderLibrary();msg('报站片段顺序已保存')}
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
  const parts=resolveTemplate(template,st.name,scope),missing=parts.filter(s=>!clips.has(s.key));
  if(missing.length){msg('缺少音频片段：'+missing.map(s=>s.label).join('、')+'。请在当前方案上传或调整报站顺序。');return}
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
  const target=scope,targetTemplate=getTemplate(target),k=key(kind,label,target),prior=clips.get(k);
  if(totalSize(clips.values())-(prior?.blob.size||0)+file.size>MAX_TOTAL){msg('音频库超过 100 MB，请先备份并减少素材');return}
  if(prior&&!confirm('在「'+scopeLabel(target)+'」中替换音频片段「'+label+'」？其他方案的同名音频不受影响。'))return;
  uploading=true;for(const id of ['audio-kind','audio-label','audio-file','audio-upload','audio-use-station'])$(id).disabled=true;
  msg('正在读取并保存音频：'+label);
  try{
    await audioContext().decodeAudioData(await file.arrayBuffer());
    const c={key:k,kind,label,scope:target,filename:file.name.slice(0,300),blob:file};
    // First real prompt can populate this profile's default placeholder.
    const firstPrompt=kind==='prompt'&&label!=='提示语'&&![...clips.values()].some(x=>clipScope(x)===target&&x.kind==='prompt');
    const defaultOrder=targetTemplate.length===2&&targetTemplate[0].kind==='station'&&targetTemplate[1].kind==='prompt'&&targetTemplate[1].label==='提示语';
    const nextTemplate=firstPrompt&&defaultOrder?[{kind:'station'},{kind:'prompt',label}]:null;
    if(scope===target)stop();
    await write((store,settings)=>{store.put(c);if(nextTemplate)settings.put(nextTemplate,templateStorageKey(target))});
    clips.set(k,c);
    if(nextTemplate){templates.set(target,nextTemplate);if(scope===target)template=clone(nextTemplate)}
    $('audio-file').value='';renderLibrary();msg('音频片段已保存在本机：'+label);
  }catch(e){msg('无法保存音频，请检查文件格式、浏览器支持及存储空间：'+(e.message||'音频无法解码'))}
  finally{uploading=false;for(const id of ['audio-kind','audio-label','audio-file','audio-upload'])$(id).disabled=false;$('audio-use-station').disabled=!stations[current]}
}
async function deleteClip(c){
  if(!confirm('删除「'+scopeLabel(clipScope(c))+'」中的「'+c.label+'」音频？其他方案不受影响，请先确认已有备份。'))return;
  stop();try{await write(store=>store.delete(c.key));clips.delete(c.key);renderLibrary();msg('片段已删除')}catch(e){msg('删除失败：'+e.message)}
}
const blobData=blob=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(blob)});
async function exportAudio(){
  try{
    if(!ready)throw Error('音频库尚未就绪');
    const items=await Promise.all([...clips.values()].map(async c=>({scope:clipScope(c),kind:c.kind,label:c.label,filename:c.filename,data:await blobData(c.blob)})));
    const profiles=[...new Set([GLOBAL_SCOPE,...templates.keys(),...items.map(c=>c.scope)])].map(scope=>({scope,template:getTemplate(scope)}));
    const blob=new Blob([JSON.stringify({format:'shantou-bus-audio-library',version:2,profiles,clips:items})],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='汕头公交报站音频库.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);msg('已导出所有公司的时期音频及报站顺序备份');
  }catch(e){msg('无法导出音频备份：'+e.message)}
}
async function importAudio(file){
  if(!file||!ready)return;
  if(file.size>140*1024*1024){msg('音频备份过大');return}
  try{
    const p=JSON.parse(await file.text());
    if(p?.format!=='shantou-bus-audio-library'||![1,2].includes(p.version)||!Array.isArray(p.clips)||p.clips.length>10000)throw Error('不是有效的报站音频库备份');
    const nextTemplates=new Map(templates),restored=new Map(),next=new Map(clips);
    if(p.version===1)restored.set(GLOBAL_SCOPE,validateTemplate(p.template));
    else{
      if(!Array.isArray(p.profiles)||p.profiles.length>10000)throw Error('报站方案列表无效');
      for(const v of p.profiles){const s=validScope(v?.scope);if(restored.has(s))throw Error('备份包含重复报站方案');restored.set(s,validateTemplate(v.template))}
    }
    for(const [s,t] of restored)nextTemplates.set(s,t);
    for(const c of p.clips){
      if(!['station','prompt'].includes(c?.kind)||typeof c.label!=='string'||!clean(c.label)||c.label.length>300||typeof c.data!=='string'||!/^data:[^,]*;base64,/.test(c.data))throw Error('音频片段格式无效');
      // Parse the base64 without interpreting the backup as executable content.
      const raw=atob(c.data.split(',')[1]);if(!raw.length||raw.length>MAX_CLIP)throw Error('音频文件大小无效');
      const data=Uint8Array.from(raw,ch=>ch.charCodeAt(0)),blob=new Blob([data],{type:'application/octet-stream'});
      await audioContext().decodeAudioData(await blob.arrayBuffer());
      const target=p.version===1?GLOBAL_SCOPE:validScope(c.scope),label=clean(c.label),k=key(c.kind,label,target);
      next.set(k,{key:k,scope:target,kind:c.kind,label,filename:String(c.filename||'音频').slice(0,300),blob});
      if(totalSize(next.values())>MAX_TOTAL)throw Error('合并后的音频库超过 100 MB');
    }
    if(!confirm('合并 '+p.clips.length+' 个音频片段和 '+restored.size+' 个报站方案？仅同方案的同名音频及对应顺序会被覆盖，其他方案资料保留。'))return;
    stop();await write((store,settings)=>{for(const c of next.values())store.put(c);for(const [s,t] of restored)settings.put(t,templateStorageKey(s))});
    clips=next;templates=nextTemplates;profileOptions();renderLibrary();msg('音频库合并完成');
  }catch(e){msg('导入失败，原音频库未变更：'+e.message)}
  finally{$('audio-backup-file').value=''}
}
function init(options){
  deps=options;
  $('announce-route').onchange=()=>{stop();current=0;profileOptions(true);refreshStations(false);renderLibrary();msg('')};
  $('announce-profile').onchange=()=>chooseProfile();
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
    clips=new Map(data.clips.map(c=>[c.key,c]));
    for(const [k,v] of data.settings){
      if(k==='template')templates.set(GLOBAL_SCOPE,validateTemplate(v));
      else if(typeof k==='string'&&k.startsWith('template:'))templates.set(validScope(k.slice(9)),validateTemplate(v));
    }
    ready=true;profileOptions();renderLibrary();
  }).catch(e=>{msg('无法读取本机音频库：'+e.message);setState('不可用')});
}
return {init,refresh,select,play,stop,key,scopeForRoute,scopeLabel,validScope,resolveTemplate,validateTemplate,stationList};
});
