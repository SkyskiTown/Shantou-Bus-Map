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
const LANGUAGES=Object.freeze({zh:'普通话',teo:'潮汕话',en:'英语','':'未分类（旧版）'});
const LANGUAGE_ORDER=['zh','teo','en'];
function normalizeLanguage(lang){
  if(lang===undefined||lang==='')return '';
  if(!LANGUAGE_ORDER.includes(lang))throw Error('报站语种无效');
  return lang;
}
function scopeForRoute(route){
  const company=clean(route?.company),period=clean(route?.period);
  return company||period?JSON.stringify([company,period]):GLOBAL_SCOPE;
}
// Saved versions have immutable identities, even if number, company or period is edited.
function routeScopeForRoute(route){
  return route?.id?JSON.stringify(['route',String(route.id),'v3']):scopeForRoute(route);
}
function scopeParts(scope){
  try{return JSON.parse(scope)}catch(_){return null}
}
function formatScope(routeId,id){return JSON.stringify(['format',String(routeId),String(id)])}
function formatId(scope){const p=scopeParts(scope);return Array.isArray(p)&&p.length===3&&p[0]==='format'&&typeof p[2]==='string'?p[2]:''}
function routeScopeId(scope){
  const p=scopeParts(scope);
  return Array.isArray(p)&&p.length===3&&typeof p[1]==='string'&&((p[0]==='route'&&p[2]==='v3')||(p[0]==='format'&&formatId(scope)))?p[1]:'';
}
function baseScope(scope){const id=routeScopeId(scope);return id?JSON.stringify(['route',id,'v3']):scope}
function validateFormatName(name){
  const n=clean(name);if(!n||n.length>100)throw Error('请填写 1 至 100 字的报站格式名称');return n;
}
function validScope(value){
  if(value===GLOBAL_SCOPE)return value;
  if(typeof value!=='string'||value.length>2500)throw Error('报站方案格式无效');
  let parts;try{parts=JSON.parse(value)}catch(_){throw Error('报站方案格式无效')}
  const id=routeScopeId(value),variant=formatId(value);
  if(id&&id.length<=100){
    if(!variant&&baseScope(value)===value)return value;
    if(variant&&variant.length<=100&&formatScope(id,variant)===value)return value;
  }
  if(!Array.isArray(parts)||parts.length!==2||parts.some(p=>typeof p!=='string'||p.length>200)||scopeForRoute({company:parts[0],period:parts[1]})!==value)throw Error('报站方案格式无效');
  return value;
}
function scopeLabel(scope){
  if(!scope)return '通用素材（旧版）';
  const id=routeScopeId(scope);
  if(id){
    const r=deps?.routes().find(r=>r.id===id)||(deps?.draft()?.id===id?deps.draft():null);
    const routeName=r?'线路专属 · '+deps.routeText(r):'线路专属 · '+id+'（未找到线路资料）';
    return formatId(scope)?routeName+' · 报站格式：'+(formats.get(scope)||formatId(scope)):routeName;
  }
  const [company,period]=JSON.parse(scope);
  return (company||'未标注公司')+' · '+(period||'未标注时期');
}
const key=(kind,label,scope=GLOBAL_SCOPE,lang='')=>lang?JSON.stringify(['lang',scope,normalizeLanguage(lang),kind,clean(label)]):scope?JSON.stringify(['scope',scope,kind,clean(label)]):JSON.stringify([kind,clean(label)]);
const clipLang=c=>c.lang||'';
const BORROW_KINDS={all:'站名及提示语',station:'仅站名',prompt:'仅提示语'};
function validateBorrowRules(value,target){
  if(!Array.isArray(value)||value.length>30)throw Error('备用来源最多 30 条');
  const seen=new Set();
  return value.map(r=>{
    const source=validScope(r?.source),kind=r?.kind,lang=r?.lang;
    if(source===target||!Object.hasOwn(BORROW_KINDS,kind)||!['all',...LANGUAGE_ORDER].includes(lang))throw Error('备用音频来源规则无效');
    const rule={source,kind,lang},id=JSON.stringify(rule);
    if(seen.has(id))throw Error('该备用来源规则已添加');
    seen.add(id);return rule;
  });
}
function ruleMatches(rule,part){
  return !!part.lang&&(rule.kind==='all'||rule.kind===part.kind)&&(rule.lang==='all'||rule.lang===part.lang);
}
function partAsset(part,scope,shared,assets,rules=[]){
  const local=assets.get(part.key);
  if(local)return local;
  // Alternate formats may reuse their own route's stored recordings, including explicitly
  // unclassified legacy clips. Third-party borrowing still requires a matching tagged language.
  if(formatId(scope)){
    const parent=assets.get(key(part.kind,part.label,baseScope(scope),part.lang));
    if(parent)return parent;
  }
  // Direct, explicitly authorized lookup only; no transitive borrowing or guessed language.
  if(!part.lang)return undefined;
  if(routeScopeId(scope)&&shared){
    const common=assets.get(key(part.kind,part.label,shared,part.lang));
    if(common)return common;
  }
  for(const rule of rules){
    if(rule.source===scope||!ruleMatches(rule,part))continue;
    const other=assets.get(key(part.kind,part.label,rule.source,part.lang));
    if(other)return other;
  }
  return undefined;
}
const borrowStorageKey=scope=>'borrow:'+scope;
const formatStorageKey=scope=>'formatName:'+scope;
const defaultFormatKey=scope=>'defaultFormat:'+scope;
const templateStorageKey=scope=>scope?'template:'+scope:'template';
const clipScope=c=>c.scope||GLOBAL_SCOPE;
const FORMAT_KINDS={standard:'标准格式',special:'特别报站',reminder:'乘客提醒'};
const VIRTUAL_FLAGS=['manualShow','manualPlay','autoShow','autoPlay'];
const virtualKey=base=>'virtualStops:'+base;
function validateVirtualStops(value,base){
  validScope(base);
  if(!routeScopeId(base)||formatId(base)||!Array.isArray(value)||value.length>1000)throw Error('虚拟站列表无效');
  const seen=new Set();
  return value.map(v=>{
    const {id,direction,index,anchorName,side,name,format}=v||{};
    if(typeof id!=='string'||!id||id.length>100||seen.has(id)||!['outbound','inbound'].includes(direction)||!Number.isInteger(index)||index<1||index>500||
       typeof anchorName!=='string'||!clean(anchorName)||anchorName.length>300||!['before','after'].includes(side)||typeof name!=='string'||!clean(name)||name.length>100||
       !formatId(validScope(format))||baseScope(format)!==base||VIRTUAL_FLAGS.some(k=>typeof v[k]!=='boolean'))throw Error('虚拟站记录无效');
    seen.add(id);return {id,direction,index,anchorName,side,name:clean(name),format,...Object.fromEntries(VIRTUAL_FLAGS.map(k=>[k,v[k]]))};
  });
}
function virtualFlags(v,automatic){return {visible:automatic?v.autoShow:v.manualShow,playable:automatic?v.autoPlay:v.manualPlay}}
function buildPlaybackSequence(stops,virtuals,direction,automatic,showVirtual=true){
  const result=[];
  for(const stop of stops){
    const placed=side=>virtuals.filter(v=>v.direction===direction&&v.index===stop.index&&v.anchorName===stop.name&&v.side===side).map(v=>{const flags=virtualFlags(v,automatic);return {...v,...flags,visible:flags.visible&&showVirtual,virtual:true}}).filter(v=>v.visible||v.playable);
    result.push(...placed('before'),stop,...placed('after'));
  }
  return result;
}
function startPlaybackIndex(list){
  const first=list.findIndex(s=>!s.virtual&&s.isStart),i=first>=0?first:list.findIndex(s=>!s.virtual);
  if(i<0)return 0;
  let start=i;while(start>0&&list[start-1].virtual&&list[start-1].side==='before'&&list[start-1].index===list[i].index)start--;
  return start;
}
function samePlaybackEntry(a,b){return !!a&&!!b&&(a.virtual||b.virtual?a.virtual===true&&b.virtual===true&&a.id===b.id:a.index===b.index&&a.name===b.name)}
function virtualTemplateAllowed(kind,parts){return (kind==='reminder'||kind==='special')&&parts.length>0&&parts.every(p=>p.kind==='prompt')}

const validateFormatKind=k=>{if(!Object.hasOwn(FORMAT_KINDS,k))throw Error('报站模板类别无效');return k};
const formatKindKey=s=>'formatKind:'+s;
const bindingKey=s=>'specialBindings:'+s;
const MAX_CLIP=15*1024*1024,MAX_TOTAL=100*1024*1024;
function validateTemplate(value){
  if(!Array.isArray(value)||value.length>30)throw Error('报站顺序最多 30 个片段');
  return value.map(s=>{
    const lang=normalizeLanguage(s?.lang),tag=lang?{lang}:{};
    if(s?.kind==='station')return {kind:'station',...tag};
    if(s?.kind==='prompt'&&typeof s.label==='string'&&clean(s.label)&&s.label.length<=300)return {kind:'prompt',label:clean(s.label),...tag};
    throw Error('报站片段顺序无效');
  });
}
function resolveTemplate(template,station,scope=GLOBAL_SCOPE){
  return validateTemplate(template).map(s=>{
    const label=s.kind==='station'?clean(station):s.label;
    return {kind:s.kind,label,...(s.lang?{lang:s.lang}:{}),key:key(s.kind,label,scope,s.lang)};
  });
}
function stationList(route,direction){
  return (route?.[direction]?.stops||[]).map((s,i)=>({index:i+1,name:String(s.station||'').trim(),road:String(s.road||'').trim(),...(s.isStart===true?{isStart:true}:{}),...(s.isEnd===true?{isEnd:true}:{})})).filter(s=>s.name);
}
function formalEndIndex(list){let i=list.findIndex(s=>!s.virtual&&s.isEnd===true);if(i<0)return list.length-1;const terminal=list[i];while(list[i+1]?.virtual&&list[i+1].side==='after'&&list[i+1].index===terminal.index)i++;return i;}
const clone=v=>JSON.parse(JSON.stringify(v));
let deps=null,dbPromise=null,clips=new Map(),templates=new Map(),borrows=new Map(),formats=new Map(),formatKinds=new Map(),bindings=new Map(),virtualStops=new Map(),defaultFormats=new Map(),scope=GLOBAL_SCOPE,template=[],ready=false;
let audioScope=GLOBAL_SCOPE;
function sharedForScope(s){
  const id=routeScopeId(s),r=id&&(deps.routes().find(r=>r.id===id)||(deps.draft().id===id?deps.draft():null));
  return r?scopeForRoute(r):'';
}
const scopedClips=(s=scope)=>[...clips.values()].filter(c=>clipScope(c)===s);
const getTemplate=s=>clone(templates.get(s)||[]);
const kindOf=s=>formatKinds.get(s)||'standard';
const hasTemplate=s=>formats.has(s)||templates.has(s);
const effectiveRules=s=>[...(borrows.get(s)||[]),...(formatId(s)?borrows.get(baseScope(s))||[]:[]),...(sharedForScope(s)?borrows.get(sharedForScope(s))||[]:[])];
const selectedRouteBase=()=>routeScopeForRoute(route());
const defaultForBase=b=>{const selected=defaultFormats.get(b);return selected&&hasTemplate(selected)&&kindOf(selected)==='standard'&&baseScope(selected)===b?selected:b};
function validateSpecialBindings(value,base){
  if(!routeScopeId(base)||formatId(base)||!Array.isArray(value)||value.length>1000)throw Error('特别报站绑定无效');
  const seen=new Set();return value.map(v=>{const {direction,index,name,format}=v||{};if(!['outbound','inbound'].includes(direction)||!Number.isInteger(index)||index<1||index>500||typeof name!=='string'||!clean(name)||name.length>300||!formatId(validScope(format))||baseScope(format)!==base)throw Error('特别报站绑定无效');const k=direction+':'+index;if(seen.has(k))throw Error('同一站点存在重复特别报站绑定');seen.add(k);return {direction,index,name,format}});
}
function boundFormat(base,direction,station,values=bindings.get(base)||[]){const b=values.find(v=>v.direction===direction&&v.index===station?.index&&v.name===station?.name);return b&&formats.has(b.format)&&kindOf(b.format)==='special'?b.format:null;}
function automaticMode(){return $('announce-auto').value==='1'}
function playerScope(){const st=stations[current],base=selectedRouteBase();if(st?.virtual)return st.format;return $('announce-profile').value==='auto'||kindOf(scope)==='reminder'?boundFormat(base,$('announce-direction').value,st)||defaultForBase(base):scope;}
function validateDefaultFormat(target,selected){
  validScope(target);validScope(selected);
  if(!routeScopeId(target)||formatId(target)||baseScope(selected)!==target)throw Error('默认报站格式关联无效');
  return selected;
}
const resolveAssets=(t,station,s)=>resolveTemplate(t,station,s).map(p=>({...p,asset:partAsset(p,s,sharedForScope(s),clips,effectiveRules(s))}));
function knownScopes(){
  const routes=[...deps.routes(),deps.draft()];
  return [...new Set([GLOBAL_SCOPE,...routes.map(scopeForRoute),...routes.map(routeScopeForRoute),...[...clips.values()].map(clipScope),...templates.keys(),...formats.keys(),...borrows.keys(),...[...borrows.values()].flatMap(rs=>rs.map(r=>r.source))])];
}
const partTitle=p=>p.lang?LANGUAGES[p.lang]+' · '+p.label:p.label;

let current=0,stations=[],sequenceContext='',sequenceStart='',ctx=null,sources=[],generation=0,timer=null,busy=false,uploading=false;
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
async function write(mutator,notify=true){
  const d=await db();
  return new Promise((resolve,reject)=>{
    const t=d.transaction(['clips','settings'],'readwrite');
    try{mutator(t.objectStore('clips'),t.objectStore('settings'))}catch(e){t.abort();reject(e)}
    t.oncomplete=()=>{resolve();if(notify)deps?.saved?.()};t.onerror=()=>reject(t.error||Error('音频保存失败'));t.onabort=()=>reject(t.error||Error('音频保存取消'));
  });
}
function route(){
  const v=$('announce-route').value;
  return v==='draft'?deps.draft():deps.routes().find(r=>'saved:'+r.id===v)||deps.draft();
}
function profileOptions(reset=false){
  const select=$('announce-profile'),old=reset?'auto':select.value,base=selectedRouteBase(),automatic=defaultForBase(base),priorScope=scope;
  const known=[...new Set([...formats.keys(),...templates.keys()])],own=known.filter(s=>routeScopeId(base)&&baseScope(s)===base),legacy=known.filter(s=>!formatId(s)&&!own.includes(s)),scopes=[...own,...legacy];
  const scopeOption=s=>option('profile:'+s,FORMAT_KINDS[kindOf(s)]+' · '+(formats.get(s)||scopeLabel(s)));
  select.innerHTML=option('auto',hasTemplate(automatic)?'自动 · '+(formats.get(automatic)||scopeLabel(automatic)):'自动 · 尚未设置标准格式')+scopes.map(scopeOption).join('');
  if([...select.options].some(o=>o.value===old))select.value=old;
  const v=select.value;scope=v.startsWith('profile:')?v.slice(8):automatic;
  template=getTemplate(scope);
  const shared=sharedForScope(scope),audio=$('audio-scope'),priorAudio=audioScope;
  audio.innerHTML=option(scope,'当前方案 · '+scopeLabel(scope))+(formatId(scope)?option(baseScope(scope),'线路共用 · '+scopeLabel(baseScope(scope))):'')+(shared?option(shared,'公司时期共用 · '+scopeLabel(shared)):'');
  audioScope=(!reset&&priorScope===scope&&[...audio.options].some(o=>o.value===priorAudio))?priorAudio:scope;
  audio.value=audioScope;
  if(priorScope!==scope||reset)$('borrow-target').value='';
  if(priorScope!==scope){
    $('template-new-language').value=routeScopeId(scope)?'zh':'';
    $('audio-language').value=routeScopeId(scope)?'zh':'';
  }
  if((priorAudio!==audioScope||priorScope!==scope)&&!uploading)clearAudioEntry();
  $('announce-profile-label').textContent='当前报站方案：'+(hasTemplate(scope)?scopeLabel(scope):'未创建模板 · '+scopeLabel(scope));
  $('audio-profile-label').textContent='素材保存到：'+scopeLabel(audioScope);
  $('announce-profile-note').textContent=routeScopeId(base)?'请创建空白模板并手动选取、拖拽片段。自动方案使用默认标准格式及站点绑定的特别报站；乘客提醒独立播放。':'请先保存线路，再创建该线路的模板。';
}
function clearAudioEntry(){
  $('audio-file').value='';$('audio-label').value='';if($('audio-search'))$('audio-search').value='';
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
  if(reset)stop();
  for(const o of $('announce-direction').options)if(deps.directionLabel)o.textContent=deps.directionLabel(route(),o.value);
  const prior=stations[current],direction=$('announce-direction').value,base=selectedRouteBase(),physical=stationList(route(),direction),first=physical.find(s=>s.isStart)||physical[0],context=base+'|'+direction,start=JSON.stringify([first?.index,first?.name]);
  reset=reset||sequenceContext!==context||sequenceStart!==start;sequenceContext=context;sequenceStart=start;
  const next=buildPlaybackSequence(physical,virtualStops.get(base)||[],direction,automaticMode(),$('announce-show-virtual').checked);
  const exact=next.findIndex(s=>samePlaybackEntry(s,prior)),anchor=prior?.virtual?next.findIndex(s=>!s.virtual&&s.index===prior.index&&s.name===prior.anchorName):-1;
  current=reset?startPlaybackIndex(next):exact>=0?exact:anchor>=0?anchor:startPlaybackIndex(next);
  stations=next;
  current=Math.max(0,Math.min(current,stations.length-1));renderPlayer();renderVirtualManager();
}
function select(routeValue,direction,index){
  stop();if([...$('announce-route').options].some(o=>o.value===routeValue))$('announce-route').value=routeValue;
  $('announce-direction').value=direction==='inbound'?'inbound':'outbound';
  current=0;profileOptions(true);refreshStations(true);renderLibrary();
  if(index!==undefined){const at=stations.findIndex(s=>!s.virtual&&s.index===index);if(at>=0)current=at}
  renderPlayer();
}
function setState(s){$('announce-play-state').textContent=s}
function renderPlayer(){
  const st=stations[current],hidden=st?.virtual&&!st.visible,shown=hidden?stations.slice(0,current).findLast(s=>!s.virtual||s.visible):st;
  const visible=stations.filter(s=>!s.virtual||s.visible),next=stations.slice(current+1).find(s=>!s.virtual||s.visible),playScope=playerScope(),playTemplate=getTemplate(playScope);
  const canPlay=st?.virtual?(st.playable?virtualTemplateAllowed(kindOf(playScope),playTemplate):automaticMode()):playTemplate.length>0;
  $('announce-position').textContent=(shown?visible.indexOf(shown)+1:0)+' / '+visible.length;
  $('announce-station-name').textContent=shown?(shown.name+(shown.virtual?'（虚拟站）':'')):st?'准备发车':'尚无站点';
  $('announce-next-name').textContent=next?'下一站：'+next.name+(next.virtual?'（虚拟站）':''):shown?'终点站':'请先填写站名';
  if(shown?.isEnd&&!st?.virtual)$('announce-next-name').textContent='终点站';
  $('announce-prev').disabled=!st||!stations.slice(0,current).some(s=>!s.virtual||s.visible);
  $('announce-next').disabled=!stations[current+1];$('announce-play').disabled=!st||busy||!ready||!canPlay;
  $('announce-play').textContent=st?.virtual&&!st.playable?'继续连续报站':st?.virtual?'播放提醒':'播放本站报站';
  $('announce-play-template').textContent=hidden?'隐藏虚拟站 · 仅播报提醒':st?.virtual&&!st.playable?'仅显示虚拟站 · 不播放音频':hasTemplate(playScope)?'本次报站：'+FORMAT_KINDS[kindOf(playScope)]+' · '+(formats.get(playScope)||scopeLabel(playScope)):'尚未选择或创建报站模板';
  $('announce-stop').disabled=!busy;
  $('audio-use-station').disabled=!st||!!st.virtual||uploading;
  $('announce-preview').innerHTML=st&&(!st.virtual||st.visible&&st.playable)?resolveAssets(playTemplate,st.name,playScope).map(s=>{
    const other=s.asset&&clipScope(s.asset)!==playScope,common=other&&!!sharedForScope(playScope)&&clipScope(s.asset)===sharedForScope(playScope),parent=other&&!!formatId(playScope)&&clipScope(s.asset)===baseScope(playScope),borrowed=other&&!common&&!parent;
    const title=parent?'线路共用音频':common?'公司时期共用音频':borrowed?'借用音频 · '+scopeLabel(clipScope(s.asset)):'';
    return '<span class="audio-piece'+(!s.asset?' missing':borrowed?' borrowed':'')+'"'+(title?' title="'+esc(title)+'"':'')+'>'+esc(partTitle(s))+(s.asset?'':'（缺音频）')+(borrowed?'<small class="borrowed-source">借用：'+esc(scopeLabel(clipScope(s.asset)))+'</small>':'')+'</span>';
  }).join('<span class="piece-plus">＋</span>'):'';
  if($('format-manager')&&!$('format-manager').hidden)renderBindings();
  $('announce-stations').innerHTML=stations.map((s,i)=>s.virtual&&!s.visible?'':'<button type="button" class="announce-station'+(s.virtual?' virtual-station':'')+(s===shown?' selected':'')+'" data-station-index="'+i+'" '+(s.virtual?'data-virtual-id="'+esc(s.id)+'" ':'')+'aria-pressed="'+(s===shown)+'"><b>'+(s.virtual?'虚':s.index)+'</b><span>'+esc(s.name)+(s.virtual?'（虚拟站）':s.isStart?'（首站）':s.isEnd?'（终点站）':'')+'</span><small>'+esc(s.virtual?(s.playable?'播放提醒':'仅显示'):s.road||'')+'</small></button>').join('')||'<p class="field-note">该方向暂无已填写站点。</p>';
  renderReminderControls();
}
function languageOptions(selected){
  return [...LANGUAGE_ORDER,''].map(l=>'<option value="'+l+'"'+(l===selected?' selected':'')+'>'+LANGUAGES[l]+'</option>').join('');
}
function renderLibrary(){
  const shared=sharedForScope(scope);
  const rules=effectiveRules(scope);
  const borrowed=rules.flatMap(r=>scopedClips(r.source).filter(c=>ruleMatches(r,c)));
  const prompts=[...scopedClips(),...(formatId(scope)?scopedClips(baseScope(scope)):[]),...(shared?scopedClips(shared).filter(c=>clipLang(c)):[]),...borrowed].filter(c=>c.kind==='prompt').sort((a,b)=>a.label.localeCompare(b.label,'zh-CN'));
  const promptOptions=(label,lang)=>{
    const choices=[...new Set([label,...prompts.filter(c=>clipLang(c)===lang).map(c=>c.label)].filter(Boolean))];
    return choices.map(p=>{const part={kind:'prompt',label:p,lang,key:key('prompt',p,scope,lang)},c=partAsset(part,scope,shared,clips,rules);return option(p,p+(c?(clipScope(c)!==scope&&(!formatId(scope)||clipScope(c)!==baseScope(scope))&&(!shared||clipScope(c)!==shared)?'（借用）':''):'（缺音频）'))}).join('');
  };
  const pick=$('announce-prompt-choice'),old=pick.value,lang=$('template-new-language').value;
  pick.innerHTML=option('','选择已上传的提示语')+promptOptions('',lang);if([...pick.options].some(o=>o.value===old))pick.value=old;
  $('announce-template').innerHTML=template.map((s,i)=>'<div class="template-row" draggable="true" data-template-index="'+i+'"><span class="template-order">'+(i+1)+'</span><div class="template-segment"><label><span class="sr-only">片段语种</span><select data-template-language>'+languageOptions(s.lang||'')+'</select></label>'+(s.kind==='station'?'<strong>本站站名</strong>':'<label><span class="sr-only">提示语片段</span><select data-template-prompt>'+promptOptions(s.label,s.lang||'')+'</select></label>')+'</div><div class="template-actions"><button type="button" class="small" data-template-action="up" '+(i===0?'disabled':'')+' aria-label="上移片段">↑</button><button type="button" class="small" data-template-action="down" '+(i===template.length-1?'disabled':'')+' aria-label="下移片段">↓</button><button type="button" class="small" data-template-action="delete" '+''+'>删除</button></div></div>').join('');
  if(!template.length)$('announce-template').innerHTML='<p class="field-note">'+(hasTemplate(scope)?'空白模板 · 拖拽或点击下方片段添加':'请先创建标准格式、特别报站或乘客提醒模板')+'</p>';
  $('announce-template').classList.toggle('template-drop-ready',hasTemplate(scope));
  for(const id of ['announce-add-station','announce-add-prompt','template-new-language','announce-prompt-choice'])$(id).disabled=!ready||!hasTemplate(scope);
  $('announce-add-prompt').disabled||=!pick.value;
  $('announce-add-station').disabled||=kindOf(scope)==='reminder'||(virtualStops.get(baseScope(scope))||[]).some(v=>v.format===scope);
  const list=scopedClips(audioScope).sort((a,b)=>clipLang(a).localeCompare(clipLang(b))||a.kind.localeCompare(b.kind)||a.label.localeCompare(b.label,'zh-CN'));
  const query=clean($('audio-search')?.value).toLowerCase(),filter=$('audio-filter-language').value,filtered=list.filter(c=>c.label.toLowerCase().includes(query)&&(filter==='all'||clipLang(c)===filter));
  $('audio-list').innerHTML=filtered.map(c=>'<div class="audio-asset"'+(c.kind==='prompt'?' draggable="true" data-drag-audio="'+esc(c.key)+'"':'')+'><span><strong>'+esc(c.label)+'</strong><small>'+LANGUAGES[clipLang(c)]+' · '+(c.kind==='station'?'站名':'提示语')+' · '+esc(c.filename)+' · '+Math.round(c.blob.size/1024)+' KB</small></span><button type="button" class="small" data-audio-action="play" data-audio-key="'+esc(c.key)+'">试听</button><button type="button" class="small" data-audio-action="delete" data-audio-key="'+esc(c.key)+'">删除</button></div>').join('')||'<p class="field-note">'+(list.length?'没有匹配片段':'暂未上传任何音频片段')+'</p>';
  renderBorrow();
  renderFormatManager();
  renderPlayer();renderVirtualManager();
}
let lastFormatContext='';
function renderFormatManager(){
  const base=selectedRouteBase(),allowed=!!routeScopeId(base),own=allowed&&baseScope(scope)===base,variant=own&&!!formatId(scope),activeDefault=defaultForBase(base);
  $('format-manager').hidden=!allowed;
  if(!allowed)return;
  const context=base+'|'+scope;
  if(lastFormatContext!==context){$('format-name').value=variant?formats.get(scope)||'':'';$('format-kind').value=variant?kindOf(scope):'standard';lastFormatContext=context}
  $('format-current').textContent=own?(variant?'当前格式：'+(formats.get(scope)||formatId(scope)):hasTemplate(scope)?'当前格式：原有格式':'尚未创建模板'):'正在查看已保存的旧版方案';
  $('format-default-label').textContent='本线路默认：'+(activeDefault===base?(hasTemplate(base)?'原有格式':'未设置'):formats.get(activeDefault));
  $('format-add').disabled=!ready;
  $('format-rename').disabled=!ready||!variant;
  $('format-default').disabled=!ready||!own||!hasTemplate(scope)||!template.length||kindOf(scope)!=='standard'||scope===activeDefault;
  $('format-delete').disabled=!ready||!variant;
  renderBindings();
}
function showScope(target){
  stop();profileOptions(false);$('announce-profile').value='profile:'+target;profileOptions(false);renderLibrary();
}
async function formatAction(action){
  if(!ready)return;
  const base=selectedRouteBase(),id=routeScopeId(base),currentScope=scope,own=baseScope(currentScope)===base;
  if(!id)return;
  try{
    if(action==='add'||action==='rename'){
      const name=validateFormatName($('format-name').value);
      if([...formats].some(([s,n])=>baseScope(s)===base&&n===name&&(action==='add'||s!==currentScope))||name==='原有格式')throw Error('该线路已存在同名报站格式');
      if(action==='rename'&&(!own||!formatId(currentScope)))return;
      if(action==='add'){
        const uuid=typeof crypto.randomUUID==='function'?crypto.randomUUID():Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
        const target=formatScope(id,uuid),kind=validateFormatKind($('format-kind').value);
        await write((_,settings)=>{settings.put(name,formatStorageKey(target));settings.put(kind,formatKindKey(target));settings.put([],templateStorageKey(target))});
        formats.set(target,name);formatKinds.set(target,kind);templates.set(target,[]);showScope(target);msg('已新增报站格式：'+name);
      }else{
        await write((_,settings)=>settings.put(name,formatStorageKey(currentScope)));
        formats.set(currentScope,name);showScope(currentScope);$('format-name').value=name;msg('报站格式名称已保存');
      }
    }else if(action==='default'&&own&&kindOf(currentScope)==='standard'&&template.length){
      validateDefaultFormat(base,currentScope);
      await write((_,settings)=>settings.put(currentScope,defaultFormatKey(base)));
      defaultFormats.set(base,currentScope);showScope(currentScope);msg('已设为本线路默认报站格式');
    }else if(action==='delete'&&own&&formatId(currentScope)){
      if((virtualStops.get(base)||[]).some(v=>v.format===currentScope))throw Error('此模板已被虚拟站引用，请先解除虚拟站关联');
      if(scopedClips(currentScope).length)throw Error('此格式有专属音频，请先备份、处理专属音频后再删除');
      if([...borrows].some(([s,rules])=>s!==currentScope&&rules.some(r=>r.source===currentScope)))throw Error('其他方案仍引用此格式，请先移除对应备用来源');
      if(!confirm('删除报站格式「'+formats.get(currentScope)+'」及其片段顺序、站点绑定和专属备用规则？线路和共用音频不会删除。'))return;
      const wasDefault=defaultFormats.get(base)===currentScope,remaining=(bindings.get(base)||[]).filter(b=>b.format!==currentScope);
      await write((_,settings)=>{settings.delete(formatStorageKey(currentScope));settings.delete(formatKindKey(currentScope));settings.put(remaining,bindingKey(base));settings.delete(templateStorageKey(currentScope));settings.delete(borrowStorageKey(currentScope));if(wasDefault)settings.delete(defaultFormatKey(base))});
      formats.delete(currentScope);formatKinds.delete(currentScope);bindings.set(base,remaining);templates.delete(currentScope);borrows.delete(currentScope);if(wasDefault)defaultFormats.delete(base);
      $('announce-profile').value='auto';chooseProfile();msg('已删除报站格式');
    }
  }catch(e){msg('无法调整报站格式：'+e.message);renderFormatManager()}
}
function renderBindings(){
  const base=selectedRouteBase(),special=baseScope(scope)===base&&formats.has(scope)&&kindOf(scope)==='special',st=stations[current]?.virtual?null:stations[current],direction=$('announce-direction').value;
  $('special-bindings').hidden=!routeScopeId(base);
  const values=bindings.get(base)||[],match=values.find(v=>v.direction===direction&&v.index===st?.index&&v.name===st?.name);
  $('special-bind').disabled=!ready||!special||!st||!template.length;
  $('special-binding-label').textContent=st?'当前站点：'+(deps.directionLabel?deps.directionLabel(route(),direction):direction==='outbound'?'去程':'回程')+' '+st.name+(match?' · '+(formats.get(match.format)||'模板不存在'):''):'请先选择站点';
  $('special-binding-list').innerHTML=values.map((v,i)=>'<div class="borrow-rule"><span>'+esc((deps.directionLabel?deps.directionLabel(route(),v.direction):v.direction==='outbound'?'去程':'回程')+' '+v.index+' · '+v.name+' → '+(formats.get(v.format)||'模板不存在'))+'</span><button class="small" type="button" data-unbind="'+i+'">解除</button></div>').join('')||'<p class="field-note">尚未绑定特别报站。</p>';
}
async function changeBinding(remove){
  const base=selectedRouteBase(),st=stations[current]?.virtual?null:stations[current],direction=$('announce-direction').value,old=bindings.get(base)||[];
  if(!ready)return;
  let next;
  if(Number.isInteger(remove)){next=old.filter((_,i)=>i!==remove)}
  else{
    if(!st||!formats.has(scope)||kindOf(scope)!=='special'||baseScope(scope)!==base||!template.length)return;
    const prior=old.find(v=>v.direction===direction&&v.index===st.index);
    if(prior&&prior.format!==scope&&!confirm('此站已绑定其他特别报站。是否改绑？'))return;
    next=[...old.filter(v=>v.direction!==direction||v.index!==st.index),{direction,index:st.index,name:st.name,format:scope}];
  }
  try{next=validateSpecialBindings(next,base);await write((_,settings)=>settings.put(next,bindingKey(base)));bindings.set(base,next);renderPlayer();msg('特别报站绑定已保存') }catch(e){msg('无法保存绑定：'+e.message)}
}
function virtualRowsForRoute(r,direction){
  return clone((virtualStops.get(routeScopeForRoute(r))||[]).filter(v=>!direction||v.direction===direction));
}
const virtualFieldIds={manualShow:'virtual-manual-show',manualPlay:'virtual-manual-play',autoShow:'virtual-auto-show',autoPlay:'virtual-auto-play'};
const readFlags=()=>Object.fromEntries(VIRTUAL_FLAGS.map(k=>[k,$(virtualFieldIds[k]).checked]));
function templateChoices(base,kind){
  return [...formats].filter(([s])=>baseScope(s)===base&&(kind==='reminder'?kindOf(s)==='reminder'&&virtualTemplateAllowed('reminder',getTemplate(s)):virtualTemplateAllowed(kindOf(s),getTemplate(s))));
}
function renderReminderControls(){
  const base=selectedRouteBase(),select=$('reminder-choice'),old=select.value,choices=templateChoices(base,'reminder');
  select.innerHTML=option('','选择已创建的乘客提醒')+choices.map(([s,n])=>option(s,n)).join('');
  if(choices.some(([s])=>s===old))select.value=old;
  else if(choices.some(([s])=>s===scope))select.value=scope;
  $('reminder-play').disabled=!ready||!select.value;
}
let editingVirtual='',virtualContext='';
function resetVirtualForm(){
  editingVirtual='';$('virtual-name').value='';$('virtual-anchor').value='';$('virtual-side').value='after';$('virtual-format').value='';
  for(const k of VIRTUAL_FLAGS)$(virtualFieldIds[k]).checked=true;
}
function renderVirtualManager(){
  const base=selectedRouteBase(),direction=$('announce-direction').value,allowed=!!routeScopeId(base),context=base+'|'+direction;
  $('virtual-manager').hidden=!allowed;
  if(!allowed)return;
  if(context!==virtualContext){resetVirtualForm();virtualContext=context}
  const physical=stationList(route(),direction),rows=(virtualStops.get(base)||[]).filter(v=>v.direction===direction),anchor=$('virtual-anchor'),oldAnchor=anchor.value,format=$('virtual-format'),oldFormat=format.value,choices=templateChoices(base,'virtual');
  anchor.innerHTML=option('','选择实体站点')+physical.map(st=>option(String(st.index),st.index+' · '+st.name)).join('');
  if([...anchor.options].some(o=>o.value===oldAnchor))anchor.value=oldAnchor;
  format.innerHTML=option('','选择已创建的提醒或纯提示语特别报站')+choices.map(([s,n])=>option(s,FORMAT_KINDS[kindOf(s)]+' · '+n)).join('');
  if(choices.some(([s])=>s===oldFormat))format.value=oldFormat;
  $('virtual-save').disabled=!ready||!physical.length||!choices.length;
  $('virtual-save').textContent=editingVirtual?'保存虚拟站修改':'＋ 添加虚拟站';
  $('virtual-cancel').hidden=!editingVirtual;
  $('virtual-bulk-apply').disabled=!ready||!(virtualStops.get(base)||[]).length;
  const all=virtualStops.get(base)||[];
  $('virtual-list').innerHTML=rows.slice().sort((a,b)=>a.index-b.index||(a.side===b.side?0:a.side==='before'?-1:1)).map(v=>{
    const anchorValid=physical.some(st=>st.index===v.index&&st.name===v.anchorName),valid=virtualTemplateAllowed(kindOf(v.format),getTemplate(v.format))&&formats.has(v.format),position=all.indexOf(v),same=other=>other.direction===direction&&other.index===v.index&&other.anchorName===v.anchorName&&other.side===v.side;
    const flags=(mode,show,play)=>mode+'：'+(show?'显示':'隐藏')+' / '+(play?'播报':'不播报');
    return '<div class="virtual-config-row" data-virtual-config="'+esc(v.id)+'"><div><strong>'+esc(v.name)+'</strong><small>'+esc(v.anchorName+'（'+(v.side==='before'?'之前':'之后')+'） · '+(formats.get(v.format)||'模板不存在'))+'</small><small>'+esc(flags('手动',v.manualShow,v.manualPlay)+'；'+flags('自动',v.autoShow,v.autoPlay))+'</small>'+(!anchorValid||!valid?'<small class="virtual-warning">站点或模板已变更，请重新绑定</small>':'')+'</div><div class="template-actions"><button type="button" class="small" data-virtual-action="up" '+(!all.slice(0,position).some(same)?'disabled':'')+' aria-label="虚拟站上移">↑</button><button type="button" class="small" data-virtual-action="down" '+(!all.slice(position+1).some(same)?'disabled':'')+' aria-label="虚拟站下移">↓</button><button type="button" class="small" data-virtual-action="edit">编辑</button><button type="button" class="small" data-virtual-action="delete">删除</button></div></div>';
  }).join('')||'<p class="field-note">此方向尚未创建虚拟站。</p>';
}
async function saveVirtualRows(base,rows){
  const checked=validateVirtualStops(rows,base);
  await write((_,settings)=>settings.put(checked,virtualKey(base)));
  virtualStops.set(base,checked);stop();refreshStations(false);deps.virtualChanged?.();msg('虚拟站设置已保存');
}
async function virtualAction(action,id){
  const base=selectedRouteBase(),direction=$('announce-direction').value,old=virtualStops.get(base)||[];
  if(!ready||!routeScopeId(base))return;
  try{
    if(action==='cancel'){resetVirtualForm();renderVirtualManager();return}
    if(action==='save'){
      const index=Number($('virtual-anchor').value),anchor=stationList(route(),direction).find(s=>s.index===index),name=validateFormatName($('virtual-name').value),format=$('virtual-format').value;
      if(!anchor||!formats.has(format)||baseScope(format)!==base||!virtualTemplateAllowed(kindOf(format),getTemplate(format)))throw Error('请选择实体站点及有效的乘客提醒或特别报站模板');
      const id=editingVirtual||(typeof crypto.randomUUID==='function'?crypto.randomUUID():Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
      const v={id,direction,index,anchorName:anchor.name,side:$('virtual-side').value,name,format,...readFlags()},next=editingVirtual?old.map(x=>x.id===id?v:x):[...old,v];
      await saveVirtualRows(base,next);resetVirtualForm();renderVirtualManager();return;
    }
    if(action==='bulk'){
      const both=$('virtual-bulk-scope').value==='both',flags=readFlags(),count=old.filter(v=>both||v.direction===direction).length;
      if(!count)return;
      if(!confirm('将当前四项勾选设置统一应用到 '+count+' 个虚拟站？站名、位置及模板不变。'))return;
      await saveVirtualRows(base,old.map(v=>both||v.direction===direction?{...v,...flags}:v));return;
    }
    const i=old.findIndex(v=>v.id===id&&v.direction===direction);if(i<0)return;const v=old[i];
    if(action==='edit'){
      editingVirtual=v.id;$('virtual-name').value=v.name;$('virtual-anchor').value=stationList(route(),direction).some(s=>s.index===v.index&&s.name===v.anchorName)?String(v.index):'';$('virtual-side').value=v.side;$('virtual-format').value=v.format;
      for(const k of VIRTUAL_FLAGS)$(virtualFieldIds[k]).checked=v[k];
      renderVirtualManager();return;
    }
    if(action==='delete'){
      if(!confirm('删除虚拟站「'+v.name+'」？音频、实际站点和模板均保留。'))return;
      await saveVirtualRows(base,old.filter(x=>x.id!==id));if(editingVirtual===id){resetVirtualForm();renderVirtualManager()}return;
    }
    if(action==='up'||action==='down'){
      const same=x=>x.direction===v.direction&&x.index===v.index&&x.anchorName===v.anchorName&&x.side===v.side;
      let j=i+(action==='up'?-1:1);while(j>=0&&j<old.length&&!same(old[j]))j+=action==='up'?-1:1;
      if(j>=0&&j<old.length){const next=old.slice();[next[i],next[j]]=[next[j],next[i]];await saveVirtualRows(base,next)}
    }
  }catch(e){msg('无法保存虚拟站：'+e.message)}
}
function borrowTarget(){
  const v=$('borrow-target').value;return v==='company'?sharedForScope(scope)||scope:v==='route'?baseScope(scope):scope;
}
function renderBorrow(){
  const shared=sharedForScope(scope),targetSelect=$('borrow-target'),old=targetSelect.value;
  targetSelect.innerHTML=option('profile',formatId(scope)?'当前报站格式':routeScopeId(scope)?'当前线路版本':'当前报站方案')+(formatId(scope)?option('route','线路版本共用 · '+scopeLabel(baseScope(scope))):'')+(shared?option('company','公司时期共用 · '+scopeLabel(shared)):'');
  if([...targetSelect.options].some(o=>o.value===old))targetSelect.value=old;
  const target=borrowTarget(),rules=borrows.get(target)||[],source=$('borrow-source'),oldSource=source.value;
  source.innerHTML=option('','选择备用音频来源')+knownScopes().filter(s=>s!==target&&(!sharedForScope(target)||s!==sharedForScope(target))).map(s=>option('source:'+s,scopeLabel(s))).join('');
  if([...source.options].some(o=>o.value===oldSource))source.value=oldSource;
  $('borrow-add').disabled=!ready||!source.value;
  const ruleText=r=>esc(scopeLabel(r.source))+'<small>'+BORROW_KINDS[r.kind]+' · '+(r.lang==='all'?'所有已标注语种':LANGUAGES[r.lang])+'</small>';
  $('borrow-list').innerHTML=rules.map((r,i)=>'<div class="borrow-rule" data-borrow-index="'+i+'"><span class="template-order">'+(i+1)+'</span><div>'+ruleText(r)+'</div><div class="template-actions"><button class="small" type="button" data-borrow-action="up" aria-label="提高备用来源优先级" '+(i===0?'disabled':'')+'>↑</button><button class="small" type="button" data-borrow-action="down" aria-label="降低备用来源优先级" '+(i===rules.length-1?'disabled':'')+'>↓</button><button class="small" type="button" data-borrow-action="delete">移除</button></div></div>').join('')||'<p class="field-note">尚未添加备用音频来源。</p>';
  const inheritedRoute=target===scope&&formatId(scope)?borrows.get(baseScope(scope))||[]:[];
  const inherited=target!==shared&&shared?borrows.get(shared)||[]:[];
  const list=(name,rs)=>rs.length?'<p class="field-note">'+name+'</p>'+rs.map(r=>'<div class="borrow-inherited">'+ruleText(r)+'</div>').join(''):'';
  $('borrow-inherited').innerHTML=list('继承的线路版本备用来源（排在本格式规则之后）',inheritedRoute)+list('继承的公司时期备用来源（排在线路规则之后）',inherited);
}
async function changeBorrow(target,rules){
  if(!ready)return;
  stop();
  try{
    const checked=validateBorrowRules(rules,target);msg('正在保存备用音频来源…');
    await write((_,settings)=>settings.put(checked,borrowStorageKey(target)));
    borrows.set(target,checked);
    renderLibrary();msg('备用音频来源已保存');
  }catch(e){msg('无法保存备用音频来源：'+e.message);renderBorrow()}
}
function borrowAction(index,action){
  const target=borrowTarget(),next=clone(borrows.get(target)||[]);
  if(action==='up'&&index>0)[next[index],next[index-1]]=[next[index-1],next[index]];
  else if(action==='down'&&index<next.length-1)[next[index],next[index+1]]=[next[index+1],next[index]];
  else if(action==='delete'&&index>=0&&index<next.length)next.splice(index,1);
  else return;
  changeBorrow(target,next);
}
async function changeTemplate(next){
  stop();if(!ready||!hasTemplate(scope)){msg('请先创建或选择报站模板');return}
  try{
    const checked=validateTemplate(next),target=scope;if(kindOf(target)==='reminder'&&checked.some(p=>p.kind!=='prompt'))throw Error('乘客提醒只使用提示语音频，不含站名变量');if((virtualStops.get(baseScope(target))||[]).some(v=>v.format===target)&&!virtualTemplateAllowed(kindOf(target),checked))throw Error('此模板已关联虚拟站，请保留至少一个提示语片段且不要加入站名变量');msg('正在保存报站片段顺序…');
    await write((_,s)=>s.put(checked,templateStorageKey(target)));
    templates.set(target,checked);if(scope===target){template=checked;renderLibrary();msg('报站片段顺序已保存')}
  }catch(e){msg('无法保存报站顺序：'+e.message);renderLibrary()}
}
function templateAction(i,action){
  const n=clone(template);
  if(action==='up'&&i>0)[n[i],n[i-1]]=[n[i-1],n[i]];
  else if(action==='down'&&i<n.length-1)[n[i],n[i+1]]=[n[i+1],n[i]];
  else if(action==='delete'&&i>=0&&i<n.length)n.splice(i,1);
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
function finishAnnouncement(token,continuous){
  if(token!==generation)return;
  if(continuous&&current<formalEndIndex(stations)){
    setState('等待下一站');const sec=Math.max(0,Math.min(120,Number($('announce-interval').value)||0));
    timer=setTimeout(()=>{if(token!==generation)return;current++;renderPlayer();play()},sec*1000);
  }else{busy=false;setState('播放完毕');renderPlayer()}
}
async function play(){
  stop();const st=stations[current];if(!st||!ready){msg('请先选择有效站点并加载音频库');return}
  const playScope=playerScope(),partsTemplate=getTemplate(playScope),continuous=automaticMode()&&(st.virtual||$('announce-profile').value==='auto'||kindOf(scope)!=='special');
  if(st.virtual&&!st.playable){
    if(continuous){const token=++generation;busy=true;renderPlayer();msg('此虚拟站仅显示，不播放音频');try{await audioContext().resume()}catch(_){}finishAnnouncement(token,true)}
    else msg('此虚拟站在手动模式中仅显示，不播放音频');
    return;
  }
  if(st.virtual&&!virtualTemplateAllowed(kindOf(playScope),partsTemplate)){msg('虚拟站的提醒模板缺失或无有效提示语，请在虚拟站设置中重新关联');return}
  const parts=resolveAssets(partsTemplate,st.name,playScope),missing=parts.filter(s=>!s.asset);
  if(!parts.length){msg('请先创建并选择包含片段的报站模板');return}
  if(missing.length){msg('缺少音频片段：'+missing.map(partTitle).join('、')+'。请上传缺失录音、调整报站顺序或指定备用音频来源。');return}
  const token=++generation;busy=true;setState('准备播放');renderPlayer();msg('');
  try{await schedule(parts.map(s=>s.asset),()=>finishAnnouncement(token,continuous),token)}
  catch(e){if(token===generation){stop();msg('播放失败：'+(e.message||'无法解码音频'))}}
}
function move(delta,autoPlay=false){
  stop();let next=current+delta;
  while(delta<0&&next>=0&&stations[next]?.virtual&&!stations[next].visible)next--;
  if(next<0||next>=stations.length)return;
  current=next;renderPlayer();
  const st=stations[current];if(autoPlay||delta>0&&!automaticMode()&&st.virtual&&!st.visible&&st.playable)play();
}
async function playReminder(target){
  if(!ready||kindOf(target)!=='reminder'||baseScope(target)!==selectedRouteBase())return;
  const partsTemplate=getTemplate(target);if(!virtualTemplateAllowed('reminder',partsTemplate)){msg('请先为提醒模板添加提示语片段');return}
  const parts=resolveAssets(partsTemplate,'',target),missing=parts.filter(p=>!p.asset);
  if(missing.length){msg('提醒缺少音频：'+missing.map(partTitle).join('、'));return}
  stop();const token=++generation;busy=true;setState('准备播放提醒');renderPlayer();msg('播放乘客提醒：'+formats.get(target)+'（原报站位置保留）');
  try{await schedule(parts.map(p=>p.asset),()=>{busy=false;setState('提醒播放完毕');renderPlayer();msg('提醒已经播放完毕；可继续原报站')},token)}
  catch(e){if(token===generation){stop();msg('提醒播放失败：'+e.message)}}
}
async function previewClip(c){
  stop();const token=++generation;busy=true;setState('准备试听');renderPlayer();
  try{await schedule([c],()=>{busy=false;setState('试听完毕');renderPlayer()},token)}
  catch(e){if(token===generation){stop();msg('试听失败：'+e.message)}}
}
function totalSize(values){return [...values].reduce((n,c)=>n+c.blob.size,0)}
async function addClip(){
  if(!ready||uploading){msg('音频库尚未就绪或正在保存');return}
  const kind=$('audio-kind').value,lang=normalizeLanguage($('audio-language').value),label=clean($('audio-label').value),file=$('audio-file').files[0];
  if(!label||label.length>300||!file){msg('请填写片段名称并选择音频文件');return}
  if(file.size===0||file.size>MAX_CLIP){msg('每个音频文件必须小于或等于 15 MB');return}
  const target=audioScope,profile=scope,k=key(kind,label,target,lang),prior=clips.get(k);
  if(totalSize(clips.values())-(prior?.blob.size||0)+file.size>MAX_TOTAL){msg('音频库超过 100 MB，请先备份并减少素材');return}
  if(prior&&!confirm('在「'+scopeLabel(target)+'」中替换音频片段「'+label+'」？其他方案独立保存的音频不会被覆盖，但借用此片段的线路将使用新录音。'))return;
  uploading=true;for(const id of ['audio-kind','audio-language','audio-scope','audio-label','audio-file','audio-upload','audio-use-station'])$(id).disabled=true;
  msg('正在读取并保存音频：'+label);
  try{
    await audioContext().decodeAudioData(await file.arrayBuffer());
    const c={key:k,kind,label,scope:target,lang,filename:file.name.slice(0,300),blob:file};
    if(scope===profile)stop();
    await write(store=>store.put(c));clips.set(k,c);
    $('audio-file').value='';renderLibrary();msg('音频片段已保存在本机：'+label);
  }catch(e){msg('无法保存音频，请检查文件格式、浏览器支持及存储空间：'+(e.message||'音频无法解码'))}
  finally{uploading=false;for(const id of ['audio-kind','audio-language','audio-scope','audio-label','audio-file','audio-upload'])$(id).disabled=false;renderPlayer()}
}
async function deleteClip(c){
  if(!confirm('删除「'+scopeLabel(clipScope(c))+'」中的「'+c.label+'」音频？借用此音频的线路将无法继续使用该片段，请先确认已有备份。'))return;
  stop();try{await write(store=>store.delete(c.key));clips.delete(c.key);renderLibrary();msg('片段已删除')}catch(e){msg('删除失败：'+e.message)}
}
const blobData=blob=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(blob)});
async function exportAudio(){
  try{
    if(!ready)throw Error('音频库尚未就绪');
    const items=await Promise.all([...clips.values()].map(async c=>({scope:clipScope(c),lang:clipLang(c),kind:c.kind,label:c.label,filename:c.filename,data:await blobData(c.blob)})));
    const profiles=[...templates].map(([scope,template])=>({scope,template}));
    const fallbackRules=[...borrows].map(([scope,rules])=>({scope,rules}));
    const formatNames=[...formats].map(([scope,name])=>({scope,name,kind:kindOf(scope)})),formatDefaults=[...defaultFormats].map(([scope,format])=>({scope,format}));
    const blob=new Blob([JSON.stringify({format:'shantou-bus-audio-library',version:5,profiles,clips:items,fallbackRules,formatNames,formatDefaults,specialBindings:[...bindings].map(([scope,bindings])=>({scope,bindings})),virtualStops:[...virtualStops].map(([scope,stops])=>({scope,stops}))})],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='汕头公交报站音频库.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);msg('已导出所有音频、报站顺序及备用来源规则备份');
  }catch(e){msg('无法导出音频备份：'+e.message)}
}
async function importAudio(file){
  if(!file||!ready)return;
  if(file.size>140*1024*1024){msg('音频备份过大');return}
  try{
    const p=JSON.parse(await file.text());
    if(p?.format!=='shantou-bus-audio-library'||![1,2,3,4,5].includes(p.version)||!Array.isArray(p.clips)||p.clips.length>10000)throw Error('不是有效的报站音频库备份');
    const nextTemplates=new Map(templates),restored=new Map(),next=new Map(clips),nextBorrows=new Map(borrows),restoredBorrows=new Map(),nextFormats=new Map(formats),nextDefaults=new Map(defaultFormats),restoredFormats=new Map(),restoredDefaults=new Map(),nextKinds=new Map(formatKinds),restoredKinds=new Map(),nextBindings=new Map(bindings),restoredBindings=new Map(),nextVirtuals=new Map(virtualStops),restoredVirtuals=new Map();
    if(p.version===1)restored.set(GLOBAL_SCOPE,validateTemplate(p.template));
    else{
      if(!Array.isArray(p.profiles)||p.profiles.length>10000)throw Error('报站方案列表无效');
      for(const v of p.profiles){const s=validScope(v?.scope);if(restored.has(s))throw Error('备份包含重复报站方案');restored.set(s,validateTemplate(v.template))}
    }
    for(const [s,t] of restored)nextTemplates.set(s,t);
    if(p.version>=4){
      if(!Array.isArray(p.fallbackRules)||p.fallbackRules.length>10000)throw Error('备用来源规则列表无效');
      for(const v of p.fallbackRules){
        const target=validScope(v?.scope);if(restoredBorrows.has(target))throw Error('备份包含重复备用来源方案');
        const rules=validateBorrowRules(v.rules,target);restoredBorrows.set(target,rules);nextBorrows.set(target,rules);
      }
    }
    if(p.version===5){
      if(!Array.isArray(p.formatNames)||!Array.isArray(p.formatDefaults)||p.formatNames.length>10000||p.formatDefaults.length>10000)throw Error('报站格式列表无效');
      for(const v of p.formatNames){
        const s=validScope(v?.scope),name=validateFormatName(v.name);if(!formatId(s)||restoredFormats.has(s))throw Error('报站格式标识无效');
        restoredFormats.set(s,name);nextFormats.set(s,name);const kind=validateFormatKind(v.kind??'standard');restoredKinds.set(s,kind);nextKinds.set(s,kind);
      }
      for(const v of p.formatDefaults){
        const s=validScope(v?.scope),f=validateDefaultFormat(s,v.format);if(restoredDefaults.has(s)||(formatId(f)&&!nextFormats.has(f)))throw Error('默认报站格式不存在');
        restoredDefaults.set(s,f);nextDefaults.set(s,f);
      }
    }
    if(p.specialBindings!==undefined){if(!Array.isArray(p.specialBindings)||p.specialBindings.length>10000)throw Error('特别报站绑定列表无效');for(const v of p.specialBindings){const b=validScope(v.scope),rows=validateSpecialBindings(v.bindings,b);if(restoredBindings.has(b)||rows.some(r=>!nextFormats.has(r.format)||nextKinds.get(r.format)!=='special'))throw Error('特别报站模板不存在');restoredBindings.set(b,rows);nextBindings.set(b,rows)}}
    if(p.virtualStops!==undefined){if(!Array.isArray(p.virtualStops)||p.virtualStops.length>10000)throw Error('虚拟站列表无效');for(const v of p.virtualStops){const b=validScope(v.scope);if(restoredVirtuals.has(b))throw Error('备份包含重复虚拟站线路');const rows=validateVirtualStops(v.stops,b);restoredVirtuals.set(b,rows);nextVirtuals.set(b,rows)}}
    validateVirtualReferences(nextVirtuals,nextFormats,nextKinds,nextTemplates);
    for(const c of p.clips){
      if(!['station','prompt'].includes(c?.kind)||typeof c.label!=='string'||!clean(c.label)||c.label.length>300||typeof c.data!=='string'||!/^data:[^,]*;base64,/.test(c.data))throw Error('音频片段格式无效');
      // Parse the base64 without interpreting the backup as executable content.
      const raw=atob(c.data.split(',')[1]);if(!raw.length||raw.length>MAX_CLIP)throw Error('音频文件大小无效');
      const data=Uint8Array.from(raw,ch=>ch.charCodeAt(0)),blob=new Blob([data],{type:'application/octet-stream'});
      await audioContext().decodeAudioData(await blob.arrayBuffer());
      const target=p.version===1?GLOBAL_SCOPE:validScope(c.scope),lang=p.version>=3?normalizeLanguage(c.lang):'',label=clean(c.label),k=key(c.kind,label,target,lang);
      next.set(k,{key:k,scope:target,lang,kind:c.kind,label,filename:String(c.filename||'音频').slice(0,300),blob});
      if(totalSize(next.values())>MAX_TOTAL)throw Error('合并后的音频库超过 100 MB');
    }
    if(!confirm('合并 '+p.clips.length+' 个音频片段和 '+restored.size+' 个报站方案？仅同方案同语种的同名音频及对应顺序、备用来源规则及同标识格式名称、默认设置、特别报站绑定和虚拟站设置会被覆盖，其他方案资料保留。'))return;
    stop();await write((store,settings)=>{for(const c of next.values())store.put(c);for(const [s,t] of restored)settings.put(t,templateStorageKey(s));for(const [s,r] of restoredBorrows)settings.put(r,borrowStorageKey(s));for(const [s,n] of restoredFormats)settings.put(n,formatStorageKey(s));for(const [s,f] of restoredDefaults)settings.put(f,defaultFormatKey(s));for(const [s,k] of restoredKinds)settings.put(k,formatKindKey(s));for(const [s,b] of restoredBindings)settings.put(b,bindingKey(s));for(const [s,v] of restoredVirtuals)settings.put(v,virtualKey(s))});
    clips=next;templates=nextTemplates;borrows=nextBorrows;formats=nextFormats;formatKinds=nextKinds;bindings=nextBindings;virtualStops=nextVirtuals;defaultFormats=nextDefaults;profileOptions();refreshStations(false);renderLibrary();deps.virtualChanged?.();msg('音频库合并完成');
  }catch(e){msg('导入失败，原音频库未变更：'+e.message)}
  finally{$('audio-backup-file').value=''}
}
function init(options){
  deps=options;
  $('announce-route').onchange=()=>{stop();current=0;profileOptions(true);refreshStations(true);renderLibrary();msg('')};
  $('announce-profile').onchange=()=>chooseProfile();
  for(const action of ['add','rename','default','delete'])$('format-'+action).onclick=()=>formatAction(action);
  $('announce-direction').onchange=()=>refreshStations();
  $('announce-auto').onchange=$('announce-show-virtual').onchange=()=>{stop();refreshStations(false)};
  $('announce-prev').onclick=()=>move(-1);$('announce-next').onclick=()=>move(1);
  $('announce-play').onclick=play;$('announce-stop').onclick=stop;
  $('announce-stations').onclick=e=>{const b=e.target.closest('[data-station-index]');if(!b)return;stop();current=Number(b.dataset.stationIndex);renderPlayer();if(!stations[current]?.virtual||stations[current].playable||automaticMode())play()};
  $('announce-template').onclick=e=>{const b=e.target.closest('[data-template-action]');if(b)templateAction(Number(b.closest('[data-template-index]').dataset.templateIndex),b.dataset.templateAction)};
  $('announce-template').onchange=e=>{
    const t=clone(template),i=Number(e.target.closest('[data-template-index]')?.dataset.templateIndex);
    if(!t[i])return;
    if(e.target.matches('[data-template-prompt]'))t[i].label=e.target.value;
    else if(e.target.matches('[data-template-language]')){const lang=normalizeLanguage(e.target.value);if(lang)t[i].lang=lang;else delete t[i].lang}
    else return;
    changeTemplate(t);
  };
  const newTag=()=>{const lang=$('template-new-language').value;return lang?{lang}:{}};
  $('template-new-language').onchange=renderLibrary;
  $('announce-add-station').onclick=()=>changeTemplate([...template,{kind:'station',...newTag()}]);
  const chosenPrompt=()=>$('announce-prompt-choice').value?{kind:'prompt',label:$('announce-prompt-choice').value,...newTag()}:null;
  $('announce-add-prompt').onclick=()=>{const part=chosenPrompt();if(part)changeTemplate([...template,part])};
  $('announce-prompt-choice').onchange=()=>{$('announce-add-prompt').disabled=!ready||!hasTemplate(scope)||!chosenPrompt()};
  const dragType='application/x-shantou-template-part';
  const drag=(e,payload)=>{if(!hasTemplate(scope)||!payload){e.preventDefault();return}e.dataTransfer.effectAllowed='copyMove';e.dataTransfer.setData(dragType,JSON.stringify({scope,...payload}))};
  $('announce-add-station').ondragstart=e=>drag(e,{part:{kind:'station',...newTag()}});
  $('announce-add-prompt').ondragstart=e=>{const p=chosenPrompt();drag(e,p?{part:p}:null)};
  $('audio-list').ondragstart=e=>{const c=clips.get(e.target.closest('[data-drag-audio]')?.dataset.dragAudio);if(c)drag(e,{part:{kind:'prompt',label:c.label,...(c.lang?{lang:c.lang}:{})}})};
  const dropZone=$('announce-template');
  dropZone.ondragstart=e=>{const row=e.target.closest('[data-template-index]');if(row)drag(e,{index:Number(row.dataset.templateIndex)})};
  dropZone.ondragover=e=>{if(hasTemplate(scope)&&e.dataTransfer.types.includes(dragType)){e.preventDefault();dropZone.classList.add('template-drag-over')}};
  dropZone.ondragleave=e=>{if(!dropZone.contains(e.relatedTarget))dropZone.classList.remove('template-drag-over')};
  dropZone.ondrop=e=>{
    e.preventDefault();dropZone.classList.remove('template-drag-over');
    try{const payload=JSON.parse(e.dataTransfer.getData(dragType));if(payload.scope!==scope||!hasTemplate(scope))return;
      const next=clone(template),row=e.target.closest('[data-template-index]');let i=row?Number(row.dataset.templateIndex)+(e.clientY>row.getBoundingClientRect().top+row.getBoundingClientRect().height/2?1:0):next.length;
      if(Number.isInteger(payload.index)){if(payload.index<0||payload.index>=next.length)return;const [part]=next.splice(payload.index,1);if(payload.index<i)i--;next.splice(i,0,part)}
      else next.splice(i,0,validateTemplate([payload.part])[0]);
      changeTemplate(next);
    }catch(_){msg('无法识别拖入的报站片段')}
  };
  $('special-bind').onclick=()=>changeBinding();
  $('reminder-choice').onchange=()=>{$('reminder-play').disabled=!ready||!$('reminder-choice').value};
  $('reminder-play').onclick=()=>playReminder($('reminder-choice').value);
  $('virtual-save').onclick=()=>virtualAction('save');$('virtual-cancel').onclick=()=>virtualAction('cancel');$('virtual-bulk-apply').onclick=()=>virtualAction('bulk');
  $('virtual-list').onclick=e=>{const b=e.target.closest('[data-virtual-action]');if(b)virtualAction(b.dataset.virtualAction,b.closest('[data-virtual-config]').dataset.virtualConfig)};
  $('special-binding-list').onclick=e=>{const b=e.target.closest('[data-unbind]');if(b)changeBinding(Number(b.dataset.unbind))};
  $('borrow-target').onchange=renderBorrow;
  $('borrow-source').onchange=()=>{$('borrow-add').disabled=!ready||!$('borrow-source').value};
  $('borrow-add').onclick=()=>{
    const v=$('borrow-source').value;if(!v.startsWith('source:'))return;
    const target=borrowTarget(),rule={source:v.slice(7),kind:$('borrow-kind').value,lang:$('borrow-language').value};
    changeBorrow(target,[...(borrows.get(target)||[]),rule]);
  };
  $('borrow-list').onclick=e=>{const b=e.target.closest('[data-borrow-action]');if(b)borrowAction(Number(b.closest('[data-borrow-index]').dataset.borrowIndex),b.dataset.borrowAction)};
  $('audio-scope').onchange=()=>{audioScope=$('audio-scope').value;clearAudioEntry();$('audio-profile-label').textContent='素材保存到：'+scopeLabel(audioScope);renderLibrary()};
  $('audio-filter-language').onchange=renderLibrary;
  $('audio-use-station').onclick=()=>{const st=stations[current];if(st&&!st.virtual){$('audio-kind').value='station';$('audio-label').value=st.name}};
  $('audio-upload').onclick=addClip;$('audio-export').onclick=exportAudio;$('audio-import').onclick=()=>$('audio-backup-file').click();
  $('audio-backup-file').onchange=e=>importAudio(e.target.files[0]);
  $('audio-list').onclick=e=>{const b=e.target.closest('[data-audio-action]'),c=b&&clips.get(b.dataset.audioKey);if(c){if(b.dataset.audioAction==='play')previewClip(c);else deleteClip(c)}};
  if($('audio-search'))$('audio-search').oninput=renderLibrary;
  refresh();getAll().then(data=>{hydrate(data);ready=true;profileOptions();refreshStations(false);renderLibrary();deps.virtualChanged?.()}).catch(e=>{msg('无法读取本机音频库：'+e.message);setState('不可用')});
}
function hydrate(data){
  clips=new Map(data.clips.map(c=>[c.key,c]));templates=new Map();formats=new Map();formatKinds=new Map();bindings=new Map();virtualStops=new Map();defaultFormats=new Map();borrows=new Map();
  for(const [k,v] of data.settings){
    if(k==='template')templates.set(GLOBAL_SCOPE,validateTemplate(v));
    else if(typeof k==='string'&&k.startsWith('template:'))templates.set(validScope(k.slice(9)),validateTemplate(v));
    else if(typeof k==='string'&&k.startsWith('formatName:')){const s=validScope(k.slice(11));if(formatId(s))formats.set(s,validateFormatName(v))}
    else if(typeof k==='string'&&k.startsWith('formatKind:')){const s=validScope(k.slice(11));if(formatId(s))formatKinds.set(s,validateFormatKind(v))}
    else if(typeof k==='string'&&k.startsWith('specialBindings:')){const s=validScope(k.slice(16));bindings.set(s,validateSpecialBindings(v,s))}
    else if(typeof k==='string'&&k.startsWith('virtualStops:')){const s=validScope(k.slice(13));virtualStops.set(s,validateVirtualStops(v,s))}
    else if(typeof k==='string'&&k.startsWith('defaultFormat:')){const s=validScope(k.slice(14));defaultFormats.set(s,validateDefaultFormat(s,v))}
    else if(typeof k==='string'&&k.startsWith('borrow:')){const target=validScope(k.slice(7));borrows.set(target,validateBorrowRules(v,target))}
  }
}
function validateVirtualReferences(rows,formatNames,kinds,parts){
  for(const [scope,kind] of kinds)if(kind==='reminder'&&(parts.get(scope)||[]).some(p=>p.kind!=='prompt'))throw Error('乘客提醒模板不得包含站名变量');
  for(const [base,vs] of rows)for(const v of vs)if(baseScope(v.format)!==base||!formatNames.has(v.format)||!virtualTemplateAllowed(kinds.get(v.format)||'standard',parts.get(v.format)||[]))throw Error('虚拟站引用的提醒模板不存在或无有效提示语');
}
function validateSyncSnapshot(data){
  if(!data||!Array.isArray(data.clips)||!Array.isArray(data.settings)||data.clips.length>10000||data.settings.length>50000)throw Error('音频仓库快照格式无效');
  const keys=new Set(),settingsKeys=new Set(),vs=new Map(),fs=new Map(),ks=new Map(),ts=new Map();
  for(const c of data.clips){
    const s=validScope(clipScope(c)),lang=normalizeLanguage(c.lang);
    if(!['station','prompt'].includes(c.kind)||typeof c.label!=='string'||!clean(c.label)||c.label.length>300||typeof c.filename!=='string'||c.filename.length>300||!(c.blob instanceof Blob)||c.blob.size<=0||c.blob.size>MAX_CLIP||c.key!==key(c.kind,c.label,s,lang)||keys.has(c.key))throw Error('音频仓库片段无效');
    keys.add(c.key);
  }
  if(totalSize(data.clips)>MAX_TOTAL)throw Error('音频仓库超过 100 MB');
  for(const row of data.settings){
    if(!Array.isArray(row)||row.length!==2)throw Error('报站设置格式无效');
    const [k,v]=row;if(typeof k!=='string'||settingsKeys.has(k))throw Error('报站设置标识无效');
    settingsKeys.add(k);
    if(k==='template')validateTemplate(v);
    else if(k.startsWith('template:')){const s=validScope(k.slice(9));ts.set(s,validateTemplate(v))}
    else if(k.startsWith('formatName:')){const s=validScope(k.slice(11));if(!formatId(s))throw Error('报站格式标识无效');fs.set(s,validateFormatName(v))}
    else if(k.startsWith('formatKind:')){const s=validScope(k.slice(11));if(!formatId(s))throw Error('报站格式标识无效');ks.set(s,validateFormatKind(v))}
    else if(k.startsWith('specialBindings:'))validateSpecialBindings(v,validScope(k.slice(16)));
    else if(k.startsWith('virtualStops:')){const s=validScope(k.slice(13));vs.set(s,validateVirtualStops(v,s))}
    else if(k.startsWith('defaultFormat:'))validateDefaultFormat(validScope(k.slice(14)),v);
    else if(k.startsWith('borrow:'))validateBorrowRules(v,validScope(k.slice(7)));
    else throw Error('未知报站设置，请更新程序后再恢复');
  }
  validateVirtualReferences(vs,fs,ks,ts);return data;
}
async function replaceSyncSnapshot(data){
  if(uploading)throw Error('音频仍在保存，请稍后恢复');
  validateSyncSnapshot(data);stop();
  await write((store,prefs)=>{store.clear();prefs.clear();for(const c of data.clips)store.put(c);for(const [k,v] of data.settings)prefs.put(v,k)},false);
  hydrate(data);ready=true;refreshStations(false);deps.virtualChanged?.();
}

return {init,refresh,select,play,stop,syncSnapshot:getAll,validateSyncSnapshot,replaceSyncSnapshot,key,scopeForRoute,routeScopeForRoute,routeScopeId,formatScope,formatId,baseScope,validateFormatName,validateFormatKind,validateSpecialBindings,validateVirtualStops,virtualFlags,buildPlaybackSequence,startPlaybackIndex,virtualRowsForRoute,virtualTemplateAllowed,validateDefaultFormat,scopeLabel,validScope,resolveTemplate,validateTemplate,stationList,formalEndIndex,partAsset,validateBorrowRules,ruleMatches};
});
