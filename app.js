'use strict';
const C=RouteCore,$=id=>document.getElementById(id);
const STORAGE='shantou-bus-route-records-v1',VIEW_PREFS='shantou-bus-view-v1',DRAFT_REVISION=2;
const directionFolded={outbound:false,inbound:false};
let project=C.blank(),draft=C.blankRoute(),view='entry',analysis=null,toastTimer=null;
const clone=v=>JSON.parse(JSON.stringify(v));
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
const trim=s=>String(s||'').trim();
function activeRoute(){return project.routes.find(r=>r.id===draft.id)||null}
function fingerprint(r){return JSON.stringify(r)}
function dirty(){const saved=activeRoute();return saved?fingerprint(saved)!==fingerprint(draft):fingerprint(C.blankRoute())!==fingerprint(draft)}
function setStatus(value,bad=false){$('save-status').textContent=value;$('save-status').style.color=bad?'#a33d34':''}
function persist(kind='draft'){
  try{localStorage.setItem(STORAGE,JSON.stringify({...project,draft,draftRevision:DRAFT_REVISION}));setStatus(dirty()?'草稿已保存于本机':project.routes.length?'已保存于本机':'尚未录入资料');RepoSync.changed(kind);return true}
  catch(e){setStatus('本地保存失败，请导出备份',true);return false}
}
function message(s,type='error'){const el=$('message');el.textContent=s;el.className='message'+(type==='success'?' success':'');el.hidden=!s}
function showToast(s){const el=$('toast');el.textContent=s;el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,3000)}
function updateRouteLabels(){
  const start=trim(draft.start)||'起始站',end=trim(draft.end)||'终点站';
  $('outbound-label').textContent=start+' → '+end;
  $('inbound-label').textContent=end+' → '+start;
  for(const key of ['outbound','inbound']){
    const label=C.directionLabel(draft,key),other=key==='outbound'?'inbound':'outbound';
    $(key+'-title').textContent=label+((key==='inbound'&&draft.inboundProvisional)?'（待校对）':'');
    if(draft.dispatchMode==='dual-loop')$(key+'-label').textContent=label+' · 独立环线，沿实际站序录入';
    $(key+'-stop-count').setAttribute('aria-label',label+'站点总数');
    $(key+'-fold').setAttribute('aria-label',(directionFolded[key]?'展开':'收起')+label+'站点列表');
    const add=$(key+'-card').querySelector('.add-bottom');if(add)add.textContent='＋ 在末尾添加'+label+'站点';
    const copy=$('copy-to-'+other);copy.textContent='反向复制到'+C.directionLabel(draft,other);copy.disabled=draft.dispatchMode==='dual-loop';copy.title=copy.disabled?'双环线的两个环分别录入':'反转站点顺序及行驶步骤';
  }
}
function companySelection(id){const v=$(id).value;return v.startsWith('company:')?v.slice(8):null}
function refreshCompanySelect(id){
  const select=$(id),old=select.value;
  select.innerHTML=option('all','全部公司')+C.groupCompanies(project.routes).map(g=>option('company:'+g.key,g.label)).join('');
  if([...select.options].some(o=>o.value===old))select.value=old;
}
function companyRouteOptions(routes){
  return C.groupCompanies(routes).map(g=>'<optgroup label="'+esc(g.label)+'">'+g.routes.map(r=>option('saved:'+r.id,routeText(r))).join('')+'</optgroup>').join('');
}
function sidebarRouteId(){
  const active=view==='diagram'?$('diagram-route')?.value:view==='announcement'?$('announce-route')?.value:'';
  return active?.startsWith('saved:')?active.slice(6):draft.id;
}
function highlightSidebarRoute(){
  const id=sidebarRouteId();
  for(const btn of $('route-list').querySelectorAll('[data-id]'))btn.classList.toggle('selected',btn.dataset.id===id);
}
function renderList(){
  const list=$('route-list'),position={left:list.scrollLeft,top:list.scrollTop};
  const focused=list.contains(document.activeElement)?document.activeElement.closest('[data-id]')?.dataset.id:null;
  refreshCompanySelect('sidebar-company');
  const subset=C.filterCompanies(project.routes,companySelection('sidebar-company'));
  $('route-count').textContent=new Set(subset.map(C.versionGroup)).size;
  const s=$('search').value.trim().toLowerCase();
  const rs=subset.filter(r=>[r.number,r.start,r.end,C.periodLabel(r),C.companyLabel(r),...r.outbound.stops.flatMap(x=>[x.station,...C.stopSteps(x).map(step=>step.road)]),...r.inbound.stops.flatMap(x=>[x.station,...C.stopSteps(x).map(step=>step.road)])].some(v=>v.toLowerCase().includes(s)));
  $('route-list').innerHTML=rs.length?C.groupCompanies(rs).map(g=>'<section class="company-group"><h3 class="company-heading">'+esc(g.label)+'</h3><div class="company-routes">'+g.routes.map(r=>'<button class="route-item'+(r.id===sidebarRouteId()?' selected':'')+'" data-id="'+esc(r.id)+'"><span class="route-number">'+esc(r.number)+'</span><span class="route-text"><span class="route-title">'+esc(r.start)+' → '+esc(r.end)+'</span><span class="route-period">'+esc(C.periodLabel(r))+'</span><span class="route-sub">'+esc(C.directionLabel(r,'outbound'))+' '+r.outbound.stops.length+' 站 · '+esc(C.directionLabel(r,'inbound'))+' '+r.inbound.stops.length+' 站'+(r.inboundProvisional?'（待校对）':'')+($('sidebar-show-virtual').checked&&Announce.virtualRowsForRoute(r).length?' · 虚拟 '+Announce.virtualRowsForRoute(r).length+' 个':'')+'</span></span></button>').join('')+'</div></section>').join(''):'<div class="list-empty">'+(project.routes.length?'没有符合搜索条件或公司的线路。':'暂无线路，点击「新增线路」开始。')+'</div>';
  $('direction-badge').textContent=new Set(project.routes.map(C.versionGroup)).size;
  // Replacing button markup must not move the mobile horizontal strip or
  // desktop list, nor move keyboard focus back to the start of the document.
  if(focused){const btn=[...list.querySelectorAll('[data-id]')].find(b=>b.dataset.id===focused);btn?.focus({preventScroll:true})}
  list.scrollLeft=position.left;list.scrollTop=position.top;
}
function stepMarkup(step,prefix,stationIndex,j,length,officialStart){
  const multi=length>1,first=stationIndex===0,last=j===length-1;
  const stepPrefix=prefix+(multi?' 第 '+(j+1)+' 步':'');
  const legacy=!!step.movement&&!C.MOVEMENTS.includes(step.movement);
  const opts='<option value="">'+(!multi&&(first||officialStart)?(officialStart?'首站（无需选择）':'无上一站（无需选择）'):'未选择')+'</option>'+
    C.MOVEMENTS.map(m=>'<option value="'+esc(m)+'"'+(step.movement===m?' selected':'')+'>'+esc(m)+'</option>').join('')+
    (legacy?'<option value="'+esc(step.movement)+'" selected>旧记录（保留）</option>':'');
  const original=legacy?'<details class="legacy-movement"><summary>查看原行驶描述</summary><p>'+esc(step.movement)+'</p></details>':'';
  return '<div class="travel-step'+(multi?' multi-step':'')+'" data-step="'+j+'">'+
    (multi?'<div class="step-head"><span>第 '+(j+1)+' 步 · '+(last?'到站道路':'途中道路')+'</span><button type="button" class="step-delete" data-step-action="delete" aria-label="'+stepPrefix+' 删除行驶步骤">删除步骤</button></div>':'')+
    '<div class="movement-field"><label><span class="mobile-label">行驶方式（从上一处）</span><select data-field="movement" aria-label="'+stepPrefix+' 行驶方式">'+opts+'</select></label>'+original+'</div>'+
    '<label class="road-field"><span class="mobile-label">'+(last?'进入道路 / 所在道路':'进入的途中道路')+'</span><input data-field="road" aria-label="'+stepPrefix+' '+(last?'进入道路 / 所在道路':'进入的途中道路')+'" maxlength="300" placeholder="'+(!multi&&(first||officialStart)?'填写本站所在道路':last?'手动填写道路名称':'填写进入的途中道路')+'" value="'+esc(step.road)+'" autocomplete="off"></label></div>';
}
function rowMarkup(r,key,i,length,startIndex,endIndex){
  const label=esc(C.directionLabel(draft,key)),prefix=label+' 第 '+(i+1)+' 站',steps=C.stopSteps(r),officialStart=i===startIndex,officialEnd=i===endIndex;
  return '<div class="station-row" data-index="'+i+'"><span class="row-num">'+(i+1)+'</span>'+
    '<div class="station-field"><label><span class="mobile-label">站点名称</span><input data-field="station" aria-label="'+prefix+' 站点名称" maxlength="300" placeholder="填写站点名称" value="'+esc(r.station)+'" autocomplete="off"></label><div class="station-start-control">'+
    (officialStart?'<span class="official-start-tag" data-official-start="true">首站</span>':'<button type="button" class="set-start-btn" data-action="set-start" aria-label="'+prefix+' 设为首站">设为首站</button>')+
    (officialEnd?'<span class="official-end-tag" data-official-end="true">终点站</span>':'<button type="button" class="set-start-btn" data-action="set-end" aria-label="'+prefix+' 设为终点站">设为终点站</button>')+'</div></div>'+
    '<div class="steps-field">'+steps.map((step,j)=>stepMarkup(step,prefix,i,j,steps.length,officialStart)).join('')+
    (i>0?'<button type="button" class="add-step" data-step-action="add" aria-label="'+prefix+' 添加行驶步骤" '+(steps.length>=C.MAX_STEPS?'disabled':'')+'>＋ 添加行驶步骤</button>':'')+
    (i===0&&steps.length>1?'<p class="field-note">列表第一行没有上一站，已录步骤保留供核对。</p>':'')+(r.gapBefore?'<p class="field-note">原资料在本站前省略了站点。<button type="button" class="small secondary" data-action="resolve-gap">标记已补齐</button></p>':'')+'</div>'+
    '<div class="row-actions"><button class="icon-btn" data-action="up" title="上移" aria-label="'+prefix+' 上移" '+(i===0?'disabled':'')+'>↑</button>'+
    '<button class="icon-btn" data-action="down" title="下移" aria-label="'+prefix+' 下移" '+(i===length-1?'disabled':'')+'>↓</button>'+
    '<button class="icon-btn del-row" data-action="delete" title="删除" aria-label="'+prefix+' 删除">×</button></div></div>';
}
function insertGapMarkup(key,index,length){
  const label=esc(C.directionLabel(draft,key)),position=index===0?'在列表第一站前插入站点':'在第 '+index+' 站与第 '+(index+1)+' 站之间插入站点';
  return '<div class="insert-gap"><button type="button" class="insert-stop" data-insert-before="'+index+'" aria-label="'+label+' '+position+'" title="'+position+'" '+(length>=C.MAX_STOPS?'disabled':'')+'><span aria-hidden="true">＋</span> '+(index===0?'在列表第一站前插入':'在此插入站点')+'</button></div>';
}
function countFeedback(key,message='',invalid=false){
  const el=$(key+'-count-feedback'),input=$(key+'-stop-count');
  el.textContent=message;el.hidden=!message;input.setAttribute('aria-invalid',String(invalid));
}
// Folding is a view preference only; it never writes or removes route records.
function setDirectionFold(key,folded,{remember=true}={}){
  const label=C.directionLabel(draft,key),button=$(key+'-fold');
  directionFolded[key]=!!folded;
  $(key+'-list-body').hidden=!!folded;
  $(key+'-card').classList.toggle('is-collapsed',!!folded);
  button.setAttribute('aria-expanded',String(!folded));
  button.setAttribute('aria-label',(folded?'展开':'收起')+label+'站点列表');
  button.querySelector('.fold-label').textContent=folded?'展开列表':'收起列表';
  if(remember){try{localStorage.setItem(VIEW_PREFS,JSON.stringify(directionFolded))}catch(_){}}
}
function restoreDirectionFolds(){
  let preferences={};
  try{preferences=JSON.parse(localStorage.getItem(VIEW_PREFS)||'{}')||{}}catch(_){}
  for(const key of ['outbound','inbound']){
    setDirectionFold(key,preferences[key]===true,{remember:false});
    $(key+'-fold').addEventListener('click',()=>setDirectionFold(key,!directionFolded[key]));
  }
}
function renderVirtualEntryRows(key){
  const host=$(key+'-rows');host.querySelectorAll('.entry-virtual').forEach(el=>el.remove());
  if(!$(key+'-show-virtual').checked)return;
  const virtuals=Announce.virtualRowsForRoute(draft,key),rows=draft[key].stops;
  for(let i=0;i<rows.length;i++){
    const real=host.querySelector('.station-row[data-index="'+i+'"]');if(!real)continue;
    const entries=virtuals.filter(v=>v.index===i+1&&v.anchorName===trim(rows[i].station));
    for(const side of ['before','after']){
      const group=entries.filter(v=>v.side===side);if(!group.length)continue;
      const html=group.map(v=>'<div class="entry-virtual" data-virtual-id="'+esc(v.id)+'"><strong>虚拟站</strong><span>'+esc(v.name)+'</span><span class="field-note">乘客提醒 · '+esc(v.anchorName+(v.side==='before'?'之前':'之后'))+'</span></div>').join('');
      real.insertAdjacentHTML(side==='before'?'beforebegin':'afterend',html);
    }
  }
  const stale=virtuals.filter(v=>!rows[v.index-1]||trim(rows[v.index-1].station)!==v.anchorName);
  if(stale.length)host.insertAdjacentHTML('beforeend','<div class="entry-virtual">有 '+stale.length+' 个虚拟站的参照站已变更，请到报站器重新绑定。</div>');
}
function renderRows(key,{syncCount=true}={}){
  const rs=draft[key].stops;
  const start=C.startStopIndex(rs),end=C.endStopIndex(rs);
  $(key+'-rows').innerHTML=rs.map((r,i)=>insertGapMarkup(key,i,rs.length)+rowMarkup(r,key,i,rs.length,start,end)).join('');renderVirtualEntryRows(key);
  if(syncCount)$(key+'-stop-count').value=rs.length;
  countFeedback(key);
  document.querySelectorAll('.add-row[data-direction="'+key+'"]').forEach(btn=>btn.disabled=rs.length>=C.MAX_STOPS);
}
function renderHistoryLinks(){
  const saved=activeRoute(),group=C.versionGroup(draft);
  const groups=new Map();
  for(const r of project.routes){const k=C.versionGroup(r);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r)}
  const own=group&&groups.get(group)||[];
  // A saved member of an established series cannot accidentally detach from it.
  // An independent saved version, or any unsaved draft, may be linked explicitly.
  const established=!!saved&&own.length>1&&C.versionGroup(saved)===group;
  const select=$('history-family');
  select.innerHTML=option('independent','独立线路（不关联）')+[...groups].filter(([k,rs])=>!(saved&&rs.length===1&&rs[0].id===saved.id&&!draft.familyId)).map(([k,rs])=>{
    const first=rs[0],last=rs[rs.length-1];
    return option('family:'+k,routeText(first)+(first.id!==last.id?' · 共 '+rs.length+' 个时期':''));
  }).join('');
  const value=group&&groups.has(group)&&(draft.familyId||established)?'family:'+group:'independent';
  if([...select.options].some(o=>o.value===value))select.value=value;
  select.disabled=established;
  $('history-link-note').textContent=established?'该时期已关联到同一线路系列。修改编号、端点或公司不会解除关联。':'可将独立录入的时期关联到已有系列，不依赖编号、起终点或公司是否相同；保存后生效。';
  renderHistoryVersions();
}
function renderHistoryVersions(){
  const group=C.versionGroup(draft),rows=group?project.routes.filter(r=>C.versionGroup(r)===group):[];
  const shouldShow=rows.length>0;
  $('history-versions').hidden=!shouldShow;
  if(!shouldShow){$('history-version-list').innerHTML='';return}
  const selected=draft.id;
  const versionContents=(r,note='')=>'<span class="history-version-period">'+esc(C.periodLabel(r))+note+'</span><span class="history-version-route">'+esc((r.number||'未填写编号')+' · '+(r.start||'起始站')+' → '+(r.end||'终点站'))+'</span><span class="history-version-company">'+esc(C.companyLabel(r))+'</span>';
  $('history-version-list').innerHTML=rows.map(r=>'<button type="button" class="history-version'+(r.id===selected?' selected':'')+'" data-version-id="'+esc(r.id)+'" '+(r.id===selected?'aria-current="true" disabled':'')+'>'+versionContents(r.id===selected?draft:r,r.id===selected?' · 当前编辑':'')+'</button>').join('')+
    (draft.familyId&&!rows.some(r=>r.id===selected)?'<div class="history-version selected draft">'+versionContents(draft,' · 待保存的新关联')+'</div>':'');
}
function renderForm(){
  const saved=activeRoute();
  $('form-title').textContent=saved?'编辑 '+saved.number+' 线路'+(draft.period?' · '+C.periodLabel(draft):''):draft.familyId?'新增 '+draft.number+' 线路时期':'新增公交线路';
  $('copy-version').hidden=!saved;
  $('route-source-note').textContent=draft.sourceNote||'';$('route-source-note').hidden=!draft.sourceNote;
  $('period-label').value=draft.period||'';
  $('company').value=draft.company||'';
  $('dispatch-mode').value=draft.dispatchMode||'';
  $('inbound-provisional').checked=draft.inboundProvisional===true;
  $('company-options').innerHTML=C.groupCompanies(project.routes).filter(g=>g.key).map(g=>option(g.key,g.label)).join('');
  $('delete-route').hidden=!saved;
  for(const k of ['number','start','end'])$(k).value=draft[k];
  for(const k of ['outbound','inbound'])renderRows(k);
  updateRouteLabels();renderList();renderHistoryLinks();
}
function setView(v){
  if(view==='network'&&v!=='network'&&networkRepairActive&&!repairToggle(false))return;
  if(view==='announcement'&&v!=='announcement')Announce.stop();
  if(view==='topology'&&v!=='topology'){rememberWorkbenchCameras();$('topology-maps').innerHTML=''}
  view=v;
  const drawing=v==='diagram'||v==='network',network=v==='network',topology=v==='topology';
  for(const key of ['entry','analysis','diagram','network','topology','announcement']){
    $(key).hidden=v!==key;
    const tab=$('tab-'+key);tab.classList.toggle('active',v===key);
    if(v===key)tab.setAttribute('aria-current','page');else tab.removeAttribute('aria-current');
  }
  $('workspace').classList.toggle('network-view',network||topology);
  $('route-sidebar').hidden=network||topology;
  if(topology)renderTopologyPanel();
  if(v==='analysis')renderAnalysis();if(v==='entry')for(const k of ['outbound','inbound'])renderVirtualEntryRows(k);
  // The top-level views own their own sections. Reuse a single drawing
  // workspace so camera/rotation controls and their event listeners stay intact.
  if(drawing){
    $(v).append($('diagram-workspace'));
    diagramMode=network?'network':'line';
    renderDiagram({selectors:true});
  }
  if(v==='announcement')Announce.refresh();
  highlightSidebarRoute();
  window.scrollTo({top:0,behavior:'instant'});
}
function allowSwitch(){return !dirty()||confirm('当前存在未保存为线路的草稿。继续会放弃这份草稿（已保存线路不受影响）。是否继续？')}
function openNew({force=false}={}){
  if(!force&&!allowSwitch())return;
  draft=C.blankRoute();message('');persist();renderForm();setView('entry');$('number').focus();
}
function keepPagePosition(action){
  const position={x:window.scrollX,y:window.scrollY};
  try{return action()}finally{
    if(window.scrollX!==position.x||window.scrollY!==position.y)window.scrollTo({left:position.x,top:position.y,behavior:'instant'});
  }
}
function openRoute(id){
  const r=project.routes.find(x=>x.id===id);if(!r)return;
  const changed=draft.id!==id,line=view==='diagram',announce=view==='announcement';
  const lineChanged=line&&$('diagram-route').value!=='draft',announceChanged=announce&&$('announce-route').value!=='draft';
  if(!changed&&!lineChanged&&!announceChanged)return;
  if(changed&&!allowSwitch())return;
  const position={x:window.scrollX,y:window.scrollY};
  // Selecting a line changes the active draft as before. The current
  // workspace is independent: never navigate to entry on a line selection.
  if(announce)Announce.stop();
  if(changed){
    draft=clone(r);
    message('');persist();
    // The chosen route becomes the active draft in the other route-aware
    // views too. Their direction, filters and other UI preferences survive.
    $('diagram-route').value='draft';$('announce-route').value='draft';
    renderForm();
  }
  if(line){
    $('diagram-route').value='draft';
    renderDiagram({selectors:true,keepZoom:true,reframe:true});
  }else if(announce){
    $('announce-route').value='draft';
    Announce.refresh();
  }
  highlightSidebarRoute();
  // Renders can change document height. Restore the requested position,
  // allowing the browser to clamp it if the new route has fewer rows.
  if(window.scrollX!==position.x||window.scrollY!==position.y)window.scrollTo({left:position.x,top:position.y,behavior:'instant'});
}
function copyHistoricalVersion(){
  const source=activeRoute();
  if(!source)return;
  if(dirty()){message('请先保存当前时期的修改，再复制为新时期。');return}
  draft=C.copyVersion(source);
  // An intentionally empty period is a draft marker, not a stored record.
  delete draft.period;
  persist();renderForm();message('已复制原时期全部资料。请填写新的时期名称；线路编号、起终点、公司和站点均可修改，仍关联原线路系列。','success');
  $('period-label').focus();
}
function refreshPeriodSelect(id){
  const select=$(id),previous=select.value;
  const periods=[...new Set([...project.routes.map(C.periodKey),...(['outbound','inbound'].some(k=>draft[k]?.stops?.some(s=>trim(s.station)))?[C.periodKey(draft)]:[])])];
  select.innerHTML=option('all','每条线路最近新增时期')+periods.map(p=>option('period:'+p,p||'未标注时期')).join('');
  if([...select.options].some(o=>o.value===previous))select.value=previous;
}
function refreshNetworkPeriodSelect(){
  const select=$('network-period'),previous=select.value;
  const periods=[...new Set([...project.routes.map(C.periodKey),...(['outbound','inbound'].some(k=>draft[k]?.stops?.some(s=>trim(s.station)))?[C.periodKey(draft)]:[])])];
  const preferred=activeRoute()?C.periodKey(activeRoute()):periods[0]??'';
  const fallback='period:'+(periods.includes(preferred)?preferred:periods[0]??'');
  select.innerHTML=(periods.length?periods:['']).map(p=>option('period:'+p,p||'未标注时期')).join('')+
    option('compare-all','跨时期比较（全部版本）')+option('compare-latest','跨时期比较（每条线路最近新增）');
  // The old implicit "all/latest" selection is deliberately not carried over.
  select.value=[...select.options].some(o=>o.value===previous)?previous:fallback;
}
function periodSelection(id){
  const v=$(id).value;return v.startsWith('period:')?v.slice(7):null;
}
function updateField(key,value){draft[key]=value;updateRouteLabels();renderHistoryVersions();message('');persist()}
function applyStopCount(key,{commit=true}={}){
  const input=$(key+'-stop-count'),rs=draft[key].stops;
  const raw=input.value.normalize('NFKC').trim(),count=/^\d+$/.test(raw)?Number(raw):NaN;
  if(!Number.isInteger(count)||count<0||count>C.MAX_STOPS){
    if(commit){input.value=rs.length;countFeedback(key);showToast('站点总数须为 0 至 '+C.MAX_STOPS+' 的整数')}
    else countFeedback(key,raw?'请输入 0–'+C.MAX_STOPS+' 的整数':'',!!raw);
    return;
  }
  if(count===rs.length){if(commit)input.value=count;countFeedback(key);return}
  const filled=rs.slice(count).filter(C.hasStopData).length;
  if(filled&&!commit){countFeedback(key,'当前 '+rs.length+' 行，离开输入框时确认删除已填站点');return}
  if(filled&&!confirm('将站点总数从 '+rs.length+' 调整为 '+count+'，会删除末尾 '+(rs.length-count)+' 行（其中 '+filled+' 行已填写）。确认继续？')){
    input.value=rs.length;countFeedback(key);return;
  }
  draft[key].stops=C.resizeStops(rs,count);
  renderRows(key,{syncCount:commit});message('');persist();
}
function copyDirection(source){
  const target=source==='outbound'?'inbound':'outbound',from=C.directionLabel(draft,source),to=C.directionLabel(draft,target);
  if(draft.dispatchMode==='dual-loop'){showToast('两环站序不同，请分别录入，不自动反转复制。');return}
  const result=C.reverseStopList(draft[source].stops),existing=draft[target].stops.filter(C.hasStopData).length;
  if(!result.filled){showToast(from+'没有已填写的站点，暂不能复制');return}
  if(existing||trim(draft[target].heading)){
    const supplement=C.supplementReverseStops(draft[source].stops,draft[target].stops);
    draft[target]={...draft[target],stops:supplement.stops};
    renderRows(target);persist();
    const notice='已保留'+to+'全部原有站点及资料，匹配 '+supplement.matched+' 个反向相邻路段，补充 '+supplement.filled+' 项空缺道路或行驶方式。';
    message(notice,'success');showToast(notice);return;
  }
  draft[target]={heading:'',stops:result.stops};
  renderRows(target);message('');persist();
  const notice='已将'+from+'反向复制到'+to+'，共 '+result.stops.length+' 行（'+result.filled+' 行有资料）。';
  const warning=(result.pending?' '+result.pending+' 个未填写或无法可靠反转的行驶方式已留空，请核对。':'')+(result.skippedOriginSteps?' 原首站的额外行驶记录未复制为反向转向，原方向资料保留。':'')+(draft[source].stops.some(s=>s.isStart===true||s.isEnd===true)?' 已将明确指定的首站、终点站互换。':'');
  message(notice+warning,warning?'error':'success');
  showToast(notice+warning);
}
function insertRow(key,index){
  const rs=draft[key].stops;
  if(rs.length>=C.MAX_STOPS){showToast('每个方向最多录入 '+C.MAX_STOPS+' 站');return}
  if(!Number.isInteger(index)||index<0||index>rs.length)return;
  const between=index<rs.length,nextFilled=between&&C.hasStopData(rs[index]);
  draft[key].stops=C.insertStop(rs,index);
  renderRows(key);persist();message('');
  if(directionFolded[key])setDirectionFold(key,false);
  const field=$(key+'-rows').querySelector('.station-row[data-index="'+index+'"] [data-field="station"]');
  if(field){field.focus({preventScroll:true});field.scrollIntoView({block:'nearest',inline:'nearest'})}
  if(between)showToast('已插入第 '+(index+1)+' 站。'+(nextFilled?'原站点及行驶步骤已保留，请核对新增站点和下一站之间的行驶方式。':''));
}
function addRow(key){insertRow(key,draft[key].stops.length)}
function stepAction(key,i,action,j){
  const rs=draft[key].stops,stop=rs[i];if(!stop)return;
  const steps=C.stopSteps(stop);
  if(action==='add'){
    if(i===0||steps.length>=C.MAX_STEPS)return;
    steps.push(C.emptyStep());
  }else if(action==='delete'){
    if(steps.length<=1||!Number.isInteger(j)||j<0||j>=steps.length)return;
    if(C.hasStepData(steps[j])&&!confirm('删除该行驶步骤及其中填写的道路？不会删除这个站点。'))return;
    steps.splice(j,1);
  }else return;
  rs[i]=C.withStopSteps(stop,steps);renderRows(key);message('');persist();
  if(action==='add'){
    const newRow=$(key+'-rows').querySelector('.station-row[data-index="'+i+'"]');
    newRow?.querySelector('.travel-step[data-step="'+(steps.length-1)+'"] select')?.focus();
  }
}
function rowAction(key,i,action){
  const rs=draft[key].stops;
  if(i<0||i>=rs.length)return;
  if(action==='set-start'||action==='set-end'){
    try{draft[key].stops=action==='set-start'?C.setStartStop(rs,i):C.setEndStop(rs,i)}
    catch(e){showToast(e.message);return}
    renderRows(key);message('');persist();showToast('已将第 '+(i+1)+' 站设为正式'+(action==='set-start'?'首站':'终点站')+'，其他站及行驶步骤保留。');return;
  }
  if(action==='delete'){const r=rs[i];if(C.hasStopData(r)&&!confirm('删除这条站点记录？保存前不会改动已保存线路。'))return;rs.splice(i,1)}
  else if(action==='resolve-gap'){if(!confirm('确认本站之前遗漏的站点已全部补齐？'))return;delete rs[i].gapBefore}
  else if((action==='up'&&i>0)||(action==='down'&&i<rs.length-1)){
    const j=action==='up'?i-1:i+1;
    [rs[i],rs[j]]=[rs[j],rs[i]];
    if(C.startStopIndex(rs)>C.endStopIndex(rs)){
      [rs[i],rs[j]]=[rs[j],rs[i]];showToast('正式首站不能位于终点站之后');return;
    }
  }
  else return;
  renderRows(key);message('');persist();
}
function saveRoute(next=false){
  const toSave=clone(draft);if(!toSave.id)toSave.id=uid();
  let cleaned;
  try{
    cleaned=C.validateRoute(toSave);
    if(cleaned.familyId&&!C.periodKey(cleaned))throw Error('复制的历史版本需要填写新的时期名称。');
    if(project.routes.some(r=>r.id!==cleaned.id&&C.periodKey(r)===C.periodKey(cleaned)&&(C.versionGroup(r)===C.versionGroup(cleaned)||C.sameRouteIdentity(r,cleaned))))throw Error('相同线路及时期已存在，请更换时期名称或编辑原版本。');
    // A new version is associated only by an explicitly selected/copy lineage.
    // Matching mutable metadata is never proof that two services share a history.

  }catch(e){message(e.message);$('message').scrollIntoView({block:'nearest'});return false}
  const idx=project.routes.findIndex(r=>r.id===cleaned.id);
  if(idx>=0)project.routes[idx]=cleaned;else project.routes.push(cleaned);
  draft=clone(cleaned);
  if(companySelection('sidebar-company')!==null&&companySelection('sidebar-company')!==C.companyKey(cleaned))$('sidebar-company').value='all';
  const ok=persist('data');
  if(next)openNew({force:true});else renderForm();
  if(ok){message('线路 '+cleaned.number+' 已保存。'+(next?'可以继续录入下一条。':''),'success');showToast('线路 '+cleaned.number+' 已保存')}
  else message('线路仅暂存在当前页面，浏览器存储失败。请立即导出 JSON 备份。');
  return true;
}
function deleteRoute(){
  const r=activeRoute();if(!r||!confirm('确认删除 '+r.number+' 线路 · '+C.periodLabel(r)+' 的去程、回程记录？其他时期不受影响。建议先导出备份。'))return;
  project.routes=project.routes.filter(x=>x.id!==r.id);draft=C.blankRoute();persist('data');renderForm();message('已删除线路。','success');showToast('已删除线路');
}
// Road junction editor: saved independently of route/stop records and scoped
// to one historical period. Existing JSON / GitHub snapshots remain compatible.
let junctionEditing=null,separationEditing=null;
let topologyCache=null,autoEditing=null,autoLimit=50;
function resolvedTopology(extra=null){
  const routes=project.routes,
    manual=C.projectTopology(project);
  if(!topologyCache||topologyCache.manual!==project.topology||topologyCache.routes.length!==routes.length||routes.some((r,i)=>r!==topologyCache.routes[i])){
    topologyCache={manual:project.topology,routes:[...routes],value:C.deriveTopology(routes,manual)};
  }
  if(extra&&!routes.some(r=>r.id===extra.id&&fingerprint(r)===fingerprint(extra))){
    if(extra._diagramVariant)return topologyCache.value;
    return C.deriveTopology([...routes.filter(r=>r.id!==extra.id),extra],manual);
  }
  return topologyCache.value;
}
// Independent source maps for road-junction review. They deliberately reuse
// the single-route model/renderer, never a partially aligned network layout.
const workbenchSelections=new Map(),workbenchCameras=new Map();
let workbenchModels=new Map(),workbenchSourceRefs=new Set(),workbenchPlacements=[],workbenchPicked=null,workbenchImpactTimer=null;
let workbenchFocusId=null,workbenchLocationSelection=null;
const DRAFT_REVIEW='__topology_draft__';
function workbenchCandidates(){
  const p=topologyPeriod(),saved=project.routes.filter(r=>C.periodKey(r)===p).map(r=>({id:r.id,route:r,label:routeText(r)}));
  const active=project.routes.find(r=>r.id===draft.id);
  if(C.periodKey(draft)===p&&['outbound','inbound'].some(k=>draft[k]?.stops?.some(s=>trim(s.station)))&&(!active||fingerprint(active)!==fingerprint(draft)))saved.unshift({id:DRAFT_REVIEW,route:draft,label:'当前草稿 · '+routeText(draft)});
  return saved;
}
function workbenchSelected(){
  const p=topologyPeriod(),candidates=workbenchCandidates();
  if(!workbenchSelections.has(p)){
    const ids=new Set((typeof networkApplied!=='undefined'?networkApplied:[]).filter(id=>candidates.some(c=>c.id===id)).slice(0,3));
    if(!ids.size){
      const selected=$('diagram-route')?.value;
      if(candidates.some(c=>c.id===selected))ids.add(selected);
      else if(candidates[0]?.id===DRAFT_REVIEW)ids.add(DRAFT_REVIEW);
      else if(draft.id&&candidates.some(c=>c.id===draft.id))ids.add(draft.id);
    }
    workbenchSelections.set(p,ids);
  }
  const ids=workbenchSelections.get(p);for(const id of [...ids])if(!candidates.some(c=>c.id===id))ids.delete(id);
  return ids;
}
function workbenchTopology(){
  return view!=='network'&&workbenchSelected().has(DRAFT_REVIEW)?resolvedTopology(draft):resolvedTopology();
}
function renderWorkbenchPicker(){
  const candidates=workbenchCandidates(),ids=workbenchSelected(),q=trim($('topology-route-search').value).toLowerCase();
  $('topology-route-summary').textContent='选择对照线路 · 已选 '+ids.size+' 条';
  $('topology-route-list').innerHTML=candidates.filter(c=>(!q||c.label.toLowerCase().includes(q))&&(!$('topology-route-selected').checked||ids.has(c.id))).map(c=>'<label class="workbench-route-option"><input type="checkbox" data-workbench-route="'+esc(c.id)+'" '+(ids.has(c.id)?'checked':'')+'><strong>'+esc(c.id===DRAFT_REVIEW?'草稿':c.route.number||'未编号')+'</strong><span>'+esc(c.label)+'</span></label>').join('')||'<p class="field-note">没有符合条件的线路。</p>';
  $('topology-route-clear').disabled=!ids.size;
}
function workbenchCamera(id){
  if(!workbenchCameras.has(id))workbenchCameras.set(id,{rotation:0,direction:'both',scale:1,fit:'all',left:0,top:0});
  return workbenchCameras.get(id);
}
function rememberWorkbenchCameras(){
  for(const card of $('topology-maps').querySelectorAll('[data-review-id]')){
    const v=card.querySelector('.workbench-map-viewport');if(!v)continue;
    const c=workbenchCamera(card.dataset.reviewId);c.left=v.scrollLeft;c.top=v.scrollTop;
  }
}
function sizeWorkbenchMap(card,center=false){
  const v=card.querySelector('.workbench-map-viewport'),svg=v?.querySelector('svg');if(!svg)return;
  const c=workbenchCamera(card.dataset.reviewId),w=Number(svg.dataset.baseWidth),h=Number(svg.dataset.baseHeight);
  if(!w||!h)return;
  // Fit each card independently. Scroll/pinch the enlarged drawing inside
  // the card, without changing the other source maps or the route editor.
  const fit=Math.min((v.clientWidth||320)/w,(v.clientHeight||280)/h,1);
  const base=c.fit==='all'?fit:c.fit==='width'?Math.min((v.clientWidth||320)/w,1):Math.max(fit,.72);
  const scale=Math.max(.005,base*c.scale);
  svg.style.width=(w*scale)+'px';svg.style.height=(h*scale)+'px';
  card.querySelector('[data-review-zoom]').textContent=Math.round(scale*100)+'%';
  v.scrollLeft=center?Math.max(0,(svg.clientWidth-v.clientWidth)/2):c.left;
  v.scrollTop=center?Math.max(0,(svg.clientHeight-v.clientHeight)/2):c.top;
}
function reviewLocationLabel(loc){
  const roads=loc.from&&loc.to?(loc.from===loc.to?loc.from:loc.from+' → '+loc.to):(loc.from||loc.to||'道路待录入');
  return loc.beforeStation+' → '+loc.afterStation+' · '+roads+(loc.delta===null?'（走向待录入）':'');
}
function reviewPlacementRule(loc,t){
  const j=t.junctions.find(j=>j.period===topologyPeriod()&&(j.locations?.some(l=>{const match=C.locationMatch(l,loc);return match&&(!loc.pickedOnMap||loc.from!==loc.to||loc.delta!==0||Math.abs(match.fraction-loc.fraction)<.06)})||loc.sourceKey&&j.sourceRefs?.includes(loc.sourceKey)));
  if(j)return j;
  const hit=loc.sourceKey&&t.automatic.flatMap(g=>g.refs).find(e=>e.sourceKey===loc.sourceKey)?.manualId;
  return hit?t.junctions.find(j=>j.id===hit):null;
}
function reviewSequence(route,locations,directions,t,plotted){
  return '<div class="review-sequence"><h4>完整站序与路口选点</h4><p class="field-note">所有原始站点均在下方。点击两站之间的「＋」选定路口；灰色路段尚无完整绘图信息，不代表真实道路形状。</p><div class="review-sequence-columns">'+directions.map(k=>{
    const byIndex=new Map();for(const l of locations.values())if(l.direction===k){if(!byIndex.has(l.stationIndex))byIndex.set(l.stationIndex,[]);byIndex.get(l.stationIndex).push(l)}
    const rows=route[k].stops.map((st,i)=>({st,index:i+1})).filter(v=>trim(v.st.station));
    return '<section class="review-sequence-direction"><h5>'+esc(C.directionLabel(route,k))+' · '+rows.length+' 站</h5><div class="review-sequence-body">'+(rows.map(({st,index})=>{
      const steps=byIndex.get(index)||[],buttons=steps.map(loc=>{
        const confirmed=reviewPlacementRule(loc,t),drawn=plotted.has(loc.key),label=loc.from&&loc.to?(loc.from===loc.to?loc.from:loc.from+' → '+loc.to):'道路待录入';
        return '<button type="button" class="review-sequence-leg '+(drawn?'':'unmapped')+'" data-review-location="'+esc(loc.key)+'" title="'+esc(reviewLocationLabel(loc))+'"><span class="review-location-plus">'+(confirmed?'✓':'＋')+'</span><span>'+esc(label)+(steps.length>1?' · 第 '+loc.stepIndex+' 步':'')+'<small>'+esc(confirmed?'已注册 · '+confirmed.name:drawn?'在此建立路口':'在此建立路口 · 待绘制')+'</small></span></button>';
      }).join('');
      return buttons+'<button type="button" class="review-sequence-stop" data-review-station="'+esc(st.station)+'" data-review-road="'+esc(st.road||'')+'"><span>'+index+'</span><strong>'+esc(st.station)+'</strong><small>'+esc(st.road||'未录道路')+'</small></button>';
    }).join('')||'<p class="field-note">此方向没有站点资料。</p>')+'</div></section>';
  }).join('')+'</div></div>';
}
function renderWorkbenchMaps({remember=true}={}){
  if(remember)rememberWorkbenchCameras();
  const selected=workbenchCandidates().filter(c=>workbenchSelected().has(c.id)),t=workbenchTopology(),colors=sharedRouteColors();
  workbenchModels=new Map();const html=selected.map(c=>{
    const camera=workbenchCamera(c.id),model=D.buildOverlayWithTopology(c.route,t),layers=model.layers.filter(l=>camera.direction==='both'||l.direction===camera.direction);
    const directions=['outbound','inbound'].filter(k=>camera.direction==='both'||k===camera.direction),locations=new Map(C.junctionPickLocations(c.route).map(l=>[l.key,l]));
    const plotted=new Set(layers.flatMap(l=>l.chunk.segments.map(s=>l.direction+':'+s.stationIndex+':'+s.stepIndex)));
    const total=directions.reduce((n,k)=>n+c.route[k].stops.filter(s=>trim(s.station)).length,0);
    const mapped=new Set(layers.flatMap(l=>l.chunk.stations.map(st=>l.direction+':'+st.index))).size;
    workbenchModels.set(c.id,{...c,model,locations});
    const visible=layers.some(l=>l.chunk.stations.length||l.chunk.segments.length),color=colors.byId.get(c.route.id)||colors.draftColor;
    const markers=layers.flatMap(l=>l.chunk.segments.flatMap(s=>s.confirmedJunctions||[])),conflicts=markers.filter(m=>m.turnConflict).length;
    const graphic=visible?overlaySvg({...model,layers},color,c.route.id||c.id,D.stopServices(c.route),[],c.route,{rotation:camera.rotation,showAuto:true,showConfirmed:true,review:true,locations}):'<p class="field-note workbench-empty">尚未录入可绘制的道路。请直接在下方完整站序图中选择两站之间的位置。</p>';
    const sequence=reviewSequence(c.route,locations,directions,t,plotted);
    return '<article class="workbench-map-card'+(workbenchFocusId===c.id?' workbench-expanded':'')+'" data-review-id="'+esc(c.id)+'"><div class="workbench-map-title"><span class="workbench-route-badge" style="--line-color:'+esc(color)+'">'+esc(c.id===DRAFT_REVIEW?'草稿':c.route.number||'—')+'</span><div><strong>'+esc((c.route.start||'起点')+' → '+(c.route.end||'终点'))+'</strong><small>'+esc(C.companyLabel(c.route))+' · '+total+' 条停站记录 / 已绘制 '+mapped+(mapped<total?'，其余完整列于下方':'')+(conflicts?' · '+conflicts+' 个转向矛盾':'')+'</small></div><button data-review-action="expand" type="button" class="small secondary">'+(workbenchFocusId===c.id?'恢复对照':'展开大图')+'</button><button data-review-action="remove" type="button" class="small secondary" aria-label="移除该对照线路">×</button></div><div class="workbench-map-controls"><select aria-label="对照图方向" data-review-direction>'+[['both','去程＋回程'],['outbound',C.directionLabel(c.route,'outbound')],['inbound',C.directionLabel(c.route,'inbound')]].map(([k,name])=>'<option value="'+k+'" '+(camera.direction===k?'selected':'')+'>'+esc(name)+'</option>').join('')+'</select><button data-review-action="minus" class="small" type="button" aria-label="缩小">−</button><span data-review-zoom>100%</span><button data-review-action="plus" class="small" type="button" aria-label="放大">＋</button><button data-review-action="fit" class="small" type="button">完整全图</button><button data-review-action="width" class="small" type="button">适应宽度</button><button data-review-action="readable" class="small" type="button">清晰查看</button><button data-review-action="rotate" class="small" type="button" aria-label="右转90度">↷</button></div><p class="field-note review-map-help">点道路、转弯处的「＋」直接选定建路口的位置。地图支持滚动查看全部片段。</p><div class="workbench-map-viewport" tabindex="0">'+graphic+'</div><div class="review-location-detail" hidden></div>'+sequence+'</article>';
  }).join('');
  $('topology-maps').innerHTML=html||'<div class="workbench-empty"><p>勾选一条或多条线路，查看完整单线路图及站序。</p></div>';
  for(const card of $('topology-maps').querySelectorAll('[data-review-id]'))sizeWorkbenchMap(card);
  renderLocationSelection();
}
function reviewLocationGraphic(layers,locations){
  const hits=[],markers=[],seen=new Set();
  for(const l of layers)for(const s of l.chunk.segments){
    const key=l.direction+':'+s.stationIndex+':'+s.stepIndex,loc=locations?.get(key);if(!loc||s.points.length<2)continue;
    const p=s.points,vertex=p.findIndex((_,i)=>i>0&&i<p.length-1&&s.edgeRoads[i-1]!==s.edgeRoads[i]);
    const at=vertex>=0?p[vertex]:s.delta!==0&&p.length>2?p[1]:{x:(p[0].x+p.at(-1).x)/2,y:(p[0].y+p.at(-1).y)/2};
    const title=esc(reviewLocationLabel(loc)),attrs=' data-review-location="'+esc(key)+'"';
    hits.push('<polyline class="review-location-hit"'+attrs+' points="'+pointString(p)+'" fill="none" stroke="transparent" stroke-width="25" pointer-events="stroke"><title>'+title+'</title></polyline>');
    const mk=key+':'+at.x+','+at.y;if(seen.has(mk))continue;seen.add(mk);
    markers.push('<g class="review-map-location"'+attrs+' tabindex="0" role="button" aria-label="'+title+'"><title>'+title+'</title><circle cx="'+at.x+'" cy="'+at.y+'" r="12" fill="#fff" stroke="#176d73" stroke-width="2.5"/><path d="M'+(at.x-5)+' '+at.y+'h10M'+at.x+' '+(at.y-5)+'v10" fill="none" stroke="#176d73" stroke-width="2.5" stroke-linecap="round" pointer-events="none"/></g>');
  }
  return {hits:hits.join(''),markers:markers.join('')};
}
function renderLocationSelection(){
  const selection=workbenchLocationSelection;$('topology-back-to-position').disabled=view==='network'?!networkRepairContext:!selection;
  for(const card of $('topology-maps').querySelectorAll('[data-review-id]')){
    const box=card.querySelector('.review-location-detail'),active=selection&&card.dataset.reviewId===selection.id;
    box.hidden=!active;
    for(const el of card.querySelectorAll('[data-review-location]'))el.classList.toggle('review-location-selected',!!active&&el.dataset.reviewLocation===selection.loc.key);
    if(!active)continue;
    const loc=selection.loc,rule=reviewPlacementRule(loc,workbenchTopology());
    box.innerHTML='<strong>已选位置：'+esc(reviewLocationLabel(loc))+'</strong><p class="field-note">'+esc(C.directionLabel(workbenchModels.get(selection.id).route,loc.direction))+' · 第 '+loc.stationIndex+' 站前，第 '+loc.stepIndex+' 步'+(loc.gap?' · 原资料有断点':'')+(loc.from&&loc.from===loc.to&&loc.delta===0?' · 路段示意位置 '+Math.round(loc.fraction*100)+'%':'')+'</p><div class="topology-actions"><button type="button" class="primary small" data-review-action="place-new">'+(rule?'编辑已注册路口':'在此建立路口')+'</button><button type="button" class="secondary small" data-review-action="place-bind" '+($('topology-form').hidden?'disabled':'')+'>归入正在编辑的路口</button>'+(Array.from(card.querySelectorAll('.review-map-location')).some(el=>el.dataset.reviewLocation===loc.key)?'<button type="button" class="small secondary" data-review-action="place-locate">定位到图上</button>':'')+'</div>';
  }
}
function workbenchSelectLocation(id,key,element,event){
  const source=workbenchModels.get(id),base=source?.locations.get(key);if(!base)return;
  const loc={...base};if(element?.classList.contains('review-location-hit')&&loc.from&&loc.from===loc.to&&loc.delta===0&&event){
    const svg=element.ownerSVGElement,ctm=svg?.getScreenCTM();if(ctm){
      const q=new DOMPoint(event.clientX,event.clientY).matrixTransform(ctm.inverse()),pts=Array.from(element.points),a=pts[0],b=pts.at(-1),dx=b.x-a.x,dy=b.y-a.y;
      if(dx*dx+dy*dy>0){loc.pickedOnMap=true;loc.fraction=Math.max(.05,Math.min(.95,((q.x-a.x)*dx+(q.y-a.y)*dy)/(dx*dx+dy*dy)));}
    }
  }
  workbenchLocationSelection={id,loc};renderLocationSelection();
  $('topology-pick-info').textContent='已选定 '+reviewLocationLabel(loc)+'。可在该位置建立路口，或归入当前规则。';
  const card=$('topology-maps').querySelector('[data-review-id="'+CSS.escape(id)+'"]'),box=card?.querySelector('.review-location-detail');if(box&&!element?.closest('.review-location-detail'))box.scrollIntoView({block:'nearest'});
}
function saveWorkbenchPlacement(loc){
  const record={};for(const k of ['routeId','direction','stationIndex','stepIndex','beforeStation','afterStation','beforeRoad','afterRoad','from','to','fraction'])record[k]=loc[k];
  const match=workbenchPlacements.findIndex(p=>{const hit=C.locationMatch(p,record);return (p.passageRoad||'')===(loc.passageRoad||'')&&hit&&Math.abs(hit.fraction-record.fraction)<.04});
  if(loc.passageRoad)record.passageRoad=loc.passageRoad;
  if(match>=0)workbenchPlacements[match]=record;else workbenchPlacements.push(record);
  if(loc.sourceKey&&!loc.passageRoad)workbenchSourceRefs.add(loc.sourceKey);
}
function workbenchPlaceSelected(bind=false){
  const selected=workbenchLocationSelection;if(!selected)return;
  const {id,loc}=selected,t=workbenchTopology(),existing=reviewPlacementRule(loc,t);
  if(!bind){
    if(existing){openJunction(existing.id,false)}
    else{
      openJunction(null,false);
      const known=!loc.gap&&loc.from&&loc.to&&loc.delta!==null,straight=known&&loc.delta===0;
      const shape=straight?'straight':known&&Math.abs(loc.delta)===1?'bend':'straight';
      const firstRoad=loc.from||loc.beforeRoad,secondRoad=loc.to||loc.afterRoad;
      const a={slot:'front',angle:0,road:firstRoad,station:!loc.beforeRoad||!firstRoad||loc.beforeRoad===firstRoad?loc.beforeStation:''},b={slot:'back',angle:shape==='bend'?(180+loc.delta*90+360)%360:180,road:secondRoad,station:!loc.afterRoad||!secondRoad||loc.afterRoad===secondRoad?loc.afterStation:''};
      $('topology-shape').value=shape;$('topology-name').value=firstRoad&&secondRoad&&firstRoad!==secondRoad?firstRoad+' × '+secondRoad:loc.beforeStation+'—'+loc.afterStation+' 间路口';
      $('topology-form-title').textContent='在所选位置建立路口';renderTopologyArms([a,b],true);
    }
  }else{
    if($('topology-form').hidden)return;
    const roads=new Set(readTopologyArms().map(a=>a.road).filter(Boolean));
    if([loc.from,loc.to].some(r=>r&&!roads.has(r))){$('topology-pick-info').textContent='当前路口还缺少该位置经过的道路。请先补充对应方向，再归入。';return}
  }
  saveWorkbenchPlacement(loc);renderLocationSelection();scheduleRuleImpact();
  $('topology-position-info').textContent='已选位置：'+reviewLocationLabel(loc)+(loc.delta===null?'；原走向未录入，请手动确认路口方向。':'');
  $('topology-form').scrollIntoView({block:'nearest'});
}
function syncWorkbenchSlots(){
  const sel=$('topology-pick-slot'),prev=sel.value;
  const slots=$('topology-form').hidden?Object.keys(C.JUNCTION_SLOTS):[...$('topology-arms').querySelectorAll('[data-arm]')].map(e=>e.dataset.arm);
  sel.innerHTML=slots.map(k=>option(k,C.JUNCTION_SLOTS[k])).join('');sel.value=slots.includes(prev)?prev:slots[0];
  for(const arm of $('topology-arms').querySelectorAll('[data-arm]'))arm.classList.toggle('workbench-picked-arm',arm.dataset.arm===sel.value);
}
function workbenchPickStation(name,road){
  if(!name)return;
  if($('topology-form').hidden)openJunction(null,false);
  const selected=$('topology-pick-slot').value,arm=$('topology-arms').querySelector('[data-arm="'+selected+'"]');
  if(!arm)return;
  if(road)arm.querySelector('[data-arm-road]').value=road;arm.querySelector('[data-arm-station]').value=name;
  arm.querySelector('datalist').innerHTML=datalistOptions(topologyStations(road));
  if(!trim($('topology-name').value)){
    const roads=[...new Set(readTopologyArms().map(a=>a.road).filter(Boolean))];if(roads.length>1)$('topology-name').value=roads.join(' × ');
  }
  $('topology-pick-info').textContent='已填写 '+C.JUNCTION_SLOTS[selected]+'：'+name+(road?'（'+road+'）':'（站点道路尚未录入，请手动确认道路）');
  const next=[...$('topology-arms').querySelectorAll('[data-arm]')].find(e=>e!==arm&&!trim(e.querySelector('[data-arm-road]').value));
  if(next)$('topology-pick-slot').value=next.dataset.arm;
  syncWorkbenchSlots();topologyPreview();
}
function workbenchOpenPicked(marker){
  const confirmed=marker.dataset.junctionId,auto=marker.dataset.autoJunctionId,t=workbenchTopology();
  workbenchPicked=confirmed?{manual:t.junctions.find(j=>j.id===confirmed)}:{auto:t.automatic.find(j=>j.id===auto)};
  const j=workbenchPicked.manual||workbenchPicked.auto;if(!j)return;
  $('topology-junction-pick').hidden=false;$('topology-picked-junction').textContent=j.name+(workbenchPicked.auto?' · '+j.refs.length+' 条来源步骤':' · 已确认路口');
  $('topology-picked-bind').hidden=$('topology-form').hidden||!workbenchPicked.auto;
  $('topology-pick-info').textContent='已选择 '+j.name+'；可编辑该路口，或把它的行驶步骤归入当前规则。';
}
function workbenchUsePicked(){
  const m=workbenchPicked?.manual,j=workbenchPicked?.auto;if(m||j?.manualId){openJunction(m?.id||j.manualId,false);return}
  if(!j)return;
  const suggested=autoSuggested(j);openJunction(null,false);
  $('topology-form-title').textContent='确认自动路口';$('topology-name').value=j.name;$('topology-shape').value=suggested.shape;
  workbenchSourceRefs=new Set(j.refs.map(r=>r.sourceKey));renderTopologyArms(suggested.arms,true);
  $('topology-pick-info').textContent='已填入 '+j.name+' 的观察方向及来源；剩余方向可以从其他线路图点选。';
}
function workbenchBindPicked(){
  const j=workbenchPicked?.auto;if(!j||$('topology-form').hidden)return;
  const roads=new Set(readTopologyArms().map(a=>a.road).filter(Boolean));
  if(!j.roads.every(r=>roads.has(r))){$('topology-pick-info').textContent='请先在当前规则中添加该路口经过的道路：'+j.roads.filter(r=>!roads.has(r)).join('、');return}
  for(const ref of j.refs)workbenchSourceRefs.add(ref.sourceKey);
  $('topology-pick-info').textContent='已归入 '+j.refs.length+' 条行驶来源；保存后将在同一时期统一使用此路口规则。';scheduleRuleImpact();
}
function scheduleRuleImpact(){
  clearTimeout(workbenchImpactTimer);
  if($('topology-form').hidden)return;
  $('topology-rule-sources').textContent=(workbenchPlacements.length?'已定位 '+workbenchPlacements.length+' 个线路位置。':'')+(workbenchSourceRefs.size?'额外绑定的行驶步骤：'+workbenchSourceRefs.size+' 条。':'')+' 按共同站点及道路自动匹配所有同一时期线路。';
  workbenchImpactTimer=setTimeout(()=>{
    if($('topology-form').hidden)return;const arms=readTopologyArms();
    if(!arms.length||arms.some(a=>!a.road||!Number.isFinite(a.angle))){$('topology-rule-impact').textContent='填齐各方向道路后，可预览规则将影响哪些线路。';return}
    const rule={id:junctionEditing||'preview',period:topologyPeriod(),shape:$('topology-shape').value,arms,sourceRefs:[...workbenchSourceRefs],locations:workbenchPlacements};
    const matches=[],pending=[],conflicts=[],ambiguous=[];
    const routes=view!=='network'&&workbenchSelected().has(DRAFT_REVIEW)?[...project.routes.filter(r=>r.id!==draft.id),draft]:project.routes;
    const events=C.junctionOccurrences(routes.filter(r=>C.periodKey(r)===rule.period));
    const applicable=[...C.projectTopology(project).junctions.filter(j=>j.id!==rule.id),rule];
    for(const e of events){
      const result=C.matchJunctionEvent(applicable,e),match=result.match;
      if(result.ambiguous.includes(rule.id))ambiguous.push(e);
      if(match?.id!==rule.id)continue;matches.push(e);if(e.delta===null)pending.push(e);if(match.turnConflict)conflicts.push(e);
    }
    const numbers=[...new Set(matches.map(e=>e.number||'草稿'))];
    $('topology-rule-impact').textContent='预计自动匹配 '+numbers.length+' 条线路、'+matches.length+' 次道路变化'+(numbers.length?'：'+numbers.join('、')+' 路':'')+(pending.length?' · '+pending.length+' 次转向待填写':'')+(conflicts.length?' · '+conflicts.length+' 次转向与规则矛盾':'')+(ambiguous.length?' · '+ambiguous.length+' 次存在竞争路口，暂不合并':'')+'。同一道路直行经过的路口按两侧已录站位匹配。';
  },90);
}
function renderWorkbench(){renderWorkbenchPicker();renderWorkbenchMaps();syncWorkbenchSlots();}
function bindWorkbench(){
  $('topology-route-search').oninput=$('topology-route-selected').onchange=renderWorkbenchPicker;
  $('topology-route-list').onchange=e=>{const id=e.target.dataset.workbenchRoute;if(!id)return;const ids=workbenchSelected();if(e.target.checked)ids.add(id);else ids.delete(id);renderWorkbench();scheduleRuleImpact();};
  $('topology-route-clear').onclick=()=>{workbenchSelected().clear();renderWorkbench();};
  $('topology-use-network').onclick=()=>{const ids=workbenchSelected(),allowed=new Set(workbenchCandidates().map(c=>c.id));for(const id of networkApplied)if(allowed.has(id))ids.add(id);renderWorkbench();};
  $('topology-workbench-add').onclick=()=>openJunction(null,false);
  $('topology-workbench-edit').onclick=()=>{if($('topology-form').hidden)openJunction(null,false);$('topology-form').scrollIntoView({block:'nearest'})};
  $('topology-pick-slot').onchange=syncWorkbenchSlots;
  $('topology-picked-use').onclick=workbenchUsePicked;$('topology-picked-bind').onclick=workbenchBindPicked;
  $('topology-maps').onchange=e=>{if(!e.target.matches('[data-review-direction]'))return;const card=e.target.closest('[data-review-id]');workbenchCamera(card.dataset.reviewId).direction=e.target.value;renderWorkbenchMaps();};
  $('topology-maps').onclick=e=>{
    const card=e.target.closest('[data-review-id]');if(!card)return;
    const id=card.dataset.reviewId,action=e.target.closest('[data-review-action]')?.dataset.reviewAction,c=workbenchCamera(id),viewport=card.querySelector('.workbench-map-viewport');
    if(action){
      if(action==='remove'){workbenchSelected().delete(id);if(workbenchFocusId===id)workbenchFocusId=null;if(workbenchLocationSelection?.id===id)workbenchLocationSelection=null;renderWorkbench();return}
      if(action==='place-new'||action==='place-bind'){workbenchPlaceSelected(action==='place-bind');return}
      if(action==='place-locate'){
        c.fit='readable';c.scale=1;sizeWorkbenchMap(card);
        const marker=[...card.querySelectorAll('.review-map-location')].find(el=>el.dataset.reviewLocation===workbenchLocationSelection?.loc.key);
        if(marker){const a=marker.getBoundingClientRect(),b=viewport.getBoundingClientRect();viewport.scrollLeft+=a.left+a.width/2-(b.left+b.width/2);viewport.scrollTop+=a.top+a.height/2-(b.top+b.height/2);viewport.scrollIntoView({block:'center'});c.left=viewport.scrollLeft;c.top=viewport.scrollTop}
        return;
      }
      if(action==='expand'){workbenchFocusId=workbenchFocusId===id?null:id;renderWorkbenchMaps();$('topology-maps').querySelector('[data-review-id="'+CSS.escape(id)+'"]')?.scrollIntoView({block:'nearest'});return}
      rememberWorkbenchCameras();
      if(action==='rotate'){c.rotation=(c.rotation+1)%4;c.left=c.top=0;renderWorkbenchMaps({remember:false});return}
      if(action==='fit'||action==='width'||action==='readable'){c.fit=action==='fit'?'all':action==='width'?'width':'readable';c.scale=1;c.left=c.top=0}
      else c.scale=Math.max(.3,Math.min(18,c.scale*(action==='plus'?1.45:1/1.45)));
      sizeWorkbenchMap(card,true);c.left=viewport.scrollLeft;c.top=viewport.scrollTop;return;
    }
    const place=e.target.closest('[data-review-location]');if(place){workbenchSelectLocation(id,place.dataset.reviewLocation,place,e);return}
    const marker=e.target.closest('[data-junction-id],[data-auto-junction-id]');if(marker){workbenchOpenPicked(marker);return}
    const stop=e.target.closest('[data-station-name],[data-review-station]');if(stop)workbenchPickStation(stop.dataset.stationName||stop.dataset.reviewStation,stop.dataset.stationRoad||stop.dataset.reviewRoad);
  };
  $('topology-maps').onkeydown=e=>{const loc=e.target.closest('.review-map-location');if(loc&&(e.key==='Enter'||e.key===' ')){e.preventDefault();workbenchSelectLocation(loc.closest('[data-review-id]').dataset.reviewId,loc.dataset.reviewLocation,loc)}};
  $('topology-back-to-position').onclick=()=>{if(view==='network'&&networkRepairActive){$('diagram-canvas').scrollIntoView({block:'center'});return}const loc=workbenchLocationSelection;if(loc)$('topology-maps').querySelector('[data-review-id="'+CSS.escape(loc.id)+'"] .review-location-detail')?.scrollIntoView({block:'center'})};
  window.addEventListener('resize',()=>{if(view==='topology')for(const card of $('topology-maps').querySelectorAll('[data-review-id]'))sizeWorkbenchMap(card)});
}

function autoStatus(j){
  if(j.manualId)return '已归入确认路口'+(j.conflict?' · 转向待校对':'');
  if(j.conflict)return '走向待校对';
  if(!j.known)return '转向待填写';
  return '自动归纳 · '+(j.shape==='unknown'?'形状待定':C.JUNCTION_SHAPES[j.shape].label+'（观测）');
}
function autoCatalogKey(j){return [j.name,...j.roads,...j.arms.flatMap(a=>a.stations),...j.refs.flatMap(r=>[r.number,r.before?.name||'',r.after?.name||''])].join(' ').toLowerCase()}
function renderAutoCatalog(){
  const t=resolvedTopology(),all=t.automatic.filter(j=>j.period===topologyPeriod()),query=trim($('topology-auto-search').value).toLowerCase(),filter=$('topology-auto-filter').value;
  const list=all.filter(j=>(!query||autoCatalogKey(j).includes(query))&&(filter==='all'||filter==='pending'&&(j.pending||j.conflict||!j.manualId)||filter==='confirmed'&&j.manualId));
  const occurrences=all.reduce((n,j)=>n+j.refs.length,0),known=all.reduce((n,j)=>n+j.known,0);
  $('topology-auto-summary').textContent=all.length+' 组路口记录 · '+occurrences+' 次道路变化 · '+known+' 次明确行驶 · '+(occurrences-known)+' 次转向待校对';
  $('topology-auto-list').innerHTML=list.slice(0,autoLimit).map(j=>{
    const status=networkModel?.autoJunctionStatus?.find(x=>x.id===j.id),stations=[...new Set(j.arms.flatMap(a=>a.stations))];
    const numbers=[...new Set(j.refs.map(x=>x.number||'未编号'))];
    return '<button type="button" class="topology-record" data-auto-junction-id="'+esc(j.id)+'"><span><strong>'+esc(j.name)+'</strong><small>'+esc(autoStatus(j))+' · '+j.refs.length+' 次 · '+esc(numbers.join('、'))+' 路'+(status?.locations>1?' · '+status.locations+' 处图示位置待叠合':'')+'</small><small>'+esc(stations.join(' / ')||'中间道路连接，未录邻近站点')+'</small></span></button>';
  }).join('')||'<p class="field-note">没有符合筛选条件的路口。</p>';
  $('topology-auto-more').hidden=list.length<=autoLimit;
  $('topology-auto-results').textContent=list.length?'已列出 '+Math.min(list.length,autoLimit)+' / '+list.length+' 组':'';
}
function renderRoadRelations(){
  const t=resolvedTopology(),roads=t.roads.filter(r=>r.period===topologyPeriod()).sort((a,b)=>a.road.localeCompare(b.road,'zh')),sel=$('topology-rel-road'),previous=sel.value;
  sel.innerHTML=option('','选择道路')+roads.map(r=>option(r.road,r.road+'（'+r.junctions.length+' 路口 / '+r.stations.length+' 站）')).join('');
  sel.value=roads.some(r=>r.road===previous)?previous:'';
  const road=roads.find(r=>r.road===sel.value);
  if(!road){$('topology-road-relations').innerHTML='<p class="field-note">选择道路即可查看已录站点、站名异名及自动路口。</p>';return}
  const defs=new Map(t.automatic.map(j=>[j.id,j]));
  $('topology-road-relations').innerHTML='<h4>关联路口（'+road.junctions.length+'）</h4>'+road.junctions.map(id=>{const j=defs.get(id);return j?'<button type="button" class="topology-record" data-auto-junction-id="'+esc(id)+'"><span><strong>'+esc(j.name)+'</strong><small>'+esc(j.arms.filter(a=>a.road===road.road).flatMap(a=>a.stations).join('、')||'无已录邻近站')+'</small></span></button>':''}).join('')+'<h4>道路上的站点（'+road.stations.length+'）</h4><ul class="topology-station-list">'+road.stations.map(s=>'<li><strong>'+esc(s.name)+'</strong>'+(s.names.length>1?'<small>同站异名：'+esc(s.names.join(' / '))+'</small>':'')+'<small>'+esc([...new Set(s.refs.map(r=>r.number))].join('、'))+' 路 · '+s.refs.length+' 条停靠记录</small></li>').join('')+'</ul><h4>相邻关系（'+road.links.length+'）</h4><ul class="topology-station-list">'+road.links.map(l=>'<li><strong>'+esc(l.a.name)+' ↔ '+esc(l.b.name)+'</strong><small>'+esc([...new Set(l.refs.map(r=>r.number))].join('、'))+' 路 · '+l.known+' 次明确'+(l.pending?' / '+l.pending+' 次待校对':'')+'</small></li>').join('')+'</ul>';
}
function showAutoDetails(j){
  autoEditing=j.id;const detail=$('topology-auto-detail');detail.hidden=false;
  $('topology-auto-title').textContent=j.name;
  $('topology-auto-evidence').innerHTML='<p class="field-note">'+esc(autoStatus(j))+'；'+j.known+' 次有明确动作，'+j.pending+' 次转向待填写。自动观测只代表已录行驶经过的方向，缺少的路口支路不能凭空补出。</p>'+
    '<div class="topology-observed-arms">'+j.arms.map(a=>'<div><strong>'+esc(a.angle===null?'方向待定':(C.JUNCTION_SLOTS[a.slot]||'方向')+' '+a.angle+'°')+' · '+esc(a.road)+'</strong><small>'+esc(a.stations.length?'近站：'+a.stations.join('、'):'未录近站')+(a.neighbors.length?' · 相邻道路：'+esc(a.neighbors.join('、')):'')+'</small></div>').join('')+'</div>'+
    '<details open><summary>原始行驶步骤（'+j.refs.length+'）</summary><ul class="topology-station-list">'+j.refs.map(r=>'<li><strong>'+esc(topologyRouteLabel(r.routeId))+' · '+(r.direction==='outbound'?'去程':'回程')+' · 第 '+r.stationIndex+' 站第 '+r.stepIndex+' 步</strong><small>'+esc(r.from)+' → '+esc(r.to)+' · '+esc(r.movement||'转向待填写')+'</small><small>'+esc(r.before?.name||'无前站')+' → '+esc(r.after?.name||'无后站')+'</small></li>').join('')+'</ul></details>';
  const choices=C.projectTopology(project).junctions.filter(m=>m.period===j.period&&j.roads.every(r=>m.arms.some(a=>a.road===r)));
  $('topology-merge-target').innerHTML=option('','选择已确认路口')+choices.map(m=>option(m.id,m.name)).join('');
  $('topology-auto-merge').hidden=!choices.length||!!j.manualId;
  $('topology-auto-confirm').textContent=j.manualId?'编辑已确认路口':'确认或调整路口形状';
  detail.scrollIntoView({block:'nearest'});
}
function openAutoJunction(id){
  const j=resolvedTopology().automatic.find(x=>x.id===id);if(!j)return;
  $('topology-form').hidden=true;$('separation-form').hidden=true;showAutoDetails(j);
}
function autoSuggested(j){
  const observed=j.arms.filter(a=>a.angle!==null),distinct=[...new Set(observed.map(a=>a.angle))],shape=j.shape==='unknown'?'bend':j.shape;
  const preset=C.JUNCTION_SHAPES[shape],slots=preset.arms;
  // A T is rotated to its three observed directions; no missing road name
  // is filled with a guess. For two arms retain the recorded angle.
  let rotation=0;
  if(shape==='t'||shape==='cross'||shape==='straight'){
    rotation=[0,90,180,270].find(r=>distinct.every(a=>slots.some(([,ang])=>(a+r)%360===ang)))??0;
    const result=slots.map(([slot,angle])=>{const a=observed.find(x=>(x.angle+rotation)%360===angle);return {slot,angle,road:a?.road||'',station:a?.stations[0]||''}});
    return {shape,arms:result};
  }
  const armA=observed[0]||j.arms[0],armB=observed.find(a=>a!==armA)||j.arms.find(a=>a!==armA);
  const a=armA?.angle??0,b=armB?.angle??90;
  let delta=((b-a)%360+360)%360;if(delta===0)delta=90;
  return {shape:'bend',arms:[{slot:'front',angle:0,road:armA?.road||'',station:armA?.stations[0]||''},{slot:'back',angle:delta,road:armB?.road||'',station:armB?.stations[0]||''}]};
}
function editAutomatic(){
  const j=resolvedTopology().automatic.find(x=>x.id===autoEditing);if(!j)return;
  if(j.manualId){openJunction(j.manualId);return}
  const suggested=autoSuggested(j);
  openJunction();autoEditing=j.id;workbenchSourceRefs=new Set(j.refs.map(r=>r.sourceKey));
  $('topology-form-title').textContent='确认自动路口';$('topology-name').value=j.name;$('topology-shape').value=suggested.shape;
  renderTopologyArms(suggested.arms,true);
}
function mergeAutomatic(){
  try{
    const j=resolvedTopology().automatic.find(x=>x.id===autoEditing),id=$('topology-merge-target').value,t=clone(C.projectTopology(project)),target=t.junctions.find(x=>x.id===id);
    if(!j||!target)throw Error('请选择要合并到的路口');
    const refs=new Set(j.refs.map(x=>x.sourceKey));
    for(const m of t.junctions)if(m.id!==id&&m.sourceRefs)m.sourceRefs=m.sourceRefs.filter(x=>!refs.has(x));
    target.sourceRefs=[...new Set([...(target.sourceRefs||[]),...refs])];saveTopology(t);
  }catch(e){topologyMessage(e.message,true)}
}

const topologyPeriod=()=>$('topology-period').value;
const topologyRoutes=()=>project.routes.filter(r=>C.periodKey(r)===topologyPeriod());
const topologySourceRoutes=()=>[...topologyRoutes(),...(C.periodKey(draft)===topologyPeriod()?[draft]:[])];
function topologyRoads(){
  return [...new Set(topologySourceRoutes().flatMap(r=>['outbound','inbound'].flatMap(k=>r[k].stops.flatMap(s=>C.stopSteps(s).map(x=>trim(x.road))))).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh'));
}
function topologyStations(road){
  return [...new Set(topologySourceRoutes().flatMap(r=>['outbound','inbound'].flatMap(k=>r[k].stops.filter(s=>!road||trim(s.road)===road).map(s=>trim(s.station)))).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh'));
}
const datalistOptions=values=>values.map(v=>'<option value="'+esc(v)+'"></option>').join('');
function topologyMessage(message,bad=false){if(bad&&view==='network'&&networkRepairActive)$('network-repair-hint').textContent=message;for(const el of [$('topology-status'),$('network-repair-status')]){el.textContent=message;el.style.color=bad?'#a33131':''}}
function topologyRouteLabel(id){const r=project.routes.find(r=>r.id===id);return r?C.companyLabel(r)+' · '+r.number:id||'不限线路'}
function renderTopologyPanel(){
  const period=$('topology-period'),previous=period.value,periods=[...new Set([...project.routes.map(C.periodKey),...(['outbound','inbound'].some(k=>draft[k]?.stops?.some(s=>trim(s.station)))?[C.periodKey(draft)]:[])])];
  const net=$('network-period')?.value||'',wanted=net.startsWith('period:')?net.slice(7):C.periodKey(draft);
  period.innerHTML=(periods.length?periods:['']).map(p=>option(p,p||'未标注时期')).join('');
  period.value=periods.includes(previous)?previous:periods.includes(wanted)?wanted:periods[0]??'';
  renderTopologyLists();renderWorkbench();
}
function renderTopologyLists(){
  const topo=C.projectTopology(project),period=topologyPeriod(),js=topo.junctions.filter(j=>j.period===period),ss=topo.separations.filter(s=>s.period===period);
  $('topology-list').innerHTML=js.length?js.map(j=>'<button type="button" class="topology-record" data-junction-id="'+esc(j.id)+'"><span><strong>'+esc(j.name)+'</strong><small>'+esc(C.JUNCTION_SHAPES[j.shape].label)+(networkModel?.junctionStatus?.some(x=>x.id===j.id)?' · '+(networkModel.junctionStatus.find(x=>x.id===j.id).locations>1?'待叠合':'已匹配'):'')+' · '+esc(j.arms.map(a=>a.road+(a.station?'（'+a.station+'）':'')).join('、'))+'</small></span></button>').join(''):'<p class="field-note">本时期暂无已确认路口。</p>';
  $('separation-list').innerHTML=ss.length?ss.map(s=>'<button type="button" class="topology-record" data-separation-id="'+esc(s.id)+'"><span><strong>'+esc(s.roadA)+' ≠ '+esc(s.roadB)+'</strong><small>'+esc(topologyRouteLabel(s.routeA))+' / '+esc(topologyRouteLabel(s.routeB))+(networkModel?.separationConflictIds?.includes(s.id)?' · 待拉开':'')+'</small></span></button>').join(''):'<p class="field-note">本时期暂无不相交规则。</p>';
  $('topology-road-options').innerHTML=datalistOptions(topologyRoads());
  renderAutoCatalog();renderRoadRelations();
}
function readTopologyArms(){
  return [...$('topology-arms').querySelectorAll('[data-arm]')].map(el=>({slot:el.dataset.arm,angle:el.querySelector('[data-arm-angle]').value===''?NaN:Number(el.querySelector('[data-arm-angle]').value),road:trim(el.querySelector('[data-arm-road]').value),station:trim(el.querySelector('[data-arm-station]').value)}));
}
function topologyPreview(){
  const arms=readTopologyArms(),cx=180,cy=135;
  const svg=arms.map(a=>{
    const r=(Number.isFinite(a.angle)?a.angle:0)*Math.PI/180,dx=Math.sin(r),dy=-Math.cos(r),x=cx+dx*73,y=cy+dy*73,tx=cx+dx*103,ty=cy+dy*101;
    const align=dx>.32?'start':dx<-.32?'end':'middle',name=a.station||a.road||C.JUNCTION_SLOTS[a.slot];
    return '<path d="M'+cx+' '+cy+' L'+x+' '+y+'" stroke="#176d73" stroke-width="8" stroke-linecap="round"/><circle cx="'+x+'" cy="'+y+'" r="8" fill="white" stroke="#176d73" stroke-width="3"/><text x="'+tx+'" y="'+ty+'" text-anchor="'+align+'" dominant-baseline="middle" fill="#28484c" font-size="10">'+esc(shortText(name,10))+'</text>';
  }).join('');
  $('topology-preview').innerHTML='<svg viewBox="0 0 360 270" role="img" aria-label="当前路口形状">'+svg+'<circle cx="180" cy="135" r="4" fill="#155f63"/></svg>';
  scheduleRuleImpact();
}
function renderTopologyArms(previous=[],keepAngles=false){
  const shape=$('topology-shape').value,preset=C.JUNCTION_SHAPES[shape],editable=['y','skew','bend'].includes(shape);
  $('topology-arms').innerHTML=preset.arms.map(([slot,angle])=>{
    const old=previous.find(a=>a.slot===slot),id='topology-stations-'+slot,road=old?.road||'',station=old?.station||'';
    return '<div class="topology-arm" data-arm="'+slot+'"><h4>'+esc(C.JUNCTION_SLOTS[slot])+'</h4><label>道路<input data-arm-road list="topology-road-options" maxlength="300" value="'+esc(road)+'"></label><label>路口邻近站点<input data-arm-station list="'+id+'" maxlength="300" value="'+esc(station)+'" placeholder="没有站点可留空"><datalist id="'+id+'">'+datalistOptions(topologyStations(road))+'</datalist></label><label>方向角（度）<input type="number" data-arm-angle min="0" max="359" step="1" value="'+(keepAngles&&old?old.angle:angle)+'" '+(editable?'':'readonly')+'></label></div>';
  }).join('');syncWorkbenchSlots();topologyPreview();if(networkRepairActive)repairSyncArmPicker();
}
function openJunction(id=null,scroll=true){
  const j=C.projectTopology(project).junctions.find(x=>x.id===id);junctionEditing=j?.id||null;autoEditing=null;workbenchSourceRefs=new Set(j?.sourceRefs||[]);workbenchPlacements=clone(j?.locations||[]);$('topology-position-info').textContent=workbenchPlacements.length?'已注册 '+workbenchPlacements.length+' 个实际选点位置。':'可直接从任一对照线路图或完整站序选择建路口的位置。';
  $('topology-form').hidden=false;$('separation-form').hidden=true;$('topology-form-title').textContent=j?'编辑路口':'新增路口';
  $('topology-name').value=j?.name||'';$('topology-shape').innerHTML=Object.entries(C.JUNCTION_SHAPES).map(([id,x])=>option(id,x.label)).join('');
  $('topology-shape').value=j?.shape||'cross';$('topology-delete').hidden=!j;
  renderTopologyArms(j?.arms||[],true);topologyMessage('');
  syncWorkbenchSlots();scheduleRuleImpact();renderLocationSelection();if(scroll)$('topology-form').scrollIntoView({block:'nearest'});
}
function openSeparation(id=null){
  const s=C.projectTopology(project).separations.find(x=>x.id===id);separationEditing=s?.id||null;
  $('separation-form').hidden=false;$('topology-form').hidden=true;
  for(const [suffix,rid,road] of [['a',s?.routeA,s?.roadA],['b',s?.routeB,s?.roadB]]){
    const sel=$('separation-route-'+suffix);sel.innerHTML=option('','不限线路')+topologyRoutes().map(r=>option(r.id,topologyRouteLabel(r.id))).join('');
    sel.value=rid||'';$('separation-road-'+suffix).value=road||'';
  }
  $('separation-delete').hidden=!s;topologyMessage('');if(!networkRepairActive)$('separation-form').scrollIntoView({block:'nearest'});
}
function saveTopology(next){
  const valid=C.validateTopology(next),repair=view==='network'&&networkRepairActive;
  if(repair&&!networkEditUndoing)networkEditHistory.push(clone(C.projectTopology(project)));
  if(repair)networkRepairAfterSave={metrics:repairMetrics(networkModel),loc:[...networkRepairChosen.values()][0]||networkRepairTap,road:networkRepairContext?.road||'所选路口'};
  project.topology=valid;topologyCache=null;stopNetworkJob();networkModel=null;networkModelKey=null;networkFailedKey=null;networkError='';
  const persisted=persist('data');if(!repair)renderTopologyLists();$('topology-form').hidden=true;$('separation-form').hidden=true;$('topology-auto-detail').hidden=true;autoEditing=null;
  workbenchSourceRefs.clear();workbenchPlacements=[];$('topology-junction-pick').hidden=true;if(repair){renderDiagram({keepZoom:true});repairRenderSelected()}else renderWorkbench();topologyMessage(persisted?'已保存，同一时期符合规则的线路已自动更新。':'本机保存失败；规则仅在本页生效，请导出 JSON 备份。',!persisted);if(persisted)showToast('道路校对已保存');
}
function putJunction(){
  try{
    const t=clone(C.projectTopology(project)),record={id:junctionEditing||uid(),period:topologyPeriod(),name:trim($('topology-name').value),shape:$('topology-shape').value,arms:readTopologyArms()};
    const existing=t.junctions.find(x=>x.id===record.id),auto=resolvedTopology().automatic.find(x=>x.id===autoEditing);
    const refs=[...(existing?.sourceRefs||[]),...(auto?.refs.map(x=>x.sourceKey)||[]),...workbenchSourceRefs];if(refs.length)record.sourceRefs=[...new Set(refs)];if(workbenchPlacements.length)record.locations=clone(workbenchPlacements);
    if(record.sourceRefs?.length){
      const sources=new Set(record.sourceRefs),events=workbenchTopology().automatic.flatMap(j=>j.refs),roads=new Set(record.arms.map(a=>a.road));
      if(events.some(e=>sources.has(e.sourceKey)&&(!roads.has(e.from)||!roads.has(e.to))))throw Error('绑定的行驶步骤包含未录入当前规则的道路，请补齐方向道路。');
      for(const j of t.junctions)if(j.id!==record.id&&j.sourceRefs)j.sourceRefs=j.sourceRefs.filter(x=>!sources.has(x));
    }
    for(const j of t.junctions)if(j.id!==record.id&&j.locations&&record.locations)j.locations=j.locations.filter(p=>!record.locations.some(n=>{const match=C.locationMatch(p,n);return (p.passageRoad||'')===(n.passageRoad||'')&&match&&Math.abs(match.fraction-n.fraction)<.04}));
    t.junctions=t.junctions.filter(j=>j.id!==record.id).concat(record);saveTopology(t);
  }catch(e){topologyMessage(e.message,true)}
}
function putSeparation(){
  try{
    const t=clone(C.projectTopology(project)),record={id:separationEditing||uid(),period:topologyPeriod(),routeA:$('separation-route-a').value,routeB:$('separation-route-b').value,roadA:trim($('separation-road-a').value),roadB:trim($('separation-road-b').value)};
    t.separations=t.separations.filter(s=>s.id!==record.id).concat(record);saveTopology(t);
  }catch(e){topologyMessage(e.message,true)}
}
function deleteTopology(kind,id){
  if(!id||!confirm('删除这条校对规则？不会删除任何线路或站点。'))return;
  const t=clone(C.projectTopology(project));t[kind]=t[kind].filter(x=>x.id!==id);saveTopology(t);
}
function bindTopology(){
  bindWorkbench();bindNetworkRepair();
  $('topology-auto-search').oninput=$('topology-auto-filter').onchange=()=>{autoLimit=50;renderAutoCatalog()};
  $('topology-auto-more').onclick=()=>{autoLimit+=50;renderAutoCatalog()};
  const onAutomatic=e=>{const b=e.target.closest('[data-auto-junction-id]');if(b)openAutoJunction(b.dataset.autoJunctionId)};
  $('topology-auto-list').onclick=$('topology-road-relations').onclick=onAutomatic;
  $('topology-rel-road').onchange=renderRoadRelations;
  $('topology-auto-close').onclick=()=>{$('topology-auto-detail').hidden=true;if(autoEditing)$('topology-form').hidden=true;autoEditing=null};
  $('topology-auto-confirm').onclick=editAutomatic;$('topology-merge-button').onclick=mergeAutomatic;
  $('topology-new').onclick=()=>{$('topology-auto-detail').hidden=true;openJunction()};$('separation-new').onclick=()=>openSeparation();
  $('topology-close').onclick=()=>{$('topology-form').hidden=true;workbenchSourceRefs.clear();workbenchPlacements=[];syncWorkbenchSlots();renderLocationSelection()};$('separation-close').onclick=()=>$('separation-form').hidden=true;
  $('topology-list').onclick=e=>{const b=e.target.closest('[data-junction-id]');if(b)openJunction(b.dataset.junctionId)};
  $('separation-list').onclick=e=>{const b=e.target.closest('[data-separation-id]');if(b)openSeparation(b.dataset.separationId)};
  $('topology-period').onchange=()=>{$('topology-form').hidden=true;$('separation-form').hidden=true;$('topology-auto-detail').hidden=true;autoEditing=null;autoLimit=50;workbenchSourceRefs.clear();workbenchPlacements=[];workbenchFocusId=null;workbenchLocationSelection=null;$('topology-junction-pick').hidden=true;renderTopologyLists();renderWorkbench();topologyMessage('')};
  $('topology-shape').onchange=()=>{
    const previous=readTopologyArms().filter(a=>a.road||a.station),slots=C.JUNCTION_SHAPES[$('topology-shape').value].arms,assigned=new Set(),mapped=[];
    for(const a of previous){const available=slots.filter(([slot])=>!assigned.has(slot));if(!available.length)break;
      const [slot,angle]=available.sort((x,y)=>Math.abs(((x[1]-a.angle+540)%360)-180)-Math.abs(((y[1]-a.angle+540)%360)-180))[0];assigned.add(slot);mapped.push({...a,slot,angle});
    }renderTopologyArms(mapped);
  };
  $('topology-arms').oninput=e=>{
    if(e.target.matches('[data-arm-road]')){const el=e.target.closest('[data-arm]');el.querySelector('datalist').innerHTML=datalistOptions(topologyStations(trim(e.target.value)))}
    topologyPreview();
  };
  $('topology-save').onclick=putJunction;$('separation-save').onclick=putSeparation;
  $('topology-delete').onclick=()=>deleteTopology('junctions',junctionEditing);$('separation-delete').onclick=()=>deleteTopology('separations',separationEditing);
  $('topology-back-network').onclick=()=>setView('network');$('network-topology-open').onclick=()=>setView('topology');$('tab-topology').onclick=()=>setView('topology');
}
function renderAnalysis(){
  refreshPeriodSelect('analysis-period');refreshCompanySelect('analysis-company');
  const selected=C.selectVersions(C.filterCompanies(project.routes,companySelection('analysis-company')),periodSelection('analysis-period'));
  analysis=C.analyze({...project,routes:selected});
  const s=analysis.summary;
  $('analysis-stats').innerHTML=[['确认方向',s.confirmed],['相对方向未锚定',s.relative],['方向冲突',s.conflict],['记录道路',s.roads]].map(([name,n])=>'<div class="stat"><b>'+n+'</b><span>'+name+'</span></div>').join('');
  $('empty-analysis').hidden=!!selected.length;$('analysis-content').hidden=!selected.length;
  if(!selected.length)return;
  const direction=r=>r.state==='conflict'?'方向冲突 · 暂不判定':r.state==='relative'?'相对组 '+r.relativeGroup+' · 横纵待定':r.axis==='h'?'横向（东西向）':'纵向（南北向）';
  $('analysis-roads').innerHTML=analysis.roads.map(r=>'<tr><td>'+esc(r.name)+'</td><td class="'+(r.state==='confirmed'?'axis':'')+'">'+esc(direction(r))+'</td><td>'+esc(r.references.join('、'))+'</td></tr>').join('')||'<tr><td colspan="3">暂无道路资料</td></tr>';
  $('analysis-relations').innerHTML=analysis.relations.map(r=>{const kinds=[r.straight?'直行 × '+r.straight:'',r.turn?'左/右转 × '+r.turn:'',r.uTurn?'掉头 × '+r.uTurn:''].filter(Boolean);return '<tr><td>'+esc(r.roads.join(' ↔ '))+'</td><td>'+esc(kinds.join('；'))+'</td><td>'+(r.turn+r.straight+r.uTurn)+'</td></tr>'}).join('')||'<tr><td colspan="3">暂未获得明确的相邻道路关系。</td></tr>';
  $('analysis-issues').innerHTML=[
    ...analysis.conflicts.map(c=>'<div class="issue"><strong>方向矛盾 · 关联组 '+c.component+'</strong><p>'+esc(c.message)+'</p></div>'),
    ...analysis.pending.map(p=>'<div class="issue"><strong>'+esc(p.label+' · '+p.station)+'</strong><p class="record">'+esc(p.description||'（未填写）')+'</p><p>'+esc(p.reason)+'</p></div>')
  ].join('')||'<p class="field-note">当前没有已识别的方向冲突或待人工解释的行驶描述。</p>';
}
const D=RouteDiagram;
// Route diagram alternatives are separate UI preferences, not route data.
const VARIANT_PREF_KEY='shantou-diagram-variant-v1';
const variantPreferences=new Map();
try{for(const [id,v] of Object.entries(JSON.parse(localStorage.getItem(VARIANT_PREF_KEY)||'{}')))if(typeof v==='string')variantPreferences.set(id,v)}catch(_){}
let networkAppliedVariants=new Map(),lineDisplayRoute=null;
const variantKey=r=>r.id||'draft';
function selectedVariant(r){
  const value=variantPreferences.get(variantKey(r))||'original';
  return D.routeVariantOptions(r).some(o=>o.id===value)?value:'original';
}
function changeVariant(r,value){
  if(!D.routeVariantOptions(r).some(o=>o.id===value))return;
  if(value==='original')variantPreferences.delete(variantKey(r));else variantPreferences.set(variantKey(r),value);
  try{localStorage.setItem(VARIANT_PREF_KEY,JSON.stringify(Object.fromEntries(variantPreferences)))}catch(_){}
}
function currentDiagramBase(){
  const value=$('diagram-route').value;
  return value==='draft'?draft:project.routes.find(x=>'saved:'+x.id===value)||draft;
}
function variantOptionsMarkup(r){return D.routeVariantOptions(r).map(o=>option(o.id,o.label)).join('')}
function refreshLineVariant(r){
  const wrap=$('diagram-variant-wrap'),select=$('diagram-variant'),options=D.routeVariantOptions(r);
  wrap.hidden=options.length<2;
  select.innerHTML=variantOptionsMarkup(r);select.value=selectedVariant(r);
}
function refreshNetworkVariants(){
  const list=$('network-variants'),rs=networkScopeRoutes().filter(r=>networkChosen.has(r.id)&&D.routeVariantOptions(r).length>1);
  list.hidden=!rs.length;
  list.innerHTML=rs.length?'<h4>已选线路的走向</h4><div class="network-variant-list">'+rs.map(r=>'<label><span>'+esc(C.companyLabel(r)+' · '+r.number+' · '+C.periodLabel(r))+'</span><select data-variant-route="'+esc(r.id)+'" aria-label="'+esc(r.number+' 路走向')+'">'+D.routeVariantOptions(r).map(o=>'<option value="'+esc(o.id)+'"'+(o.id===selectedVariant(r)?' selected':'')+'>'+esc(o.label)+'</option>').join('')+'</select></label>').join('')+'</div>':'';
}

let diagramMode='line',diagramZoom=1,networkModel=null;
let networkChosen=new Set(),networkScope=null;
const networkSelections=new Map();
let networkApplied=[],networkModelKey=null,networkJob=null,networkFailedKey=null,networkError='';
let diagramPan={x:0,y:0},diagramAutoCamera=null;
const diagramRotation={line:0,network:0};
const routeText=r=>C.companyLabel(r)+' · '+(r.number||'未填写编号')+' · '+(r.start||'起始站')+' → '+(r.end||'终点站')+' · '+C.periodLabel(r);
const shortText=(v,n=16)=>Array.from(v).length>n?Array.from(v).slice(0,n-1).join('')+'…':v;
const option=(v,s)=>'<option value="'+esc(v)+'">'+esc(s)+'</option>';
const diagramKey=(label,style='',color='#176d73')=>'<span class="diagram-key"><i class="'+style+'" style="--key:'+color+'"></i>'+esc(label)+'</span>';
// Conflict-driven repair is opt-in on the actual network map. It does not
// require registering all intersections or clearing any recorded route data.
let networkRepairActive=false,networkRepairLayout=null,networkRepairContext=null,networkRepairTap=null,networkRepairChosen=new Map(),networkRepairAfterSave=null,networkEditTool="junction",networkEditHistory=[],networkEditUndoing=false,networkEditHits=[],networkEditFirst=null,networkEditMove=null;
let networkAimActive=false,networkAimTimer=null,networkAimPreferred='',networkAimPreview=null,networkAimViewport=null;
const repairKey=l=>JSON.stringify([l.routeId,l.direction,l.stationIndex,l.stepIndex,l.passageRoad||'',l.passageRoad?Math.round(l.fraction*1000000):0]);
function repairRoutes(){
  const ids=new Set(networkApplied);return project.routes.filter(r=>ids.has(r.id));
}
function repairPeriod(){return $('network-repair-period').value}
function repairPointOnEdge(p,a,b){
  const dx=b.x-a.x,dy=b.y-a.y,len=dx*dx+dy*dy,f=len?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/len)):0,q={x:a.x+f*dx,y:a.y+f*dy};
  return {f,q,distance:Math.hypot(q.x-p.x,q.y-p.y)};
}
function repairLayerSegment(loc){
  const options=[];
  for(const group of networkRepairLayout?.groups||[])for(const l of group.layers||[]){
    if(l.routeId!==loc.routeId||l.direction!==loc.direction)continue;
    const variant=networkAppliedVariants.get(l.routeId)||'original';
    for(const seg of l.chunk.segments)if(seg.stationIndex===loc.stationIndex&&seg.stepIndex===loc.stepIndex&&variant==='original')options.push(seg);
  }
  return options[0]||null;
}
function repairLocationPoint(loc){
  const seg=repairLayerSegment(loc);if(!seg)return null;const points=seg.points,roads=seg.edgeRoads;
  if(loc.passageRoad){
    const edges=roads.map((r,i)=>({i,d:r===loc.passageRoad?Math.hypot(points[i+1].x-points[i].x,points[i+1].y-points[i].y):0})).filter(x=>x.d>0);
    let distance=edges.reduce((n,x)=>n+x.d,0)*(loc.fraction??.5);
    for(const x of edges){if(distance>x.d){distance-=x.d;continue}const a=points[x.i],b=points[x.i+1],f=distance/x.d;return {x:a.x+(b.x-a.x)*f,y:a.y+(b.y-a.y)*f}}
  }
  const k=roads.findIndex((r,i)=>i>0&&r!==roads[i-1]);if(k>0)return points[k];
  return {x:(points[0].x+points.at(-1).x)/2,y:(points[0].y+points.at(-1).y)/2};
}
function repairCenter(p){
  if(!p||!hasDiagram())return;
  // World SVG coordinates do not start at the CSS stage origin: the
  // diagram block has padding. Convert through the actual SVG transform
  // before centering, otherwise every focused road/pin shifts vertically.
  const stage=$('diagram-stage'),svg=stage.querySelector('svg'),ctm=svg?.getScreenCTM(),r=stage.getBoundingClientRect(),size=stageSize(),v=canvasSize();
  if(!ctm||!r.width||!r.height||!size.width||!size.height)return;
  const q=new DOMPoint(p.x,p.y).matrixTransform(ctm),x=(q.x-r.left)*size.width/r.width,y=(q.y-r.top)*size.height/r.height;
  diagramAutoCamera=null;diagramZoom=Math.min(D.MAX_ZOOM,Math.max(diagramZoom,.8));
  if(networkAimActive)networkAimViewport=v;
  diagramPan={x:v.width/2-x*diagramZoom,y:v.height/2-y*diagramZoom};applyDiagramCamera();
  networkAimCenter(p); // Remove any sub-pixel rounding after the zoom change.
}
function repairHighlight(){
  const g=$('diagram-stage').querySelector('[data-repair-highlight]');if(!g)return;
  if(!networkRepairActive){g.innerHTML='';return}
  const pos=networkRepairTap?repairLocationPoint(networkRepairTap):networkRepairContext?.point;
  const points=[...(pos?[{point:pos,active:true}]:[]),...[...networkRepairChosen.values()].map(l=>({point:repairLocationPoint(l),active:false})).filter(x=>x.point)];
  g.innerHTML=points.map(({point:p,active})=>'<circle cx="'+p.x+'" cy="'+p.y+'" r="'+(active?16:10)+'" fill="none" stroke="'+(active?'#bf6928':'#1b8480')+'" stroke-width="3.5" vector-effect="non-scaling-stroke" stroke-dasharray="'+(active?'':'4 3')+'"/>').join('');
}
function repairMetrics(m){return m?{stations:m.alignmentConflicts||0,automatic:m.autoJunctionConflicts||0,manual:m.junctionConflicts||0,shapes:m.shapeConflicts||0,separation:m.separationConflicts||0}:null}
function repairSetPeriod(p){
  const sel=$('topology-period'),values=[...new Set(project.routes.map(C.periodKey))];
  sel.innerHTML=values.map(v=>option(v,v||'未标注时期')).join('');sel.value=p;
  $('topology-road-options').innerHTML=datalistOptions(topologyRoads());
}
function repairMountEditor(){
  const form=$('topology-form'),sep=$('separation-form'),host=$('network-repair-editor');
  if(form.parentElement!==host)host.append(form);
  const picker=$('network-edit-arm-slot');if(picker)picker.parentElement.hidden=false;
  if(sep.parentElement!==host){$('network-repair-separation-home').append(sep);host.append(sep)}
}
function repairUnmountEditor(){
  const form=$('topology-form'),sep=$('separation-form');
  if(form.parentElement===$('network-repair-editor')){document.querySelector('.topology-workbench-layout').append(form);form.hidden=true;const picker=$('network-edit-arm-slot');if(picker)picker.parentElement.hidden=true}
  if(sep.parentElement===$('network-repair-editor')){$('network-repair-separation-home').append(sep);sep.hidden=true}
}
function networkEditHasDraft(){return !$('topology-form').hidden||!$('separation-form').hidden}
function networkEditStatus(message,bad=false){const el=$('network-repair-status');el.textContent=message;el.style.color=bad?'#a33131':''}
function networkEditCollapse(on){
  if($('diagram-workspace').classList.contains('network-edit-collapsed')===on)return;
  const v=canvasSize(),p={x:(v.width/2-diagramPan.x)/diagramZoom,y:(v.height/2-diagramPan.y)/diagramZoom},aim=networkAimActive?networkAimFrame()?.point:null;
  $('diagram-workspace').classList.toggle('network-edit-collapsed',on);
  $('network-edit-dock-body').hidden=on;
  $('network-edit-dock-toggle').textContent=on?'展开':'收起';
  $('network-edit-dock-toggle').setAttribute('aria-expanded',String(!on));
  requestAnimationFrame(()=>{if(!networkRepairActive)return;if(aim&&networkAimActive){networkAimCenter(aim);return}if(diagramAutoCamera)updateAutomaticCamera();else{const v=canvasSize();diagramPan={x:v.width/2-p.x*diagramZoom,y:v.height/2-p.y*diagramZoom};applyDiagramCamera()}});
}
function networkEditSetTool(tool){
  networkEditTool=tool;networkEditMove=null;networkEditFirst=null;networkAimPreferred='';
  repairRenderSelected();
}
function networkEditClear(){
  $('topology-form').hidden=true;$('separation-form').hidden=true;
  workbenchPlacements=[];workbenchSourceRefs.clear();networkRepairChosen.clear();
  networkRepairTap=null;networkRepairContext=null;networkEditHits=[];networkEditFirst=null;networkEditMove=null;
  networkEditTool='junction';networkEditStatus('');networkAimPreferred='';
  repairRenderSelected();repairHighlight();
}
function repairToggle(on){
  if(on===networkRepairActive)return true;
  if(!on&&networkEditHasDraft()&&!confirm('尚未保存当前路口修改，确定退出并放弃本次修改？'))return false;
  const v=canvasSize(),p={x:(v.width/2-diagramPan.x)/diagramZoom,y:(v.height/2-diagramPan.y)/diagramZoom},automatic=!!diagramAutoCamera;
  if(!on)networkAimToggle(false);
  networkRepairActive=!!on;
  $('network-repair-toggle').setAttribute('aria-pressed',String(on));
  $('network-repair-toggle').hidden=on;$('network-edit-tools').hidden=!on;
  $('diagram-workspace').classList.toggle('network-map-editing',on);document.body.classList.toggle('network-edit-open',on);
  $('diagram-canvas').classList.toggle('network-repair-active',on);$('network-repair').hidden=!on;
  networkEditClear();
  if(on){
    networkEditHistory=[];repairMountEditor();networkEditCollapse(false);
    $('network-repair-result').textContent='';repairRender();
  }else{$('diagram-workspace').classList.remove('network-edit-collapsed');$('network-edit-dock-body').hidden=false;$('network-edit-dock-toggle').textContent='收起';$('network-edit-dock-toggle').setAttribute('aria-expanded','true');repairUnmountEditor();networkRepairAfterSave=null;networkEditHistory=[]}
  renderDiagram({rebuild:false,keepZoom:true});
  if(!automatic){const size=canvasSize();diagramPan={x:size.width/2-p.x*diagramZoom,y:size.height/2-p.y*diagramZoom};applyDiagramCamera()}
  return true;
}
function repairRender(){
  if(!networkRepairActive||view!=='network')return;
  const routes=repairRoutes(),periods=[...new Set(routes.map(C.periodKey))],sel=$('network-repair-period'),prev=sel.value;
  sel.innerHTML=periods.map(p=>option(p,p||'未标注时期')).join('');sel.value=periods.includes(prev)?prev:periods[0]||'';sel.hidden=periods.length<2;
  const ids=new Set(routes.filter(r=>C.periodKey(r)===repairPeriod()).map(r=>r.id)),roadSelect=$('network-repair-road'),roadPrev=roadSelect.value;
  const roads=[...new Set((networkRepairLayout?.groups||[]).flatMap(g=>g.edges.filter(e=>e.lanes.some(l=>ids.has(l.routeId))).map(e=>e.road)).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh'));
  roadSelect.innerHTML=option('','定位道路')+roads.map(r=>option(r,r)).join('');roadSelect.value=roads.includes(roadPrev)?roadPrev:'';
  repairSetPeriod(repairPeriod());repairRenderSelected();repairHighlight();
}
function repairSyncArmPicker(){
  const select=$('network-edit-arm-slot');if(!select)return;
  const slot=$('topology-pick-slot');select.innerHTML=slot.innerHTML;select.value=slot.value;
}
function repairRenderSelected(){
  if(!networkRepairActive)return;
  const form=!$('topology-form').hidden,sep=!$('separation-form').hidden,editing=form||sep,ctx=networkRepairContext;
  $('network-repair-context-title').textContent=sep?'设置道路不相交':form?(trim($('topology-name').value)||'编辑路口'):ctx?ctx.road:'选择要修改的位置';
  $('network-repair-context').hidden=!ctx&&!form;
  $('network-edit-positions').innerHTML=[...networkRepairChosen.entries()].map(([key,l],i)=>{
    const r=repairRoutes().find(r=>r.id===l.routeId),name=(r?.number||'')+'路 '+(l.passageRoad||((l.from||'')+'→'+(l.to||'')));
    return '<span class="network-edit-position"><button type="button" data-edit-pin-locate="'+esc(key)+'" title="'+esc(reviewLocationLabel(l))+'">'+(i+1)+' · '+esc(name)+'</button>'+(form&&l.passageRoad?'<button type="button" data-edit-pin-move="'+esc(key)+'" title="在地图上重新定位">移位</button>':'')+'</span>';
  }).join('');
  const hits=$('network-edit-hit-select');
  $('network-edit-hit-wrap').hidden=networkEditHits.length<2||!form;
  hits.innerHTML=option('','接入此处其他线路…')+networkEditHits.map((l,i)=>option(String(i),(repairRoutes().find(r=>r.id===l.routeId)?.number||'')+'路 · '+(l.direction==='outbound'?'去程':'回程')+' · '+l.beforeStation+' → '+l.afterStation)).join('');
  $('network-edit-delete').hidden=!(form&&junctionEditing||sep&&separationEditing);
  $('network-edit-save').disabled=!editing||!!networkRepairAfterSave;$('network-edit-cancel').disabled=!editing&&!networkEditFirst;
  $('network-edit-undo').disabled=!networkEditHistory.length||editing||!!networkRepairAfterSave;
  for(const b of document.querySelectorAll('[data-edit-tool]')){const tool=b.dataset.editTool;b.setAttribute('aria-pressed',String(tool===networkEditTool));b.disabled=!!networkRepairAfterSave||((tool==='link'||tool==='arm')&&!form)||(tool==='separate'&&editing)}
  const hints={junction:editing?'当前路口正在编辑；可接入其它线路或指定方向站点。':'点击地图上的道路或路口，直接在此创建或编辑。',link:'点击其它线路上的同一实际路口，将其接入当前规则。',arm:'选择一个方向，再点击地图上的站点或道路。',separate:networkEditFirst?'点击第二条实际不相交的道路。':'点击第一条道路，再点击另一条不相交道路。'};
  $('network-repair-hint').textContent=networkAimActive?'移动地图使准星对准目标；选择线路，确认选点后才登记。'+(networkEditMove?'（重新定位）':''):networkEditMove?'点击原线路的同一道路，将选点移到新位置。':hints[networkEditTool];
  repairSyncArmPicker();if(networkAimActive)networkAimSchedule();
}
function repairSelectPoint(point,hint={}){
  if(!networkRepairLayout)return null;
  const routes=repairRoutes(),rHint=routes.find(r=>r.id===hint.routeId);
  if(rHint&&C.periodKey(rHint)!==repairPeriod()){
    if(networkEditHasDraft()||networkEditFirst){networkEditStatus('当前规则只能接入同一时期的线路。',true);return null}
    $('network-repair-period').value=C.periodKey(rHint);repairSetPeriod(repairPeriod());
  }
  const ids=new Set(routes.filter(r=>C.periodKey(r)===repairPeriod()).map(r=>r.id)),hits=[],precision=!!hint.precision,scale=hint.scale||diagramZoom;
  const reach=precision?Math.min(180,24/scale):Math.min(180,Math.max(25,22/diagramZoom));
  for(const group of networkRepairLayout.groups)for(const edge of group.edges){
    const lanes=edge.lanes.filter(l=>ids.has(l.routeId)&&(!hint.routeId||l.routeId===hint.routeId));if(!lanes.length)continue;
    if(hint.road&&edge.road!==hint.road)continue;
    const at=repairPointOnEdge(point,edge.a,edge.b);if(at.distance<=reach)hits.push({...at,edge,lanes});
  }
  hits.sort((a,b)=>a.distance-b.distance);
  const best=hits[0];if(!best){if(!hint.quiet)networkEditStatus('请点击靠近所选线路道路的位置。',true);return null}
  const ctx={road:best.edge.road,point:best.q,manualId:hint.manualId||null,autoId:hint.autoId||null},locs=[],cache=new Map();
  const nearby=precision?hits:hits.filter(h=>h.distance<=best.distance+Math.max(6,Math.min(18,7/diagramZoom)));
  for(const hit of nearby)for(const lane of hit.lanes){
    const base=routes.find(r=>r.id===lane.routeId);if(!base||(networkAppliedVariants.get(base.id)||'original')!=='original')continue;
    if(!cache.has(base.id))cache.set(base.id,C.junctionPickLocations(base));
    for(const ref of lane.refs){
      const loc=cache.get(base.id).find(l=>l.direction===ref.direction&&l.stationIndex===ref.stationIndex&&l.stepIndex===ref.stepIndex),seg=loc&&repairLayerSegment(loc);if(!seg)continue;
      const road=hit.edge.road,pieces=seg.edgeRoads.map((r,i)=>({i,len:r===road?Math.hypot(seg.points[i+1].x-seg.points[i].x,seg.points[i+1].y-seg.points[i].y):0})).filter(x=>x.len>0);
      let done=0,nearest=null,total=pieces.reduce((n,x)=>n+x.len,0);
      for(const piece of pieces){const at=repairPointOnEdge(hit.q,seg.points[piece.i],seg.points[piece.i+1]);if(!nearest||at.distance<nearest.distance)nearest={...at,fraction:(done+at.f*piece.len)/total};done+=piece.len}
      if(!nearest||!total)continue;
      const turn=seg.edgeRoads.findIndex((r,i)=>i>0&&r!==seg.edgeRoads[i-1]);
      const actual=turn>0&&loc.sourceKey&&Math.hypot(point.x-seg.points[turn].x,point.y-seg.points[turn].y)<Math.max(10,Math.min(25,9/diagramZoom));
      const passage={...loc,passageRoad:road,fraction:Math.max(.000001,Math.min(.999999,nearest.fraction))};
      const choices=precision?[passage,...(turn>0&&loc.sourceKey&&Math.hypot(point.x-seg.points[turn].x,point.y-seg.points[turn].y)*scale<=24?[loc]:[])]:[actual?loc:passage];
      for(const candidate of choices)if(!locs.some(l=>repairKey(l)===repairKey(candidate)))locs.push(candidate);
    }
  }
  if(hint.autoId){const j=resolvedTopology().automatic.find(j=>j.id===hint.autoId);for(const e of j?.refs||[]){
    if(!ids.has(e.routeId))continue;const base=routes.find(r=>r.id===e.routeId);const l=base&&C.junctionPickLocations(base).find(l=>l.sourceKey===e.sourceKey);
    const p=l&&repairLocationPoint(l);if(p&&Math.hypot(point.x-p.x,point.y-p.y)<Math.max(12,15/diagramZoom))locs.unshift(l);
  }}
  const candidates=[...new Map(locs.map(l=>[repairKey(l),l])).values()];
  return {ctx,loc:candidates[0]||null,candidates};
}
function networkEditPickArm(station,road){
  if($('topology-form').hidden)return;
  const selected=$('topology-pick-slot').value,arm=$('topology-arms').querySelector('[data-arm="'+selected+'"]');if(!arm)return;
  if(road)arm.querySelector('[data-arm-road]').value=road;
  if(station)arm.querySelector('[data-arm-station]').value=station;
  else arm.querySelector('[data-arm-station]').value='';
  arm.querySelector('datalist').innerHTML=datalistOptions(topologyStations(road));
  topologyPreview();repairSyncArmPicker();networkEditStatus('已填写 '+C.JUNCTION_SLOTS[selected]+'：'+(station||road)+(station&&road?'（'+road+'）':''));
}
function repairLinkLocation(loc){
  if(!loc||$('topology-form').hidden)return;
  // Add only the locations explicitly chosen on the map; retain confirmed arms.
  let arms=readTopologyArms(),shape=$('topology-shape').value;
  const required=loc.passageRoad?[loc.passageRoad]:[loc.from,loc.to].filter(Boolean);
  const hasPair=(a,r)=>a.some(x=>x.road===r&&a.some(y=>y.road===r&&((x.angle-y.angle+360)%360)===180));
  if(required.some(r=>!arms.some(a=>a.road===r))||loc.passageRoad&&!hasPair(arms,loc.passageRoad)){
    if(['straight','bend'].includes(shape)){
      const next=C.JUNCTION_SHAPES.cross.arms.map(([slot,angle])=>({slot,angle,road:'',station:''}));
      for(const arm of arms){const dest=next.find(x=>x.angle===arm.angle);if(dest)Object.assign(dest,{road:arm.road,station:arm.station})}
      if(arms.every(arm=>next.some(x=>x.road===arm.road))){arms=next;shape='cross'}
    }
    if(loc.passageRoad&&!hasPair(arms,loc.passageRoad)){
      const pair=arms.find(x=>(!x.road||x.road===loc.passageRoad)&&arms.some(y=>((x.angle-y.angle+360)%360)===180&&(!y.road||y.road===loc.passageRoad)));
      if(pair){const other=arms.find(y=>((pair.angle-y.angle+360)%360)===180);for(const a of [pair,other])a.road=loc.passageRoad}
    }
    for(const r of required)if(!arms.some(a=>a.road===r)){const a=arms.find(a=>!a.road);if(a)a.road=r}
    $('topology-shape').value=shape;renderTopologyArms(arms,true);
  }
  networkRepairChosen.set(repairKey(loc),loc);saveWorkbenchPlacement(loc);scheduleRuleImpact();
  const missing=required.some(r=>!arms.some(a=>a.road===r))||loc.passageRoad&&!hasPair(arms,loc.passageRoad);
  networkEditStatus(missing?'已选点；请补齐该道路的实际方向（直行须有相对方向）。':'已接入选中的线路位置。请确认路口形状、各方向道路与邻近站点。',missing);
  repairRenderSelected();repairHighlight();
}
function repairPickCanvas(e,target,aim=null){
  if(networkRepairAfterSave)return;
  const svg=$('diagram-stage').querySelector('svg'),ctm=svg?.getScreenCTM();if(!ctm)return;
  const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(ctm.inverse()),station=target?.closest('.network-station'),lane=target?.closest('.network-route-lane,.network-fast-lane'),corridor=target?.closest('.network-corridor'),manual=target?.closest('.network-junction'),auto=target?.closest('.auto-junction-marker');
  if(aim?.station&&networkEditTool==='arm'){networkEditPickArm(aim.station.name,aim.station.road);return}
  const hint={road:station?.dataset.stationRoad||corridor?.dataset.road||'',routeId:lane?.dataset.routeId||target?.closest('[data-route-id]')?.dataset.routeId,manualId:manual?.dataset.junctionId,autoId:auto?.dataset.autoJunctionId};
  if(aim?.manualId)hint.manualId=aim.manualId;
  if(station){p.x=Number(station.dataset.anchorX);p.y=Number(station.dataset.anchorY)}
  if(networkEditTool==='arm'&&station){networkEditPickArm(station.dataset.stationName,station.dataset.stationRoad);return}
  if(networkEditTool==='junction'&&networkEditHasDraft()&&!networkEditMove){networkEditStatus('请先保存或取消当前修改；要合并同一处路口，请选择「接入线路」。');return}
  const moving=networkEditMove&&networkRepairChosen.get(networkEditMove);
  if(moving){hint.routeId=moving.routeId;hint.road=moving.passageRoad}
  if(hint.manualId&&!networkEditHasDraft()){const rule=C.projectTopology(project).junctions.find(j=>j.id===hint.manualId);if(rule){$('network-repair-period').value=rule.period;repairSetPeriod(rule.period)}}
  const selected=aim?{ctx:{road:aim.road,point:aim.point,manualId:aim.manualId||null},loc:aim.loc||null,candidates:aim.loc?[aim.loc]:[]}:repairSelectPoint(p,hint);
  if(!selected&&!hint.manualId)return;
  if(networkEditTool==='arm'){if(selected)networkEditPickArm('',selected.ctx.road);return}
  if(moving){const l=selected?.candidates.find(l=>l.routeId===moving.routeId&&l.passageRoad===moving.passageRoad&&l.direction===moving.direction);
    if(!l){networkEditStatus('请点原线路、原方向的同一道路。',true);return}
    workbenchPlacements=workbenchPlacements.filter(x=>repairKey(x)!==networkEditMove);networkRepairChosen.delete(networkEditMove);networkEditMove=null;
    repairLinkLocation(l);return
  }
  if(networkEditTool==='separate'){
    if(!selected?.loc){networkEditStatus('请选择原版线路上的道路。',true);return}
    const current={...selected.ctx,routeId:selected.loc.routeId};
    if(!networkEditFirst){networkEditFirst=current;networkRepairContext=current;networkRepairTap=selected.loc;repairRenderSelected();repairHighlight();return}
    const first=networkEditFirst;if(first.routeId===current.routeId&&first.road===current.road){networkEditStatus('请选择另一条道路或线路。',true);return}
    repairSetPeriod(repairPeriod());repairMountEditor();
    const old=C.projectTopology(project).separations.find(s=>s.period===repairPeriod()&&((s.routeA===first.routeId&&s.roadA===first.road&&s.routeB===current.routeId&&s.roadB===current.road)||(s.routeB===first.routeId&&s.roadB===first.road&&s.routeA===current.routeId&&s.roadA===current.road)));
    openSeparation(old?.id);$('separation-route-a').value=first.routeId;$('separation-road-a').value=first.road;$('separation-route-b').value=current.routeId;$('separation-road-b').value=current.road;
    networkRepairContext=current;networkEditFirst=null;networkEditCollapse(false);repairRenderSelected();networkEditStatus('确认两条道路及线路后保存；不会修改原始线路。');return
  }
  networkEditHits=selected?.candidates||[];
  if(networkEditTool==='link'){
    if(selected?.loc)repairLinkLocation(selected.loc);else networkEditStatus('此处未找到可接入的原始线路位置。',true);return
  }
  networkRepairContext=selected?.ctx||{road:'已确认路口',point:{x:p.x,y:p.y},manualId:hint.manualId};
  networkRepairTap=selected?.loc||null;networkRepairChosen.clear();
  if(selected?.loc&&!hint.manualId)networkRepairChosen.set(repairKey(selected.loc),selected.loc);
  if(!networkRepairChosen.size&&!hint.manualId){networkEditStatus('此处无法建立原始线路选点；请使用原线路走向版本。',true);return}
  repairOpenRule();networkEditCollapse(false);
  const chosenPoint=aim?.point||networkRepairContext?.point;
  if(chosenPoint){if(aim)networkAimCenter(chosenPoint);else repairCenter(chosenPoint)}
}
function repairPrefill(chosen){
  const first=chosen.find(l=>l.passageRoad)||chosen[0],from=first.passageRoad||first.from,to=first.passageRoad||first.to,delta=first.passageRoad?0:first.delta;
  const a={slot:'front',angle:0,road:from,station:from===first.beforeRoad?first.beforeStation:''},b={slot:'back',angle:delta===1?270:delta===-1?90:180,road:to,station:to===first.afterRoad?first.afterStation:''};
  const roads=[...new Set(chosen.flatMap(l=>l.passageRoad?[l.passageRoad]:[l.from,l.to]).filter(Boolean))];
  // Additional explicitly selected arms are offered as editable slots, never
  // silently equated by road name. The user confirms the real orientation.
  const shape=roads.length>2||chosen.some(l=>l.passageRoad)&&roads.length>1?'cross':delta===1||delta===-1?'bend':'straight';
  if(shape==='cross'){
    const slots=C.JUNCTION_SHAPES.cross.arms.map(([slot,angle])=>({slot,angle,road:'',station:''}));
    for(const arm of [a,b]){const dest=slots.find(x=>x.angle===arm.angle);if(dest)Object.assign(dest,{road:arm.road,station:arm.station})}
    for(const road of roads.filter(r=>!slots.some(x=>x.road===r))){const dest=slots.find(x=>!x.road);if(dest){dest.road=road;const l=chosen.find(l=>l.beforeRoad===road||l.afterRoad===road);dest.station=l?(l.beforeRoad===road?l.beforeStation:l.afterStation):''}}
    return {shape,arms:slots,name:roads.join(' × ')};
  }
  return {shape,arms:[a,b],name:roads.length>1?roads.join(' × '):first.beforeStation+'—'+first.afterStation+' 间路口'};
}
function repairOpenRule(){
  const chosen=[...networkRepairChosen.values()],existing=C.projectTopology(project).junctions.find(j=>j.period===repairPeriod()&&(j.id===networkRepairContext?.manualId||chosen.some(l=>!l.passageRoad&&l.sourceKey&&j.sourceRefs?.includes(l.sourceKey))));
  if(!chosen.length&&!existing){networkEditStatus('当前时期没有此路口；请切换到对应时期。',true);return}
  repairSetPeriod(repairPeriod());repairMountEditor();
  if(existing){openJunction(existing.id,false);for(const l of workbenchPlacements)networkRepairChosen.set(repairKey(l),l)}
  else{const suggested=repairPrefill(chosen);openJunction(null,false);$('topology-form-title').textContent='编辑选中路口';$('topology-name').value=suggested.name;$('topology-shape').value=suggested.shape;renderTopologyArms(suggested.arms,true)}
  for(const l of chosen)saveWorkbenchPlacement(l);
  repairRenderSelected();repairHighlight();scheduleRuleImpact();
  networkEditStatus('地图已标记选点；核对路口形状后，可继续接入其他线路或指定方向站点。');
}
function repairAfterNetworkRender(){
  $('network-repair-toolbar').hidden=view!=='network'||(!networkRepairActive&&(!networkModel||!networkRepairLayout));
  if(!networkRepairActive)return;
  if(networkRepairAfterSave){
    const {loc,road}=networkRepairAfterSave;networkRepairAfterSave=null;
    const point=loc&&repairLocationPoint(loc);
    networkEditClear();$('network-repair-result').textContent='已保存并重新绘制 · '+road;
    if(point)repairCenter(point);
  }
  repairRender();
}
function networkAimFrame(){
  const canvas=$('diagram-canvas'),r=canvas.getBoundingClientRect(),svg=$('diagram-stage').querySelector('svg'),ctm=svg?.getScreenCTM();
  if(!ctm||!canvas.clientWidth||!canvas.clientHeight)return null;
  const screen={x:r.left+canvas.clientLeft+canvas.clientWidth/2,y:r.top+canvas.clientTop+canvas.clientHeight/2};
  return {canvas,r,screen,ctm,scale:Math.hypot(ctm.a,ctm.b),point:new DOMPoint(screen.x,screen.y).matrixTransform(ctm.inverse())};
}
function networkAimCenter(point){
  const frame=networkAimFrame();if(!frame||!point)return;
  const x=new DOMPoint(point.x,point.y).matrixTransform(frame.ctm);
  networkAimViewport=canvasSize();
  panDiagram(frame.screen.x-x.x,frame.screen.y-x.y);
}
function networkAimToggle(on){
  if(networkAimActive===!!on)return;
  const frame=networkAimFrame();
  networkAimActive=!!on;networkAimPreferred='';networkAimPreview=null;networkAimViewport=on?canvasSize():null;clearTimeout(networkAimTimer);
  $('network-aim-toggle').setAttribute('aria-pressed',String(on));
  $('network-aim-controls').hidden=!on;$('network-aim-crosshair').hidden=!on;$('network-aim-target').hidden=true;
  if(on){
    diagramAutoCamera=null;
    if(frame?.point)networkAimCenter(frame.point);
    repairRenderSelected();if(frame?.point)networkAimCenter(frame.point);networkAimSchedule();
  }else if(networkRepairActive){repairRenderSelected();if(frame?.point)networkAimCenter(frame.point)}
}
function networkAimTap(e){
  const frame=networkAimFrame();if(!frame)return;
  networkAimPreferred='';
  const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(frame.ctm.inverse());networkAimCenter(p);
}
function networkAimKey(loc){return JSON.stringify([loc.routeId,loc.direction,loc.stationIndex,loc.stepIndex,loc.passageRoad||'turn'])}
function networkAimCandidates(frame){
  if(!networkRepairLayout||networkRepairAfterSave)return [];
  const moving=networkEditMove&&networkRepairChosen.get(networkEditMove),routes=repairRoutes(),ids=new Set(routes.filter(r=>C.periodKey(r)===repairPeriod()).map(r=>r.id));
  const found=repairSelectPoint(frame.point,{precision:true,quiet:true,scale:frame.scale,routeId:moving?.routeId,road:moving?.passageRoad});
  const out=[],add=c=>{
    if(!c.point)return;
    const q=new DOMPoint(c.point.x,c.point.y).matrixTransform(frame.ctm);
    const distance=Math.hypot(q.x-frame.screen.x,q.y-frame.screen.y);
    if(distance<=24)out.push({...c,distance,q});
  };
  for(const l of found?.candidates||[]){
    if((networkEditTool==='separate'||networkEditTool==='arm')&&!l.passageRoad)continue;
    if(moving&&(l.routeId!==moving.routeId||l.direction!==moving.direction||l.passageRoad!==moving.passageRoad))continue;
    if(networkEditTool==='link'&&!moving&&networkRepairChosen.has(repairKey(l)))continue;
    if(networkEditTool==='separate'&&networkEditFirst?.routeId===l.routeId&&networkEditFirst?.road===(l.passageRoad||l.from))continue;
    const road=l.passageRoad||l.from,route=routes.find(r=>r.id===l.routeId);
    add({key:networkAimKey(l),loc:l,point:repairLocationPoint(l),road,label:(route?.number||'')+'路 · '+(l.passageRoad||l.from+'→'+l.to)+' · '+(l.direction==='outbound'?'去':'回')+' · '+l.beforeStation+'—'+l.afterStation});
  }
  if(networkEditTool==='arm'){
    for(const g of networkRepairLayout.groups)for(const st of g.stations||[]){
      if(!st.refs.some(r=>ids.has(r.routeId)))continue;
      add({key:'station:'+st.key+':'+st.point.x+','+st.point.y,station:{name:st.name,road:st.road},road:st.road,point:st.point,label:st.name+'（'+st.road+'）'});
    }
  }
  if(networkEditTool==='junction'&&!networkEditHasDraft()){
    const rules=new Map(C.projectTopology(project).junctions.filter(j=>j.period===repairPeriod()).map(j=>[j.id,j]));
    for(const g of networkRepairLayout.groups)for(const l of g.layers||[])for(const s of l.chunk.segments)for(const j of s.confirmedJunctions||[]){
      const rule=rules.get(j.id),point=s.points[j.vertex];if(rule&&point)add({key:'junction:'+j.id+':'+point.x+','+point.y,manualId:j.id,road:rule.name,point,label:'已确认 · '+rule.name});
    }
  }
  // Keep all selectable routes at the reticle, including crossing routes.
  const rank=c=>c.station||c.manualId?0:c.loc?.passageRoad?2:1;
  const best=new Map();for(const a of out){const old=best.get(a.key);if(!old||a.distance<old.distance)best.set(a.key,a)}
  return [...best.values()].sort((a,b)=>Math.abs(a.distance-b.distance)<.25?rank(a)-rank(b):a.distance-b.distance);
}
function networkAimRefresh(){
  clearTimeout(networkAimTimer);networkAimTimer=null;
  if(!networkAimActive||!networkRepairActive)return null;
  const frame=networkAimFrame(),list=frame?networkAimCandidates(frame):[];
  const select=$('network-aim-source'),desired=networkAimPreferred,selected=desired?list.find(x=>x.key===desired):list[0];
  select.innerHTML=option('',list.length?'请选择准星处线路 / 站点':'准星附近没有可选位置')+list.map(c=>option(c.key,c.label)).join('');
  select.value=selected?.key||'';select.disabled=!list.length;
  networkAimPreview=selected||null;
  const aligned=!!selected&&selected.distance<=.5,blocked=networkRepairAfterSave||networkEditTool==='junction'&&networkEditHasDraft()&&!networkEditMove;
  $('network-aim-align').disabled=!selected||!!blocked;
  $('network-aim-confirm').disabled=!aligned||!!blocked;
  $('network-aim-crosshair').dataset.aligned=String(aligned);
  const distance=$('network-aim-distance');distance.dataset.aligned=String(aligned);distance.textContent=selected?(aligned?'已对齐':'偏差 '+selected.distance.toFixed(1)+'px'):'未对准';
  const marker=$('network-aim-target');marker.hidden=!selected;
  if(selected&&frame){marker.style.left=(selected.q.x-frame.r.left-frame.canvas.clientLeft)+'px';marker.style.top=(selected.q.y-frame.r.top-frame.canvas.clientTop)+'px';marker.dataset.aligned=String(aligned)}
  return selected||null;
}
function networkAimSchedule(){
  if(!networkAimActive)return;
  clearTimeout(networkAimTimer);$('network-aim-confirm').disabled=true;$('network-aim-align').disabled=true;$('network-aim-target').hidden=true;$('network-aim-crosshair').dataset.aligned='false';$('network-aim-distance').dataset.aligned='false';$('network-aim-distance').textContent='定位中…';
  networkAimTimer=setTimeout(networkAimRefresh,75);
}
function networkAimConfirm(){
  const expected=networkAimPreview?.key;const c=networkAimRefresh();
  if(!c||c.key!==expected||c.distance>.5||$('network-aim-confirm').disabled)return;
  const frame=networkAimFrame();if(!frame)return;
  // The exact source fraction used for the preview is also used for saving.
  repairPickCanvas({clientX:frame.screen.x,clientY:frame.screen.y},null,c);
  networkAimPreferred='';networkAimCenter(c.point);networkAimSchedule();
}
function bindNetworkRepair(){
  $('network-aim-toggle').onclick=()=>networkAimToggle(!networkAimActive);
  $('network-aim-source').onchange=()=>{networkAimPreferred=$('network-aim-source').value;networkAimRefresh()};
  $('network-aim-align').onclick=()=>{const target=networkAimRefresh();if(target){networkAimPreferred=target.key;networkAimCenter(target.point);networkAimRefresh()}};
  $('network-aim-confirm').onclick=networkAimConfirm;
  for(const b of document.querySelectorAll('[data-aim-nudge]'))b.onclick=()=>{const [x,y]=b.dataset.aimNudge.split(',').map(Number);panDiagram(-x,-y)};
  $('network-repair-toggle').onclick=()=>repairToggle(true);$('network-repair-close').onclick=()=>repairToggle(false);
  $('network-edit-dock-toggle').onclick=()=>networkEditCollapse(!$('diagram-workspace').classList.contains('network-edit-collapsed'));
  $('network-edit-minus').onclick=()=>setDiagramZoom(diagramZoom/1.3);$('network-edit-plus').onclick=()=>setDiagramZoom(diagramZoom*1.3);$('network-edit-fit').onclick=fitDiagram;$('network-edit-rotate').onclick=()=>rotateDiagram(1);
  for(const b of document.querySelectorAll('[data-edit-tool]'))b.onclick=()=>networkEditSetTool(b.dataset.editTool);
  $('network-repair-period').onchange=()=>{if(networkEditHasDraft()&&!confirm('放弃尚未保存的路口修改？')){$('network-repair-period').value=topologyPeriod();return}networkEditClear();repairRender()};
  $('network-repair-road').onchange=()=>{
    const road=$('network-repair-road').value,ids=new Set(repairRoutes().filter(r=>C.periodKey(r)===repairPeriod()).map(r=>r.id));
    const edge=networkRepairLayout?.groups.flatMap(g=>g.edges).find(e=>e.road===road&&e.lanes.some(l=>ids.has(l.routeId)));
    if(edge)repairCenter({x:(edge.a.x+edge.b.x)/2,y:(edge.a.y+edge.b.y)/2});
  };
  $('network-edit-save').onclick=()=>{if(!$('topology-form').hidden)putJunction();else if(!$('separation-form').hidden)putSeparation()};
  $('network-edit-delete').onclick=()=>{if(!$('topology-form').hidden)deleteTopology('junctions',junctionEditing);else if(!$('separation-form').hidden)deleteTopology('separations',separationEditing)};
  $('network-edit-cancel').onclick=()=>{networkEditClear();$('network-repair-result').textContent='';networkEditStatus('已取消本次未保存修改。')};
  $('network-edit-undo').onclick=()=>{if(networkEditHistory.length){const old=networkEditHistory.pop();networkEditUndoing=true;try{saveTopology(old)}finally{networkEditUndoing=false}}};
  $('network-edit-positions').onclick=e=>{
    const focus=e.target.closest('[data-edit-pin-locate]'),move=e.target.closest('[data-edit-pin-move]');
    const l=networkRepairChosen.get(focus?.dataset.editPinLocate||move?.dataset.editPinMove);if(!l)return;
    if(move){networkEditMove=move.dataset.editPinMove;networkEditTool='link';networkAimPreferred='';networkAimToggle(true);repairRenderSelected()}
    repairCenter(repairLocationPoint(l));
  };
  $('network-edit-hit-select').onchange=()=>{const v=$('network-edit-hit-select').value;if(v!=='')repairLinkLocation(networkEditHits[Number(v)])};
  const picker=document.createElement('div');picker.className='network-edit-arm-picker';picker.hidden=true;picker.innerHTML='<span>图上点选方向</span><select id="network-edit-arm-slot" aria-label="路口选点方向"></select>';
  $('topology-arms').before(picker);
  $('network-edit-arm-slot').onchange=()=>{$('topology-pick-slot').value=$('network-edit-arm-slot').value;syncWorkbenchSlots();networkEditSetTool('arm')};
  $('topology-arms').addEventListener('click',e=>{if(!networkRepairActive)return;const h=e.target.closest('h4');if(h){$('topology-pick-slot').value=h.closest('[data-arm]').dataset.arm;syncWorkbenchSlots();networkEditSetTool('arm')}});
}
const SINGLE_STOP_COLOR='#b45309';
const singleStop=s=>s==='outbound-only'||s==='inbound-only';
const serviceLabel=s=>s==='outbound-only'?'仅去程停靠':s==='inbound-only'?'仅回程停靠':s==='both'?'双向停靠':'双向站点或道路资料待核对';
const serviceShort=s=>s==='outbound-only'?'仅去程':'仅回程';
const serviceRing=(x,y,r)=>'<circle class="single-stop-ring" cx="'+x+'" cy="'+y+'" r="'+(r+4)+'" fill="none" stroke="'+SINGLE_STOP_COLOR+'" stroke-width="2.4" stroke-dasharray="3.2 2.2" pointer-events="none"/>';
const serviceLegend=()=>diagramKey('单向停靠（橙色虚线圈）','dot single-stop-key',SINGLE_STOP_COLOR);
const serviceNote='橙色虚线圈仅标记去程、回程站名与道路均已补齐、无缺站的线路中，确实只在一个方向出现的站名。同名不同路及未补齐的线路暂不判定。';
function sharedRouteColors(){
  const groups=[...new Set(project.routes.map(C.versionGroup))],palette=D.routeColors(groups.length+1),byGroup=new Map(groups.map((g,i)=>[g,palette[i]]));
  return {byId:new Map(project.routes.map(r=>[r.id,byGroup.get(C.versionGroup(r))])),draftColor:byGroup.get(C.versionGroup(draft))||palette[groups.length]};
}
const pointString=points=>points.map(p=>p.x.toFixed(3)+','+p.y.toFixed(3)).join(' ');
function inlineArrow(a,b,t,direction,length,width,routeId){
  const points=D.arrowPoints(a,b,t,direction,length,width);
  return points.length?'<polygon class="direction-arrow" data-route-id="'+esc(routeId)+'" data-travel-direction="'+direction+'" points="'+pointString(points)+'" fill="#fff" stroke="none" aria-hidden="true"/>':'';
}
// The actual rendered station (including its SVG viewBox offset and fragment
// position) is the camera anchor. Station metadata is display-only.
function cameraMarkerAttributes(key,rank){
  return ' data-camera-key="'+esc(key)+'"'+(Number.isFinite(rank)?' data-camera-rank="'+rank+'"':'');
}
function diagramSvg(w,h,view,title,body){
  return '<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="'+esc(title)+'" data-base-width="'+w+'" data-base-height="'+h+'" width="'+w+'" height="'+h+'" viewBox="'+view+'"><title>'+esc(title)+'</title>'+body+'</svg>';
}
function lineText(x,y,value,size=13,color='#28474c'){
  return '<text x="'+x+'" y="'+y+'" text-anchor="middle" dominant-baseline="middle" font-size="'+size+'" font-weight="600" fill="'+color+'" stroke="#f7fafb" stroke-width="5" stroke-linejoin="round" paint-order="stroke"><title>'+esc(value)+'</title>'+esc(shortText(value))+'</text>';
}
// Attach road text to a verified edge, not to a whole movement or a
// guessed heading. A short hairline links the upright label to its own road
// when nearby parallel/branching roads would otherwise be ambiguous.
function roadLabelSvg(roadLabels,edges,occupied,bounds,kind=''){
  const out=[];
  const intersects=(a,b)=>a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y;
  function crosses(e,box,pad=4){
    const loX=box.x-pad,loY=box.y-pad,hiX=box.x+box.w+pad,hiY=box.y+box.h+pad;
    let lo=0,hi=1;
    for(const [a,d,min,max] of [[e.a.x,e.b.x-e.a.x,loX,hiX],[e.a.y,e.b.y-e.a.y,loY,hiY]]){
      if(Math.abs(d)<1e-8){if(a<min||a>max)return false;continue}
      const x=(min-a)/d,y=(max-a)/d;lo=Math.max(lo,Math.min(x,y));hi=Math.min(hi,Math.max(x,y));if(lo>hi)return false;
    }
    return true;
  }
  function leaderCrosses(leader,e){
    const dx=leader.b.x-leader.a.x,dy=leader.b.y-leader.a.y,ex=e.b.x-e.a.x,ey=e.b.y-e.a.y;
    const det=dx*ey-dy*ex;if(Math.abs(det)<1e-8)return false;
    const x=e.a.x-leader.a.x,y=e.a.y-leader.a.y,t=(x*ey-y*ex)/det,u=(x*dy-y*dx)/det;
    return t>.04&&t<.99&&u>=0&&u<=1;
  }
  const sorted=[...roadLabels].sort((a,b)=>Number(b.required)-Number(a.required));
  for(const l of sorted){
    const size=12,w=Math.min(Array.from(l.road).length,16)*size+12,h=size+8;
    let best=null;
    // Check normal offsets on both sides of several points of the SAME road.
    // Keep every distinct road section visible; optional long-road repeats may
    // be omitted if they would cover other names.
    search:for(const gap of [12,24,38,56,76,100,130])for(const c of l.candidates){
      const p=c.point,dx=c.a?c.b.x-c.a.x:1,dy=c.a?c.b.y-c.a.y:0,len=Math.hypot(dx,dy)||1,ux=dx/len,uy=dy/len;
      const normals=[[-uy,ux],[uy,-ux]];
      if(gap>=38||l.isolated)normals.push([ux,uy],[-ux,-uy],[(ux-uy)/Math.SQRT2,(uy+ux)/Math.SQRT2],[(-ux+uy)/Math.SQRT2,(-uy-ux)/Math.SQRT2]);
      for(const [nx,ny] of normals){
        const pad=gap+(l.isolated?13:0),d=pad+Math.abs(nx)*w/2+Math.abs(ny)*h/2;
        const x=p.x+nx*d,y=p.y+ny*d,box={x:x-w/2,y:y-h/2,w,h};
        const outside=box.x<bounds.x+2||box.y<bounds.y+2||box.x+w>bounds.x+bounds.w-2||box.y+h>bounds.y+bounds.h-2;
        if(outside)continue;
        const labels=occupied.filter(b=>intersects(box,b)).length;
        if(labels&&best&&best.labels< labels)continue;
        const lines=edges.filter(e=>crosses(e,box,Math.min(24,Math.max(0,(e.lanes?.length||1)-1)*4.5)+4)).length;
        // Leader ends at the text's nearest side, not underneath the text.
        const exit=Math.min(Math.abs(nx)>1e-8?w/2/Math.abs(nx):Infinity,Math.abs(ny)>1e-8?h/2/Math.abs(ny):Infinity);
        const end={x:x-nx*(exit+1),y:y-ny*(exit+1)};
        const leader={a:p,b:end};
        const bridges=edges.filter(e=>e.road!==l.road&&leaderCrosses(leader,e)).length;
        const leaderHits=occupied.filter(b=>crosses(leader,b,0)).length;
        const score=labels*1000+lines*100+(bridges+leaderHits)*20+gap;
        if(!best||score<best.score)best={p,x,y,box,end,labels,lines,score};
        if(!labels&&!lines&&!bridges&&!leaderHits)break search;
      }
    }
    if(!best||!l.required&&(best.labels||best.lines))continue;
    occupied.push(best.box);
    const start=best.p;
    out.push('<g class="road-label '+kind+'" data-road="'+esc(l.road)+'" data-anchor-x="'+start.x+'" data-anchor-y="'+start.y+'" data-anchor-kind="'+(l.isolated?'station':'road')+'"><title>'+esc(l.road)+'</title><line class="road-label-leader" x1="'+start.x+'" y1="'+start.y+'" x2="'+best.end.x+'" y2="'+best.end.y+'" stroke="#748b90" stroke-width="1.2" stroke-linecap="round" opacity=".9"/>'+lineText(best.x,best.y,l.road,size,'#48666c')+'</g>');
  }
  return out.join('');
}
function displayRoads(layers,stations){
  const edges=D.networkCorridors(layers.map(l=>({...l,routeId:l.routeId||'active'})));
  const labels=D.roadLabels(edges,stations);
  // The approved terminal curve is Wai Ma Road, not Shengping. Keep two
  // useful labels: one on the terminal approach, one on the curved exit.
  const exit=layers.filter(l=>l.chunk.verifiedWestCurve).flatMap(l=>l.chunk.segments).find(s=>s.from==='外马路'&&s.road==='升平路'&&s.edgeRoads.filter(r=>r==='外马路').length>=12);
  if(exit){
    const same=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y)<1e-6;
    const exitEdges=edges.filter(e=>e.road==='外马路'&&exit.points.slice(1).some((q,i)=>exit.edgeRoads[i]==='外马路'&&((same(e.a,exit.points[i])&&same(e.b,q))||(same(e.b,exit.points[i])&&same(e.a,q)))));
    const curved=exitEdges.filter(e=>Math.abs(e.a.x-e.b.x)>1e-6&&Math.abs(e.a.y-e.b.y)>1e-6);
    const straight=exitEdges.filter(e=>!curved.includes(e)).sort((a,b)=>Math.hypot(b.b.x-b.a.x,b.b.y-b.a.y)-Math.hypot(a.b.x-a.a.x,a.b.y-a.a.y));
    const before=layers.find(l=>l.chunk.continuousWestLoop)?.chunk.segments.at(-1);
    const firstWai=before?.edgeRoads.findIndex(r=>r==='外马路')??-1;
    const platform=firstWai>=0&&edges.find(e=>e.road==='外马路'&&((same(e.a,before.points[firstWai])&&same(e.b,before.points[firstWai+1]))||(same(e.b,before.points[firstWai])&&same(e.a,before.points[firstWai+1]))));
    const approach=platform||straight[0];
    const arm=curved[Math.floor(curved.length/2)];
    const match=(q,e)=>q.a&&((same(q.a,e.a)&&same(q.b,e.b))||(same(q.a,e.b)&&same(q.b,e.a)));
    const existing=labels.find(l=>l.road==='外马路'&&l.candidates.some(q=>exitEdges.some(e=>match(q,e))||(platform&&match(q,platform))));
    const anchors=e=>[.5,.31,.69].map(t=>({a:e.a,b:e.b,point:{x:e.a.x+(e.b.x-e.a.x)*t,y:e.a.y+(e.b.y-e.a.y)*t}}));
    if(existing&&approach)existing.candidates=anchors(approach);
    if(arm)labels.push({road:'外马路',...anchors(arm)[0],required:true,candidates:anchors(arm)});
  }
  return {edges,labels};
}
// A break in the lower drawn line distinguishes a schematic crossing from a
// recorded turn. This is NOT an assertion about a physical bridge or ramp.
function aotouCrossingSvg(edges,routeIds,colorFor,width=8){
  return D.aotouCrossings(edges,routeIds).map(({point,unit,under,over,routeId})=>{
    const a={x:point.x-unit.x*16,y:point.y-unit.y*16},b={x:point.x+unit.x*16,y:point.y+unit.y*16};
    const coords=' x1="'+a.x+'" y1="'+a.y+'" x2="'+b.x+'" y2="'+b.y+'"';
    return '<g class="schematic-crossing" data-under="'+esc(under)+'" data-over="'+esc(over)+'"><title>'+esc(under+' / '+over+'：示意交叉，非换路点')+'</title><line'+coords+' stroke="#f7fafb" stroke-width="'+(width+16)+'"/><line'+coords+' stroke="'+colorFor(routeId)+'" stroke-width="'+width+'"/></g>';
  }).join('');
}
const aotouCrossingNote='局部线条留白表示示意交叉、不是换路点，也不代表已核实的立交或实际道路连接。';
// Virtual markers annotate existing geometry; they never create or modify road edges.
function virtualMarkerPoints(chunk,rows){
  const result=[],groups=new Map();
  for(const v of rows){
    const anchor=chunk.stations.find(s=>s.index===v.index&&s.name===v.anchorName);if(!anchor)continue;
    const k=v.index+':'+v.side,group=groups.get(k)||[];group.push({v,anchor});groups.set(k,group);
  }
  for(const entries of groups.values())entries.forEach(({v,anchor},i)=>{
    const other=v.side==='before'?chunk.stations.filter(s=>s.index<anchor.index).at(-1):chunk.stations.find(s=>s.index>anchor.index);
    const legIndex=v.side==='before'?anchor.index:other?.index,segments=other?chunk.segments.filter(s=>s.stationIndex===legIndex):[];
    const edges=segments.flatMap(s=>s.points.slice(1).map((b,j)=>({a:s.points[j],b,len:Math.hypot(b.x-s.points[j].x,b.y-s.points[j].y)}))).filter(e=>e.len>0);
    const length=edges.reduce((n,e)=>n+e.len,0);
    // Only use a connected leg with both real endpoints in this chunk; otherwise
    // show the event as an annotation attached to its known real station.
    if(length){const fraction=(v.side==='before'?.56:.17)+.27*(i+1)/(entries.length+1);let distance=length*fraction;
      for(const e of edges){if(distance<=e.len){const t=distance/e.len;result.push({v,point:{x:e.a.x+(e.b.x-e.a.x)*t,y:e.a.y+(e.b.y-e.a.y)*t}});return}distance-=e.len}
    }
    result.push({v,point:{x:anchor.point.x+(v.side==='before'?-1:1)*(30+20*i),y:anchor.point.y+24},anchor:anchor.point});
  });
  return result;
}
function virtualMarkerSvg(chunk,rows,color,place){
  return virtualMarkerPoints(chunk,rows).map(({v,point:p,anchor})=>{
    const label=(v.direction==='outbound'?'去程':'回程')+' · 虚拟 · '+v.name;
    place(p,label,12,[[0,24],[0,-24],[72,0],[-72,0],[0,45],[0,-45]],color,true,'network-virtual-label');
    return '<g class="diagram-virtual-station" data-virtual-id="'+esc(v.id)+'" data-direction="'+v.direction+'"><title>'+esc(label+' · '+v.anchorName+(v.side==='before'?'之前':'之后'))+'</title>'+(anchor?'<line x1="'+anchor.x+'" y1="'+anchor.y+'" x2="'+p.x+'" y2="'+p.y+'" stroke="'+color+'" stroke-width="1.5" stroke-dasharray="4 3"/>':'')+'<circle cx="'+p.x+'" cy="'+p.y+'" r="8" fill="white" stroke="'+color+'" stroke-width="2.4" stroke-dasharray="3 3"/><circle cx="'+p.x+'" cy="'+p.y+'" r="2" fill="'+color+'"/></g>';
  }).join('');
}
const diagramVirtualRows=(r,key)=>{
  if(!$('diagram-show-virtual').checked)return [];
  const rows=Announce.virtualRowsForRoute(r,key),map=r._diagramVariant?.rowMaps;
  if(!map)return rows;
  return rows.flatMap(v=>{const i=map[v.direction]?.indexOf(v.index)??-1;return i>=0?[{...v,index:i+1}]:[]});
};
const virtualLegend=()=> $('diagram-show-virtual').checked?'<span class="legend-item"><span class="virtual-key"></span> 虚拟站（示意提醒点）</span>':'';
function lineChunkSvg(chunk,i,color,routeId,services,virtuals=[]){
  chunk=D.rotateRouteChunk(chunk,diagramRotation.line);
  const all=chunk.segments.flatMap(s=>s.points).concat(chunk.stations.map(s=>s.point),[{x:0,y:0}]);
  const bounds=all.reduce((b,p)=>[Math.min(b[0],p.x),Math.min(b[1],p.y),Math.max(b[2],p.x),Math.max(b[3],p.y)],[0,0,0,0]);
  const minX=bounds[0]-225,minY=bounds[1]-130;
  const w=Math.max(420,bounds[2]-minX+225),h=Math.max(260,bounds[3]-minY+130);
  const occupied=[],labels=[];
  function place(p,value,size,choices,color){
    const textWidth=Math.min(Array.from(value).length,16)*size+12,hh=size+8;
    let best=null;
    for(const [dx,dy] of choices){
      const x=p.x+dx,y=p.y+dy,box={x:x-textWidth/2,y:y-hh/2,w:textWidth,h:hh};
      const overlaps=occupied.filter(b=>box.x<b.x+b.w&&box.x+box.w>b.x&&box.y<b.y+b.h&&box.y+box.h>b.y).length;
      if(!best||overlaps<best.overlaps)best={x,y,box,overlaps};
      if(!overlaps)break;
    }
    occupied.push(best.box);labels.push(lineText(best.x,best.y,value,size,color));
  }
  const paths=chunk.segments.map(s=>{
    const coords=s.points.map(p=>p.x+','+p.y).join(' '),end=s.points[s.points.length-1];
    return '<g class="diagram-segment" data-movement="'+esc(s.movement)+'" data-route-id="'+esc(routeId)+'"><title>'+esc(s.from+' → '+s.movement+'进入'+s.road)+'</title><polyline class="route-line" points="'+coords+'" fill="none" stroke="'+color+'" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>'+
      inlineArrow(s.points[s.points.length-2],end,.55,1,13,6,routeId)+(s.roundaboutTurnback?[7,14,21].map(i=>inlineArrow(s.points[i-1],s.points[i],.5,1,10,5,routeId)).join(''):'')+
      (s.intermediate?'<circle cx="'+end.x+'" cy="'+end.y+'" r="4.5" fill="'+color+'" stroke="white" stroke-width="1.5"/>':'')+'</g>';
  }).join('');
  const stationGroups=new Map();
  for(const s of chunk.stations){
    const key=diagramStationKey(s);
    if(!stationGroups.has(key))stationGroups.set(key,{...s,indexes:[]});
    addDiagramAlias(stationGroups.get(key),s.name);
    stationGroups.get(key).indexes.push(s.index);
    if(s.isStart)stationGroups.get(key).isStart=true;
    if(s.isEnd)stationGroups.get(key).isEnd=true;
  }
  const stations=[...stationGroups.values()];
  const points=stations.map(s=>{
    const status=services[s.index]||'unknown',single=singleStop(status);
    return '<g class="diagram-station"'+cameraMarkerAttributes('line:'+s.indexes.join(','),s.isStart?0:Math.min(...s.indexes)+1)+(s.isStart?' data-official-start="true"':'')+(s.isEnd?' data-official-end="true"':'')+' data-stop-service="'+status+'" data-station-name="'+esc(s.name)+'" data-station-road="'+esc(s.road)+'"><title>'+esc('第 '+s.indexes.join('、')+' 站 '+s.name+diagramAliasNote(s)+' · '+s.road+' · '+serviceLabel(status))+'</title><circle cx="'+s.point.x+'" cy="'+s.point.y+'" r="12" fill="white" stroke="'+color+'" stroke-width="3"/>'+(single?serviceRing(s.point.x,s.point.y,12):'')+'<text x="'+s.point.x+'" y="'+(s.point.y+.5)+'" dominant-baseline="middle" text-anchor="middle" font-size="11" font-weight="700" fill="'+color+'">'+(s.indexes.length===1?s.index:'↻')+'</text></g>';
  }).join('');
  for(const s of stations){const r=singleStop(services[s.index])?19:15;occupied.push({x:s.point.x-r,y:s.point.y-r,w:2*r,h:2*r})}
  for(const s of stations){const status=services[s.index],single=singleStop(status);place(s.point,(s.isStart?'首站 · ':'')+(s.isEnd?'终点站 · ':'')+(single?serviceShort(status)+' · ':'')+s.name,14,[[0,-30],[0,30],[0,-49],[0,49]],'#20363c')}
  const virtual=virtualMarkerSvg(chunk,virtuals,color,place);
  const roads=displayRoads([{chunk,direction:'outbound'}],stations);
  const roadText=roadLabelSvg(roads.labels,roads.edges,occupied,{x:minX,y:minY,w,h},'line-road-label');
  const origin=chunk.stations.some(s=>s.point.x===0&&s.point.y===0)?'':'<circle cx="0" cy="0" r="5" fill="white" stroke="#829b9e" stroke-width="2"/>';
  return '<div class="diagram-block">'+(chunk.note?'<h4>'+esc(chunk.note)+'</h4>':'')+diagramSvg(w,h,[minX,minY,w,h].join(' '),'线路片段 '+(i+1),paths+(chunk.aotouProfile?aotouCrossingSvg(roads.edges,['active'],()=>color):'')+origin+points+virtual+labels.join('')+roadText+autoJunctionSvg([{chunk}],$('diagram-show-auto').checked))+'</div>';
}
function confirmedReviewSvg(layers,enabled){
  if(!enabled)return '';
  const defs=new Map(C.projectTopology(project).junctions.map(j=>[j.id,j])),points=new Map();
  for(const l of layers)for(const s of l.chunk.segments)for(const m of s.confirmedJunctions||[]){
    const p=s.points[m.vertex];if(!p)continue;
    const key=m.id+':'+Math.round(p.x*1e5)+','+Math.round(p.y*1e5);if(!points.has(key))points.set(key,{m,p});
  }
  return [...points.values()].map(({m,p})=>'<g class="review-confirmed-junction" data-junction-id="'+esc(m.id)+'"><title>'+esc((defs.get(m.id)?.name||'确认路口')+(m.turnConflict?' · 转向冲突':''))+'</title><circle cx="'+p.x+'" cy="'+p.y+'" r="14" fill="#fff" stroke="'+(m.turnConflict?'#b24135':'#82559e')+'" stroke-width="3"/><rect x="'+(p.x-5)+'" y="'+(p.y-5)+'" width="10" height="10" transform="rotate(45 '+p.x+' '+p.y+')" fill="'+(m.turnConflict?'#b24135':'#82559e')+'"/></g>').join('');
}

function autoJunctionSvg(layers,enabled,hideConfirmed=false){
  if(!enabled)return '';
  const pts=new Map(),defs=new Map(resolvedTopology().automatic.map(j=>[j.id,j]));
  for(const l of layers)for(const s of l.chunk.segments)for(const j of s.autoJunctions||[]){
    const p=s.points[j.vertex];if(!p||j.manualId&&s.confirmedJunctions?.some(m=>m.vertex===j.vertex)&&(hideConfirmed||view==='network'&&$('network-show-junctions').checked))continue;
    const k=j.id+':'+Math.round(p.x*1e5)+','+Math.round(p.y*1e5);if(!pts.has(k))pts.set(k,{id:j.id,p});
  }
  return [...pts.values()].map(({id,p})=>'<g class="auto-junction-marker" data-auto-junction-id="'+esc(id)+'" aria-label="'+esc(defs.get(id)?.name||'自动路口')+'"><title>'+esc((defs.get(id)?.name||'自动路口')+' · 查看来源及校对')+'</title><circle cx="'+p.x+'" cy="'+p.y+'" r="10" fill="#eef9fa" stroke="#126f78" stroke-width="2.6" stroke-dasharray="3 2"/><circle cx="'+p.x+'" cy="'+p.y+'" r="3.1" fill="#126f78"/></g>').join('');
}

function diagramStationKey(s){return JSON.stringify([C.stationIdentity(s.name,s.road),s.road,s.point.x,s.point.y])}
function addDiagramAlias(group,name){
  if(name!==group.name){
    if(!group.aliases)group.aliases=[];
    if(!group.aliases.includes(name))group.aliases.push(name);
  }
}
function diagramAliasNote(st){return st.aliases?.length?' · 同站异名：'+st.aliases.join('、'):''}
function overlaySvg(model,color,routeId,services,virtuals=[],route=null,options={}){
  const layers=model.layers.map(l=>({...l,chunk:D.rotateRouteChunk(l.chunk,options.rotation??diagramRotation.line)}));
  const name=k=>C.directionLabel(route,k);
  const all=layers.flatMap(l=>l.chunk.segments.flatMap(s=>s.points).concat(l.chunk.stations.map(s=>s.point)));
  const bounds=all.reduce((b,p)=>[Math.min(b[0],p.x),Math.min(b[1],p.y),Math.max(b[2],p.x),Math.max(b[3],p.y)],[0,0,0,0]);
  const minX=bounds[0]-225,minY=bounds[1]-130,w=Math.max(450,bounds[2]-minX+225),h=Math.max(260,bounds[3]-minY+130);
  const groups=new Map(),occupied=[],labels=[];
  function place(p,value,size,choices,color){
    const textWidth=Math.min(Array.from(value).length,16)*size+12,hh=size+8;
    let best=null;
    for(const [dx,dy] of choices){
      const x=p.x+dx,y=p.y+dy,box={x:x-textWidth/2,y:y-hh/2,w:textWidth,h:hh};
      const overlaps=occupied.filter(b=>box.x<b.x+b.w&&box.x+box.w>b.x&&box.y<b.y+b.h&&box.y+box.h>b.y).length;
      if(!best||overlaps<best.overlaps)best={x,y,box,overlaps};
      if(!overlaps)break;
    }
    occupied.push(best.box);labels.push(lineText(best.x,best.y,value,size,color));
  }
  for(const l of layers)for(const st of l.chunk.stations){
    const key=diagramStationKey(st);
    if(!groups.has(key))groups.set(key,{...st,name:C.canonicalStationName(st.name,st.road),refs:[]});
    addDiagramAlias(groups.get(key),st.name);
    groups.get(key).refs.push({direction:l.direction,index:st.index,isStart:st.isStart===true,isEnd:st.isEnd===true});
  }
  for(const st of groups.values()){const single=st.refs.some(r=>singleStop(services[r.direction][r.index])),r=single?21:16;occupied.push({x:st.point.x-r,y:st.point.y-r,w:2*r,h:2*r})}
  const stations=[...groups.values()].map(st=>{
    const {x,y}=st.point,shared=new Set(st.refs.map(r=>r.direction)).size>1,status=shared?'both':services[st.refs[0].direction][st.refs[0].index]||'unknown',single=singleStop(status);
    const indexes=st.refs.map(r=>C.directionShort(route,r.direction)+r.index).join(' / ');
    const starts=st.refs.filter(r=>r.isStart).map(r=>(route?.dispatchMode?C.directionShort(route,r.direction):name(r.direction))+'首站'),ends=st.refs.filter(r=>r.isEnd).map(r=>(route?.dispatchMode?C.directionShort(route,r.direction):name(r.direction))+'终点站'),terminals=[...starts,...ends];
    place(st.point,indexes+' '+(terminals.length?terminals.join(' / ')+' · ':'')+(single?serviceShort(status)+' · ':'')+st.name,14,[[0,-34],[0,34],[0,-58],[0,58],[92,0],[-92,0]],'#20363c');
    return '<g class="overlay-station diagram-station"'+cameraMarkerAttributes('overlay:'+st.refs.map(r=>r.direction+':'+r.index).sort().join(','),Math.min(...st.refs.map(r=>(r.direction==='outbound'?0:10000)+(r.isStart?0:r.index+1))))+(starts.length?' data-official-start="true"':'')+(ends.length?' data-official-end="true"':'')+' data-stop-service="'+status+'" data-shared="'+shared+'" data-station-name="'+esc(st.name)+'" data-station-road="'+esc(st.road)+'"><title>'+esc(indexes+' · '+st.name+diagramAliasNote(st)+' · '+st.road+' · '+serviceLabel(status))+'</title><circle cx="'+x+'" cy="'+y+'" r="14" fill="white" stroke="'+color+'" stroke-width="3"'+(!shared&&st.refs[0].direction==='inbound'?' stroke-dasharray="5 3"':'')+'/>'+(single?serviceRing(x,y,14):'')+(shared?'<circle cx="'+x+'" cy="'+y+'" r="5" fill="'+color+'"/>':'<text x="'+x+'" y="'+y+'" text-anchor="middle" dominant-baseline="middle" font-size="10.5" font-weight="700" fill="'+color+'">'+C.directionShort(route,st.refs[0].direction)+'</text>')+'</g>';
  }).join('');
  const arrowLayers=[];
  const paths=layers.map(l=>{
    const arrows=[];
    const returning=l.direction==='inbound';
    const pieces=l.chunk.segments.map(s=>{
      const points=s.points,end=points[points.length-1];
      let a=points[0],b=points[1],longest=0;
      for(let j=1;j<points.length;j++){const len=Math.hypot(points[j].x-points[j-1].x,points[j].y-points[j-1].y);if(len>longest){a=points[j-1];b=points[j];longest=len}}
      const t=.68,dx=b.x-a.x,dy=b.y-a.y,cx=a.x+dx*t,cy=a.y+dy*t,ux=dx/(longest||1),uy=dy/(longest||1);
      // A short solid patch under the arrow ensures the arrow stays inside
      // the colored dashed return lane rather than falling into a dash gap.
      let patch=returning?'<line x1="'+(cx-ux*9)+'" y1="'+(cy-uy*9)+'" x2="'+(cx+ux*9)+'" y2="'+(cy+uy*9)+'" stroke="'+color+'" stroke-width="8"/>':'';
      arrows.push(inlineArrow(a,b,t,1,13,6,routeId));if(s.roundaboutTurnback)for(const i of [7,14,21])arrows.push(inlineArrow(points[i-1],points[i],.5,1,10,5,routeId));
      if(s.westProfileLeg||(returning&&l.chunk.verifiedWestCurve&&s.from==='外马路'&&s.road==='升平路')||(!returning&&l.chunk.continuousWestLoop&&s.from==='南海横路'&&s.road==='外马路')){
        const ids=points.slice(1).flatMap((p,i)=>s.edgeRoads[i]==='外马路'&&Math.abs(p.x-points[i].x)>1e-6&&Math.abs(p.y-points[i].y)>1e-6?[i]:[]);
        if(ids.length){
          const i=ids[Math.floor(ids.length/2)],p=points[i],q=points[i+1];
          if(returning)patch+='<polyline points="'+pointString(points.slice(Math.max(ids[0],i-1),Math.min(ids.at(-1)+2,i+3)))+'" fill="none" stroke="'+color+'" stroke-width="8" stroke-linejoin="round"/>';
          arrows.push(inlineArrow(p,q,.5,1,Math.min(10,Math.hypot(q.x-p.x,q.y-p.y)+2),6,routeId));
        }
      }
      return '<g class="diagram-segment" data-direction="'+l.direction+'" data-movement="'+esc(s.movement)+'"><title>'+esc(name(l.direction)+' · '+s.from+' → '+s.movement+'进入'+s.road)+'</title><polyline class="route-line" points="'+pointString(points)+'" fill="none" stroke="'+color+'" stroke-width="8" stroke-linejoin="round" stroke-linecap="round"'+(returning?' stroke-dasharray="20 9"':'')+'/>'+patch+(s.intermediate?'<circle cx="'+end.x+'" cy="'+end.y+'" r="4.5" fill="'+color+'" stroke="white" stroke-width="1.5"/>':'')+'</g>';
    }).join('');
    arrowLayers.push('<g class="overlay-direction overlay-arrows" data-direction="'+l.direction+'">'+arrows.join('')+'</g>');
    return '<g class="overlay-direction overlay-lines" data-direction="'+l.direction+'">'+pieces+'</g>';
  }).join('');
  const virtual=layers.map(l=>virtualMarkerSvg(l.chunk,virtuals.filter(v=>v.direction===l.direction),color,place)).join('');
  const roads=displayRoads(layers,[...groups.values()]);
  const roadText=roadLabelSvg(roads.labels,roads.edges,occupied,{x:minX,y:minY,w,h},'overlay-road-label');
  const review=options.review?reviewLocationGraphic(layers,options.locations):{hits:'',markers:''};
  return '<div class="diagram-block" data-overlay="true">'+diagramSvg(w,h,[minX,minY,w,h].join(' '),'去程与回程叠加示意图',paths+(layers.some(l=>l.chunk.aotouProfile)?aotouCrossingSvg(roads.edges,['active'],()=>color):'')+arrowLayers.join('')+review.hits+stations+virtual+labels.join('')+roadText+autoJunctionSvg(layers,options.showAuto??$('diagram-show-auto').checked,options.showConfirmed)+confirmedReviewSvg(layers,options.showConfirmed)+review.markers)+'</div>';
}
function diagramRecordList(model,direction,services,virtuals=[]){
  const markers=(r,side)=>virtuals.filter(v=>v.index===r.index&&v.anchorName===r.station&&v.side===side).map(v=>'<li class="entry-virtual" data-virtual-id="'+esc(v.id)+'"><strong>虚拟站</strong> '+esc(v.name)+'</li>').join('');
  return '<ol class="diagram-detail-list">'+model.records.map(r=>markers(r,'before')+'<li><strong>'+r.index+' · '+esc(r.station)+'</strong>'+(r.isStart?'<span class="official-start-tag" data-official-start="true">首站</span>':'')+(r.isEnd?'<span class="official-end-tag" data-official-end="true">终点站</span>':'')+(singleStop(services[r.index])?'<span class="single-stop-tag" data-stop-service="'+services[r.index]+'">'+esc(serviceLabel(services[r.index]))+'</span>':'')+'<button type="button" class="station-announce small" data-announce-direction="'+direction+'" data-announce-index="'+r.index+'">报站</button><p>所在道路：'+esc(r.road||'未填写')+'</p>'+(r.gapBefore?'<p class="field-note">原资料在本站前省略了站点，未连接。</p>':'')+(r.steps.length?'<p class="step-chain">'+r.steps.map(s=>esc((s.movement||'转向待核对')+'进入'+(s.road||'未填道路'))).join(' → ')+'</p>':'')+'</li>'+markers(r,'after')).join('')+'</ol>';
}
function renderOverlay(r,color){
  const model=D.buildOverlayWithTopology(r,resolvedTopology(r)),a=model.outbound,b=model.inbound,services=D.stopServices(r);
  $('diagram-summary').textContent=C.companyLabel(r)+' · '+(r.number||'当前未编号线路')+' · '+C.periodLabel(r)+(r._diagramVariant?' · '+r._diagramVariant.label:'')+ ' · '+C.directionLabel(r,'outbound')+' '+a.stations+' 站 / '+C.directionLabel(r,'inbound')+' '+b.stations+' 站'+(r.inboundProvisional?'（待校对）':'')+' · '+(a.stepCount+b.stepCount)+' 个行驶步骤'+(a.gaps+b.gaps?' · '+(a.gaps+b.gaps)+' 处断开':'');
  $('diagram-legend').innerHTML=diagramKey((r.dispatchMode?C.directionShort(r,'outbound')+' ':'')+C.directionLabel(r,'outbound')+'（实线）','arrow',color)+diagramKey((r.dispatchMode?C.directionShort(r,'inbound')+' ':'')+C.directionLabel(r,'inbound')+'（虚线）','dashed',color)+diagramKey('公交站点（'+C.directionShort(r,'outbound')+'/'+C.directionShort(r,'inbound')+'序号）','dot',color)+serviceLegend();
  $('diagram-note').textContent=(model.exactReverse?'原路返回：去程、回程共用同一条线和站点，箭头分开显示方向。':'同路同名及已确认的同站异名共用标记；不同站点自动错开。双向行驶步骤分别绘制；相同道路上的重合区段贴合，进出站时不同的弯折及走向保留，不强制原路返回。无共同站点的片段分开放置。')+' 路名的细引线指向对应道路。图示距离、起始方向及交叉位置不代表真实地理；转向缺失处不猜测连接。'+(!a.stations?' '+C.directionLabel(r,'outbound')+'暂无完整站点。':'')+(!b.stations?' '+C.directionLabel(r,'inbound')+'暂无完整站点。':'')+(a.incomplete+b.incomplete?' '+(a.incomplete+b.incomplete)+' 个站点尚缺道路或站名，已列于下方，不推测位置。':'');
  $('diagram-note').textContent+=' '+serviceNote+(r._diagramVariant?' 当前显示独立走向选项，原始站序及道路资料未修改。'+(r._diagramVariant.roundabout?' 金凤坛东的环岛掉头为示意循环，不新增公交站。':' 礐石风景区后左转进入礐石渡口路，再左转南滨路，保留回程轮渡码头。'):'');
  if(model.layers.some(l=>l.chunk.aotouProfile))$('diagram-note').textContent+=' '+aotouCrossingNote;
  if(!model.layers.length)diagramEmpty('暂无可绘制的道路资料。已录站名仍可在下方站点列表查看，并可报站。补录道路与行驶方式后将生成道路示意图。');
  else $('diagram-stage').innerHTML=overlaySvg(model,color,r.id||'draft',services,diagramVirtualRows(r),r);
  $('diagram-details').hidden=!a.records.length&&!b.records.length;
  $('diagram-details').innerHTML='<h3>站点与行驶步骤</h3>'+[['outbound',a],['inbound',b]].map(([k,m])=>'<section class="overlay-detail"><h4>'+esc(C.directionLabel(r,k))+' · '+m.stations+' 站</h4>'+(m.records.length?diagramRecordList(m,k,services[k],diagramVirtualRows(r,k)):'<p class="field-note">暂无完整站点</p>')+'</section>').join('');
}
function networkSvg(components,colors,routeList,serviceByRoute,lightweight=false,routeRecords=new Map(),showRouteBadges=true){
  const map=D.layoutNetworkSchematic(components,diagramRotation.network,showRouteBadges);networkRepairLayout=map;
  const byId=new Map(routeList.map((r,i)=>[r.id,{...r,index:i}]));
  const routeName=id=>{const r=byId.get(id);return r?(r.company?r.company+' · ':'')+r.number+(networkComparing()?' · '+C.periodLabel(r):'')+(r.variant?' · '+r.variant:''):id};
  const content=map.groups.map((c,index)=>{
    const occupied=[],labels=[],laneArrows=[],fastLines=new Map(),fastArrows=new Map(),fastBadgeCircles=new Map();
    const collect=(map,key,meta,path)=>{if(!map.has(key))map.set(key,{...meta,paths:[]});map.get(key).paths.push(path)};
    const pathCommand=points=>'M '+points.map(p=>p.x.toFixed(3)+' '+p.y.toFixed(3)).join(' L ');
    function place(p,value,size,choices,color,required,kind){
      if(lightweight)return false;
      const w=Math.min(Array.from(value).length,16)*size+10,h=size+6;
      let best=null;
      for(const [dx,dy] of choices){
        const x=p.x+dx,y=p.y+dy,box={x:x-w/2,y:y-h/2,w,h};
        const outside=box.x<2||box.y<2||box.x+w>map.width-2||box.y+h>map.height-2;
        const count=outside?100:occupied.filter(b=>box.x<b.x+b.w&&box.x+box.w>b.x&&box.y<b.y+b.h&&box.y+box.h>b.y).length;
        if(!best||count<best.count)best={x,y,box,count};
        if(!count)break;
      }
      if(!best||!required&&best.count)return;
      occupied.push(best.box);labels.push('<g class="'+kind+'">'+lineText(best.x,best.y,value,size,color)+'</g>');return true;
    }
    const radius=s=>new Set(s.refs.map(r=>r.routeId)).size>1?10:6.5;
    const oneWayRefs=s=>[...new Map(s.refs.map(ref=>[ref.routeId,{routeId:ref.routeId,status:serviceByRoute.get(ref.routeId)?.[ref.direction]?.[ref.index]}]).filter(([,v])=>singleStop(v.status))).values()];
    const markerPoints=new Map(),markerSlots=[];
    for(const st of c.stations){
      const p=st.point,r=radius(st)+(oneWayRefs(st).length?6:2),n=showRouteBadges?new Set(st.refs.map(ref=>ref.routeId)).size:0,
        half=Math.max(r,Math.min(n,7)*14),bottom=n?r+36+Math.max(0,Math.ceil(n/7)-1)*28:r+4,
        free=q=>q.x-half>=c.bounds.x&&q.x+half<=c.bounds.x+c.bounds.width&&q.y-r-20>=c.bounds.y&&q.y+bottom<=c.bounds.y+c.bounds.height&&markerSlots.every(m=>Math.hypot(m.p.x-q.x,m.p.y-q.y)>=r+m.r+5);
      let chosen=p;
      if(c.overlay&&!free(p)){
        search:for(const distance of [26,34,44,58,74,94,118])for(let k=0;k<16;k++){
          const angle=k*Math.PI/8,q={x:p.x+distance*Math.cos(angle),y:p.y+distance*Math.sin(angle)};
          if(free(q)){chosen=q;break search}
        }
      }
      markerPoints.set(st,chosen);markerSlots.push({p:chosen,r});
    }
    const badgeIds=s=>[...new Set(s.refs.map(r=>r.routeId))].sort((a,b)=>String(byId.get(a)?.number||a).localeCompare(String(byId.get(b)?.number||b),'zh-CN',{numeric:true})||(byId.get(a)?.index??0)-(byId.get(b)?.index??0));
    const badgeTop=s=>radius(s)+(s.alignmentConflict||oneWayRefs(s).length?10:5)+15;
    const badgeLayout=s=>{
      if(!showRouteBadges)return [];
      const p=markerPoints.get(s),ids=badgeIds(s),rows=[];
      for(let offset=0;offset<ids.length;offset+=7){
        const row=ids.slice(offset,offset+7),y=p.y+badgeTop(s)+Math.floor(offset/7)*28;
        rows.push(row.map((id,j)=>({id,x:p.x+(j-(row.length-1)/2)*28,y})));
      }
      return rows;
    };
    const badges=s=>showRouteBadges?'<g class="network-stop-routes" aria-label="停靠线路">'+badgeLayout(s).flat().map(({id,x,y})=>{
      const info=byId.get(id),value=String(info?.number||id),color=colors.get(id)||'#176d73',size=value.length<=2?12:value.length===3?10:8.5;
      const attrs=' data-route-id="'+esc(id)+'" data-route-number="'+esc(value)+'"',textAttrs=' x="'+x+'" y="'+y+'" text-anchor="middle" dominant-baseline="middle" fill="'+color+'" font-size="'+size+'" font-weight="700"';
      if(lightweight){
        collect(fastBadgeCircles,id,{color},'M '+(x-12)+' '+y+' a 12 12 0 1 0 24 0 a 12 12 0 1 0 -24 0 Z');
        return '<text class="network-stop-route"'+attrs+textAttrs+'>'+esc(value)+'</text>';
      }
      return '<g class="network-stop-route"'+attrs+'><title>'+esc(routeName(id)+(info?.period?' · '+info.period:''))+'</title><circle cx="'+x+'" cy="'+y+'" r="12" fill="#fff" stroke="'+color+'" stroke-width="2"/><text'+textAttrs+'>'+esc(value)+'</text></g>';
    }).join('')+'</g>':'';
    if(!lightweight)for(const s of c.stations){const r=radius(s)+(oneWayRefs(s).length?7:3),p=markerPoints.get(s);occupied.push({x:p.x-r,y:p.y-r,w:2*r,h:2*r});for(const row of badgeLayout(s))if(row.length)occupied.push({x:row[0].x-13,y:row[0].y-13,w:row.length*28-2,h:26})}
    const edges=(c.overlay?D.overlayDisplayEdges(c.edges):c.edges).map((e,i)=>{
      const {a,b}=e,dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);if(len<1e-7)return '';
      const ux=dx/len,uy=dy/len,lanes=[...e.lanes].sort((a,b)=>byId.get(a.routeId).index-byId.get(b.routeId).index);
      const spacing=lanes.length<=1?9:Math.min(9,48/(lanes.length-1)),stroke=Math.max(.8,Math.min(7.5,spacing*.79));
      const taper=Math.min(14,len*.22);
      const laneMarkup=lanes.map((l,j)=>{
        const offset=(j-(lanes.length-1)/2)*spacing,ox=-uy*offset,oy=ux*offset;
        // Fan out between shared endpoints, then converge at the same station
        // or corner. The centerline is unchanged and no route color hides
        // another for the length of a common section.
        const start={x:a.x+ux*taper+ox,y:a.y+uy*taper+oy},end={x:b.x-ux*taper+ox,y:b.y-uy*taper+oy};
        const points=lanes.length===1?[a,b]:[a,start,end,b],color=colors.get(l.routeId)||'#176d73';
        const directions=l.directions,arrowA=lanes.length===1?a:start,arrowB=lanes.length===1?b:end,available=Math.hypot(arrowB.x-arrowA.x,arrowB.y-arrowA.y);
        const arrow=directions.map((d,k)=>{
          if(available<12)return '';
          const t=directions.length===1?.5:d===1?.66:.34,al=Math.min(13,available/(directions.length===1?2:3.2)),aw=Math.min(6,stroke*.82);
          if(lightweight){const tri=D.arrowPoints(arrowA,arrowB,t,d,al,aw);if(tri.length)collect(fastArrows,l.routeId,{routeId:l.routeId},pathCommand(tri)+' Z');return ''}
          return inlineArrow(arrowA,arrowB,t,d,al,aw,l.routeId);
        }).join('');
        if(lightweight){collect(fastLines,JSON.stringify([l.routeId,stroke]),{routeId:l.routeId,color,stroke},pathCommand(points));return ''}
        const description=[...new Set(l.refs.map(r=>(r.direction==='outbound'?'去程':'回程')+' · '+r.road))].join('；');
        laneArrows.push('<g class="network-route-arrows" data-route-id="'+esc(l.routeId)+'">'+arrow+'</g>');
        return '<g class="network-route-lane" data-route-id="'+esc(l.routeId)+'" data-directions="'+directions.join(',')+'"><title>'+esc(routeName(l.routeId)+' · '+description)+'</title><polyline class="route-line" points="'+pointString(points)+'" fill="none" stroke="'+color+'" stroke-width="'+stroke+'" stroke-linecap="round" stroke-linejoin="round"/></g>';
      }).join('');
      return lightweight?'':'<g class="network-corridor" data-lane-count="'+(e.verifiedLaneCount??lanes.length)+'" data-display-lane-count="'+lanes.length+'"'+(e.visualCoincidence?' data-visual-coincidence="true"':'')+' data-road="'+esc(e.road)+'">'+laneMarkup+'</g>';
    }).join('');
    // In overview mode batch the same route/stroke into disjoint SVG
    // subpaths. Every centerline, lane offset and travel arrow is retained.
    const lines=lightweight?[...fastLines.values()].map(g=>'<path class="route-line network-fast-lane" data-route-id="'+esc(g.routeId)+'" d="'+g.paths.join(' ')+'" fill="none" stroke="'+g.color+'" stroke-width="'+g.stroke+'" stroke-linecap="round" stroke-linejoin="round"/>').join(''):edges;
    const arrows=lightweight?[...fastArrows.values()].map(g=>'<path class="network-fast-arrows" data-route-id="'+esc(g.routeId)+'" d="'+g.paths.join(' ')+'" fill="#fff" stroke="none" aria-hidden="true"/>').join(''):laneArrows.join('');
    const stations=c.stations.map(s=>{
      const p=markerPoints.get(s),{x,y}=p,ids=[...new Set(s.refs.map(r=>r.routeId))],shared=ids.length>1,r=radius(s),single=oneWayRefs(s),status=single.length===0?'none':ids.length===1?single[0].status:'route-specific';
      const prefix=single.length?(ids.length===1?serviceShort(status):'线路单向')+' · ':'';
      const stationLabel=(s.alignmentConflict?'未叠合 · ':'')+prefix+s.name;
      if(lightweight)labels.push('<text class="network-station-label" x="'+x+'" y="'+(y-r-16)+'" text-anchor="middle" dominant-baseline="middle" font-size="13" font-weight="600" fill="#20363c" stroke="#f7fafb" stroke-width="4" paint-order="stroke">'+esc(shortText(s.name))+'</text>');
      else place(p,stationLabel,13,[[0,-24],[0,-42],[0,-58],[83,-18],[-83,-18],[83,0],[-83,0],[0,58]],'#20363c',true,'network-station-label');
      const refs=s.refs.map(ref=>routeName(ref.routeId)+' '+(ref.direction==='outbound'?'去':'回')+ref.index+(ref.sourceName?'（'+ref.sourceName+'）':'')+(ref.isStart?'（首站）':'')+(ref.isEnd?'（终点站）':'')).join('；');
      const offset=Math.hypot(x-s.point.x,y-s.point.y)>1e-7,leader=offset?'<line class="network-station-leader" x1="'+s.point.x+'" y1="'+s.point.y+'" x2="'+x+'" y2="'+y+'" stroke="#71898d" stroke-width="1.6" stroke-dasharray="3 3" pointer-events="none"/>':'';
      return leader+'<g class="network-station diagram-station"'+cameraMarkerAttributes('network:'+s.refs.map(r=>r.routeId+':'+r.direction+':'+r.index).sort().join(','))+(s.alignmentConflict?' data-alignment-conflict="true"':'')+' data-anchor-x="'+s.point.x+'" data-anchor-y="'+s.point.y+'" data-stop-service="'+status+'" data-station-name="'+esc(s.name)+'" data-station-road="'+esc(s.road)+'" data-route-count="'+ids.length+'"><title>'+esc(s.name+diagramAliasNote(s)+' · '+s.road+' · '+refs+(s.alignmentConflict?'；共同站点暂无法在不改变单线路图形状的情况下无冲突叠合':'')+(offset?'；短引线标明该站的示意图锚点':'')+(single.length?'；单向停靠：'+single.map(v=>routeName(v.routeId)+' '+serviceLabel(v.status)).join('；'):''))+'</title><circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="white" stroke="'+(shared?'#263b45':colors.get(ids[0])||'#176d73')+'" stroke-width="'+(shared?3:2.5)+'"/>'+(single.length?serviceRing(x,y,r):'')+(s.alignmentConflict?'<circle class="network-conflict-ring" cx="'+x+'" cy="'+y+'" r="'+(r+6)+'" stroke="#7953a5" stroke-width="2.5" fill="none" stroke-dasharray="4 3" pointer-events="none"/>':'')+(shared?'<circle cx="'+x+'" cy="'+y+'" r="3.4" fill="#263b45"/>':'')+badges(s)+'</g>';
    }).join('');
    const badgeCircles=[...fastBadgeCircles.values()].map(g=>'<path class="network-fast-badge-circles" d="'+g.paths.join(' ')+'" fill="#fff" stroke="'+g.color+'" stroke-width="2" pointer-events="none"/>').join('');
    const virtual=(c.layers||[]).map(l=>virtualMarkerSvg(l.chunk,diagramVirtualRows(routeRecords.get(l.routeId)||{id:l.routeId},l.direction),colors.get(l.routeId)||'#176d73',place)).join('');
    const roadText=lightweight?'':roadLabelSvg(c.labels,c.edges,occupied,{x:c.bounds.x,y:c.bounds.y,w:c.bounds.width,h:c.bounds.height},'network-road-label');
    const junctionPoints=new Map(),defs=new Map(C.projectTopology(project).junctions.map(j=>[j.id,j]));
    if($('network-show-junctions').checked||networkRepairActive)for(const l of c.layers||[])for(const s of l.chunk.segments)for(const j of s.confirmedJunctions||[]){
      const p=s.points[j.vertex],k=j.id+':'+Math.round(p.x*1e5)+','+Math.round(p.y*1e5);if(!junctionPoints.has(k))junctionPoints.set(k,{id:j.id,p});
    }
    const autoMarkup=autoJunctionSvg(c.layers||[],$('network-show-auto').checked||networkRepairActive&&routeList.length<=12,networkRepairActive);
    const junctionMarkup=[...junctionPoints.values()].map(({id,p})=>'<g class="network-junction" data-junction-id="'+esc(id)+'" aria-label="'+esc(defs.get(id)?.name||'已确认路口')+'"><title>'+esc((defs.get(id)?.name||'已确认路口')+' · 点击编辑')+'</title><rect x="'+(p.x-8)+'" y="'+(p.y-8)+'" width="16" height="16" transform="rotate(45 '+p.x+' '+p.y+')" fill="rgba(255,255,255,.65)" stroke="#82559e" stroke-width="2" cursor="pointer"/></g>').join('');
    return '<g class="network-fragment" data-fragment="'+index+'" data-grid="'+Boolean(c.grid)+'">'+lines+aotouCrossingSvg(c.edges,(c.layers||[]).filter(l=>l.chunk.aotouProfile).map(l=>l.routeId),id=>colors.get(id)||'#176d73',7.11)+arrows+badgeCircles+stations+virtual+labels.join('')+roadText+junctionMarkup+autoMarkup+'</g>';
  }).join('');
  return '<div class="diagram-block" data-network-schematic="true">'+diagramSvg(map.width,map.height,'0 0 '+map.width+' '+map.height,'全网线路示意图',content+'<g data-repair-highlight pointer-events="none"></g>')+'</div>';
}
function canvasSize(){const el=$('diagram-canvas');return {width:el.clientWidth,height:el.clientHeight}}
function stageSize(){const el=$('diagram-stage');return {width:el.offsetWidth,height:el.offsetHeight}}
function hasDiagram(){return !!$('diagram-stage').querySelector('svg[data-base-width]')}
function canvasPoint(clientX,clientY){
  const el=$('diagram-canvas'),r=el.getBoundingClientRect();
  return {x:clientX-r.left-el.clientLeft,y:clientY-r.top-el.clientTop};
}
function stationStagePoint(marker){
  const stage=$('diagram-stage'),r=stage.getBoundingClientRect(),size=stageSize(),circle=marker?.querySelector('circle');
  if(!circle||!r.width||!r.height||!size.width||!size.height)return null;
  const b=circle.getBoundingClientRect();
  // The stage's CSS scale may still be the previous render's scale.
  return {x:(b.left+b.width/2-r.left)*size.width/r.width,y:(b.top+b.height/2-r.top)*size.height/r.height};
}
function firstDiagramStation(){
  let first=null,rank=Infinity;
  for(const marker of $('diagram-stage').querySelectorAll('[data-camera-rank]')){
    const n=Number(marker.dataset.cameraRank);
    if(n<rank){rank=n;first=marker}
  }
  return stationStagePoint(first);
}
function visibleDiagramAnchor(){
  if(!hasDiagram())return null;
  const v=canvasSize(),center={x:v.width/2,y:v.height/2};
  let best=null;
  for(const marker of $('diagram-stage').querySelectorAll('[data-camera-key]')){
    const circle=marker.querySelector('circle');if(!circle)continue;
    const r=circle.getBoundingClientRect(),p=canvasPoint(r.left+r.width/2,r.top+r.height/2);
    if(p.x<0||p.x>v.width||p.y<0||p.y>v.height)continue;
    const distance=(p.x-center.x)**2+(p.y-center.y)**2;
    if(!best||distance<best.distance)best={key:marker.dataset.cameraKey,point:p,distance};
  }
  return best;
}
function applyDiagramCamera(){
  const stage=$('diagram-stage'),canvas=$('diagram-canvas');
  $('diagram-scale').textContent=(Math.round(diagramZoom*1000)/10)+'%';
  // Never combine the explicit camera with a browser-created scroll offset.
  if(canvas.scrollLeft)canvas.scrollLeft=0;if(canvas.scrollTop)canvas.scrollTop=0;
  if(!hasDiagram()){stage.style.transform='none';return}
  const size=canvasSize(),content=stageSize();
  if(!size.width||!size.height||!content.width||!content.height)return;
  if(networkRepairActive&&networkAimActive){if(networkAimViewport){diagramPan.x+=(size.width-networkAimViewport.width)/2;diagramPan.y+=(size.height-networkAimViewport.height)/2}networkAimViewport=size}
  const c=networkRepairActive&&networkAimActive?{zoom:diagramZoom,x:Math.max(size.width/2-content.width*diagramZoom,Math.min(size.width/2,diagramPan.x)),y:Math.max(size.height/2-content.height*diagramZoom,Math.min(size.height/2,diagramPan.y))}:D.clampCamera({zoom:diagramZoom,...diagramPan},size,content);
  diagramPan={x:c.x,y:c.y};
  stage.style.transform='translate3d('+c.x+'px,'+c.y+'px,0) scale('+c.zoom+')';
  if(networkRepairActive&&networkAimActive)networkAimSchedule();
}
function setDiagramZoom(n,anchor){
  if(!hasDiagram())return;
  diagramAutoCamera=null;
  const v=canvasSize(),at=anchor||{x:v.width/2,y:v.height/2};
  const cam=D.zoomCamera({zoom:diagramZoom,...diagramPan},n,at);
  diagramZoom=cam.zoom;diagramPan={x:cam.x,y:cam.y};
  applyDiagramCamera();
}
function panDiagram(dx,dy){
  if(!hasDiagram())return;
  diagramAutoCamera=null;
  diagramPan.x+=dx;diagramPan.y+=dy;applyDiagramCamera();
}
// Initial framing is independent of free-pan clamping. Keep a compact map
// centered and bring the selected first station into view on a long route.
function initialDiagramCamera(viewport,content,zoom=1,focus=null){
  zoom=Math.max(D.MIN_ZOOM,Math.min(D.MAX_ZOOM,Number.isFinite(zoom)?zoom:1));
  const axis=(frame,size,target)=>{
    const scaled=size*zoom;
    if(scaled<=frame)return (frame-scaled)/2;
    const center=Number.isFinite(target)?target*zoom:scaled/2;
    const padding=Math.min(12,frame/4);
    return Math.max(frame-scaled-padding,Math.min(padding,frame/2-center));
  };
  return {zoom,x:axis(viewport.width,content.width,focus?.x),y:axis(viewport.height,content.height,focus?.y)};
}
function updateAutomaticCamera(){
  if(!diagramAutoCamera)return applyDiagramCamera();
  if(!hasDiagram()){diagramZoom=1;diagramPan={x:0,y:0};return applyDiagramCamera()}
  const v=canvasSize(),s=stageSize();
  // If the drawing section has not acquired its final size, leave the camera
  // intent active. The resize observer will position it once visible.
  if(!v.width||!v.height||!s.width||!s.height)return;
  const widthFit=Math.max(1,v.width-24)/s.width,heightFit=Math.max(1,v.height-24)/s.height;
  const zoom=diagramAutoCamera.mode==='fit'?Math.min(1,diagramMode==='network'?Math.min(widthFit,heightFit):widthFit):diagramAutoCamera.zoom;
  const c=initialDiagramCamera(v,s,zoom,diagramMode==='line'?firstDiagramStation():null);
  diagramZoom=c.zoom;diagramPan={x:c.x,y:c.y};applyDiagramCamera();
}
function resetDiagramCamera(zoom=1,mode='start'){
  diagramAutoCamera={mode,zoom};updateAutomaticCamera();
}
function fitDiagram(){
  if(hasDiagram())resetDiagramCamera(1,'fit');
}
function restoreDiagramAnchor(anchor){
  const marker=anchor&&[...$('diagram-stage').querySelectorAll('[data-camera-key]')].find(m=>m.dataset.cameraKey===anchor.key);
  const p=stationStagePoint(marker);
  if(!p){resetDiagramCamera(diagramZoom,diagramMode==='network'?'fit':'start');return}
  diagramPan={x:anchor.point.x-p.x*diagramZoom,y:anchor.point.y-p.y*diagramZoom};
  applyDiagramCamera();
}
function bindDiagramGestures(){
  const canvas=$('diagram-canvas'),points=new Map();
  const middle=ps=>ps.length>1?{x:(ps[0].x+ps[1].x)/2,y:(ps[0].y+ps[1].y)/2,d:Math.hypot(ps[0].x-ps[1].x,ps[0].y-ps[1].y)}:ps[0];
  let gestureScale=null,tap=null;
  // Chromium/Edge expose trackpad pinch as ctrl+wheel. Plain two-finger
  // wheel events carry horizontal/vertical deltas, including momentum.
  canvas.addEventListener('wheel',e=>{
    if(!hasDiagram())return;
    e.preventDefault();
    const multiplier=e.deltaMode===1?16:e.deltaMode===2?canvas.clientHeight:1;
    const dx=e.deltaX*multiplier,dy=e.deltaY*multiplier;
    if(e.ctrlKey||e.metaKey){
      if(gestureScale===null)setDiagramZoom(diagramZoom*Math.exp(Math.max(-2,Math.min(2,-dy*.008))),canvasPoint(e.clientX,e.clientY));
    }else if(e.shiftKey&&!dx)panDiagram(-dy,0);
    else panDiagram(-dx,-dy);
  },{passive:false});
  // Safari exposes a distinct gesture event on some trackpads.
  canvas.addEventListener('gesturestart',e=>{if(!hasDiagram())return;e.preventDefault();gestureScale=e.scale||1},{passive:false});
  canvas.addEventListener('gesturechange',e=>{
    if(!hasDiagram()||gestureScale===null)return;
    e.preventDefault();
    const scale=e.scale||1,at=Number.isFinite(e.clientX)&&Number.isFinite(e.clientY)?canvasPoint(e.clientX,e.clientY):undefined;
    setDiagramZoom(diagramZoom*scale/gestureScale,at);gestureScale=scale;
  },{passive:false});
  canvas.addEventListener('gestureend',e=>{if(gestureScale!==null)e.preventDefault();gestureScale=null},{passive:false});
  // Mouse drag or one-finger touch drag; two touchscreen contacts pinch
  // and pan together around their moving midpoint.
  canvas.addEventListener('pointerdown',e=>{
    if(!hasDiagram()||(e.pointerType!=='touch'&&e.button!==0))return;
    e.preventDefault();canvas.focus({preventScroll:true});
    if(points.size===0)tap={id:e.pointerId,x:e.clientX,y:e.clientY};else tap=null;
    points.set(e.pointerId,canvasPoint(e.clientX,e.clientY));
    try{canvas.setPointerCapture(e.pointerId)}catch(_){}
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove',e=>{
    if(!points.has(e.pointerId))return;
    if(!hasDiagram()){points.clear();canvas.classList.remove('dragging');return}
    if(tap&&Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>8)tap=null;
    const before=middle([...points.values()]);
    points.set(e.pointerId,canvasPoint(e.clientX,e.clientY));
    const after=middle([...points.values()]);
    e.preventDefault();
    if(before.d>0&&after.d>0)setDiagramZoom(diagramZoom*after.d/before.d,before);
    panDiagram(after.x-before.x,after.y-before.y);
  });
  const release=e=>{
    if(e.type==='pointerup'&&tap?.id===e.pointerId&&(view==='network'||view==='diagram')&&Math.hypot(e.clientX-tap.x,e.clientY-tap.y)<=8){
      const target=document.elementFromPoint(e.clientX,e.clientY);if(view==='network'&&networkRepairActive){if(networkAimActive)networkAimTap(e);else repairPickCanvas(e,target);tap=null;points.delete(e.pointerId);if(!points.size)canvas.classList.remove('dragging');return}
      const junction=target?.closest('.network-junction'),auto=target?.closest('.auto-junction-marker');
      if(auto&&canvas.contains(auto)){const j=resolvedTopology().automatic.find(x=>x.id===auto.dataset.autoJunctionId);if(j){setView('topology');$('topology-period').value=j.period;renderTopologyLists();openAutoJunction(j.id)}}
      if(junction&&canvas.contains(junction)){
        const j=C.projectTopology(project).junctions.find(x=>x.id===junction.dataset.junctionId);
        if(j){setView('topology');$('topology-period').value=j.period;renderTopologyLists();openJunction(j.id)}
      }
      const marker=target?.closest('.network-station');
      if(marker&&canvas.contains(marker)){const info=$('network-station-info');info.textContent=marker.querySelector('title')?.textContent||marker.dataset.stationName;info.hidden=false}
    }
    if(tap?.id===e.pointerId)tap=null;
    points.delete(e.pointerId);if(!points.size)canvas.classList.remove('dragging');
  };
  for(const ev of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(ev,release);
  canvas.addEventListener('keydown',e=>{
    if(!hasDiagram())return;
    const shifts={ArrowLeft:[40,0],ArrowRight:[-40,0],ArrowUp:[0,40],ArrowDown:[0,-40]};
    if(shifts[e.key]){e.preventDefault();panDiagram(...shifts[e.key])}
    else if(e.key==='+'||e.key==='='){e.preventDefault();setDiagramZoom(diagramZoom*1.25)}
    else if(e.key==='-'){e.preventDefault();setDiagramZoom(diagramZoom/1.25)}
  });
  const resize=()=>{if(view==='diagram'||view==='network')updateAutomaticCamera()};
  window.addEventListener('resize',resize);
  if(typeof ResizeObserver==='function')new ResizeObserver(resize).observe(canvas);
}
function diagramEmpty(s){$('diagram-stage').innerHTML='<div class="diagram-empty">'+esc(s)+'</div>'}
function networkScopeRoutes(){return C.selectNetworkVersions(project.routes,$('network-period').value)}
function refreshNetworkCompanySelect(){
  const select=$('network-company'),previous=select.value;
  select.innerHTML=option('all','全部公司')+C.groupCompanies(networkScopeRoutes()).map(g=>option('company:'+g.key,g.label)).join('');
  if([...select.options].some(o=>o.value===previous))select.value=previous;
}
function networkScopeLabel(){return $('network-period').selectedOptions[0]?.textContent||'未标注时期'}
function networkComparing(){return $('network-period').value.startsWith('compare-')}
function networkCandidates(){
  const only=$('network-selected-only').checked,scoped=networkScopeRoutes();
  const rs=only?scoped.filter(r=>networkChosen.has(r.id)):C.filterCompanies(scoped,companySelection('network-company'));
  const query=$('network-search').value.trim().toLowerCase();
  return rs.filter(r=>!query||[r.number,r.start,r.end,C.companyLabel(r),C.periodLabel(r)].join(' ').toLowerCase().includes(query));
}
function networkAppliedRoutes(){const ids=new Set(networkApplied);return networkScopeRoutes().filter(r=>ids.has(r.id)).map(r=>D.applyRouteVariant(r,networkAppliedVariants.get(r.id)||'original'))}
// Keep independent selections for each exact period and each explicit comparison mode.
// Never retain an already-drawn map from a different scope.
function syncNetworkScope(){
  const scope=$('network-period').value;
  if(scope!==networkScope){
    const previous=networkScope;
    networkScope=scope;
    refreshNetworkCompanySelect();
    if(!networkSelections.has(scope))networkSelections.set(scope,new Set());
    networkChosen=networkSelections.get(scope);
    if(previous!==null){
      if(networkRepairActive)repairToggle(false);
      stopNetworkJob();networkApplied=[];networkAppliedVariants=new Map();
      networkModel=null;networkModelKey=null;networkFailedKey=null;networkError='';
      $('network-station-info').hidden=true;$('network-picker').open=true;
    }
  }
  const ids=new Set(networkScopeRoutes().map(r=>r.id));
  for(const id of networkChosen)if(!ids.has(id))networkChosen.delete(id);
  networkApplied=networkApplied.filter(id=>ids.has(id));
  for(const id of networkAppliedVariants.keys())if(!ids.has(id))networkAppliedVariants.delete(id);
}
function updateNetworkPickerStatus(){
  const candidates=networkCandidates(),visible=candidates.filter(r=>networkChosen.has(r.id)).length,n=networkChosen.size;
  const applied=networkApplied.length,changed=applied!==n||networkApplied.some(id=>!networkChosen.has(id)||selectedVariant(project.routes.find(r=>r.id===id)||{})!==(networkAppliedVariants.get(id)||'original'));
  $('network-picker-summary').textContent='选择显示线路 · 已选 '+n+' 条';
  $('network-select-all').disabled=!candidates.length||visible===candidates.length;
  $('network-clear').disabled=!n;
  $('network-apply').textContent=n?'绘制选中 '+n+' 条线路':'清空线路图';
  $('network-apply').disabled=(!n&&!applied)||(!!networkJob&&!changed);
  $('network-cancel').disabled=!networkJob;
  let status=networkJob?'正在后台计算 '+networkJob.count+' 条线路（'+Math.floor((Date.now()-networkJob.started)/1000)+' 秒），可继续操作或取消。':networkError||(!applied?'请选择需要显示的线路，再点击绘制。':'已应用 '+applied+' 条线路。');
  if(changed)status+=' 选择尚未应用。';
  if(n>visible)status+=' '+(n-visible)+' 条本时期/比较模式内的已选线路不在当前筛选结果中。';
  if(networkComparing())status+=' 当前为跨时期比较模式。';
  $('network-status').textContent=status;
}
function refreshNetworkPicker(){
  syncNetworkScope();
  const list=$('network-route-list'),top=list.scrollTop,rs=networkCandidates();
  list.innerHTML=rs.length?rs.map(r=>'<label class="network-route-choice"><input type="checkbox" data-network-id="'+esc(r.id)+'" '+(networkChosen.has(r.id)?'checked':'')+'><span class="network-route-number">'+esc(r.number||'未编号')+'</span><span class="network-route-description"><span>'+esc((r.start||'起始站')+' → '+(r.end||'终点站'))+'</span><small>'+esc(C.companyLabel(r)+' · '+C.periodLabel(r))+'</small></span></label>').join(''):'<p class="field-note network-no-results">没有符合条件的线路。</p>';
  list.scrollTop=top;refreshNetworkVariants();updateNetworkPickerStatus();
}
function stopNetworkJob(){
  const job=networkJob;networkJob=null;
  if(job){job.worker?.terminate();clearTimeout(job.timer);clearInterval(job.progress)}
}
function setNetworkComponents(model){
  $('network-component').innerHTML=option('all','全网范围')+model.components.map((c,i)=>option(String(i),'片段 '+(i+1)+' · '+c.stations.length+' 站 · '+c.routeIds.length+' 线')).join('');
  $('network-component').disabled=!model.components.length;
}
function beginNetworkBuild(rs,key,topology){
  stopNetworkJob();networkError='';networkFailedKey=null;
  const job={key,count:rs.length,started:Date.now(),worker:null,timer:null,progress:null};networkJob=job;
  const current=()=>networkJob===job;
  function complete(model,error){
    if(!current())return;
    stopNetworkJob();
    if(error){networkFailedKey=key;networkError='绘制未完成：'+error;}
    else{networkModel=model;networkModelKey=key;networkError='';networkFailedKey=null;setNetworkComponents(model)}
    updateNetworkPickerStatus();
    if(view==='network')renderDiagram({rebuild:false,keepZoom:true,reframe:true});
  }
  function fallback(){
    if(!current())return;
    job.worker?.terminate();job.worker=null;clearTimeout(job.timer);
    job.timer=setTimeout(()=>{
      if(!current())return;
      if(rs.length>3){complete(null,'此浏览器无法启动后台计算，请刷新页面重试或减少至 3 条线路。');return}
      try{complete(D.buildOverlayNetworkSchematic(rs,topology),null)}catch(e){complete(null,e.message||'无法计算线路图')}
    },0);
  }
  job.progress=setInterval(()=>{if(current())updateNetworkPickerStatus()},1000);
  try{
    const worker=new Worker('network-worker.js?v=10.5.47');job.worker=worker;
    worker.onmessage=e=>{if(!current())return;if(e.data?.ok)complete(e.data.model,null);else complete(null,e.data?.error||'无法计算线路图')};
    worker.onerror=e=>{e.preventDefault?.();fallback()};
    worker.onmessageerror=fallback;
    worker.postMessage({routes:rs,topology:{junctions:topology.junctions,separations:topology.separations,automatic:topology.automatic,through:topology.through}});
  }catch(e){fallback()}
  updateNetworkPickerStatus();
}
function applyNetworkSelection(){
  if(networkRepairActive)repairToggle(false);
  syncNetworkScope();const selected=networkScopeRoutes().filter(r=>networkChosen.has(r.id));
  stopNetworkJob();networkApplied=selected.map(r=>r.id);networkAppliedVariants=new Map(selected.map(r=>[r.id,selectedVariant(r)]));
  networkFailedKey=null;networkError='';$('network-station-info').hidden=true;
  if(networkApplied.length)$('network-picker').open=false;
  else{networkModel=null;networkModelKey=null;}
  renderDiagram({keepZoom:true,reframe:true});
}
function cancelNetworkBuild(){
  if(!networkJob)return;
  networkFailedKey=networkJob.key;stopNetworkJob();networkError='已取消计算。可调整选择后重新绘制。';
  $('network-picker').open=true;renderDiagram({rebuild:false,keepZoom:true});
}
function refreshDiagramSelectors(){
  const old=$('diagram-route').value;
  $('diagram-route').innerHTML=option('draft','当前草稿 · '+routeText(draft))+companyRouteOptions(project.routes);
  if([...$('diagram-route').options].some(o=>o.value===old))$('diagram-route').value=old;
  if(diagramMode==='network'){
    refreshNetworkPeriodSelect();refreshNetworkCompanySelect();refreshNetworkPicker();
  }
}
function renderLineDiagram(){
  const base=currentDiagramBase();refreshLineVariant(base);const r=D.applyRouteVariant(base,selectedVariant(base));lineDisplayRoute=r;
  for(const o of $('diagram-direction').options){if(o.value==='outbound'||o.value==='inbound')o.textContent=C.directionLabel(r,o.value);else if(o.value==='both')o.textContent=r.dispatchMode==='dual-loop'||r.dispatchMode==='bidirectional'?'两个方向一起显示':'去程＋回程（叠加）'}
  const key=$('diagram-direction').value,colors=sharedRouteColors(),color=colors.byId.get(r.id)||colors.draftColor;
  if(key==='both'){renderOverlay(r,color);return}
  const overlay=D.buildOverlayWithTopology(r,resolvedTopology(r)),hasConfirmed=overlay.layers.some(l=>l.chunk.segments.some(s=>s.confirmedJunctions?.length||$('diagram-show-auto').checked&&s.autoJunctions?.length));
  const model=hasConfirmed?{...overlay[key],chunks:overlay.layers.filter(l=>l.direction===key).map(l=>l.chunk)}:D.buildSingleRoute(r[key],r,key),services=D.stopServices(r)[key];
  $('diagram-summary').textContent=C.companyLabel(r)+' · '+(r.number||'当前未编号线路')+' · '+C.periodLabel(r)+(r._diagramVariant?' · '+r._diagramVariant.label:'')+' · '+C.directionLabel(r,key)+' · '+model.stations+' 个已填写站点 · '+model.stepCount+' 个行驶步骤'+(model.gaps?' · '+model.gaps+' 处断开':'')+(model.incomplete?' · '+model.incomplete+' 个待补道路或站名的站点':'');
  $('diagram-legend').innerHTML=diagramKey((r.number||'当前线路')+' · 行驶方向','arrow',color)+diagramKey('公交站点','dot',color)+diagramKey('途中道路连接点','dot',color)+serviceLegend();
  $('diagram-note').textContent='不同站点自动错开；路名的细引线指向对应道路。图中起始方向为示意方向，距离不按比例。未明确的转向会断开显示，不推断实际路口；线段相交也不代表实际道路相交。';
  $('diagram-note').textContent+=' '+serviceNote+(r._diagramVariant?' 当前显示独立走向选项，原始站序及道路资料未修改。'+(r._diagramVariant.roundabout?' 金凤坛东的环岛掉头为示意循环，不新增公交站。':' 礐石风景区后左转进入礐石渡口路，再左转南滨路，保留回程轮渡码头。'):'');
  if(model.chunks.some(c=>c.aotouProfile))$('diagram-note').textContent+=' '+aotouCrossingNote;
  if(!model.chunks.length)diagramEmpty('该方向暂无可绘制的道路资料。已录站名仍显示在下方，补录道路与行驶方式后可绘图。');
  else $('diagram-stage').innerHTML=model.chunks.map((c,i)=>lineChunkSvg(c,i,color,r.id||'draft',services,diagramVirtualRows(r,key))).join('');
  $('diagram-details').hidden=!model.records.length;
  $('diagram-details').innerHTML='<h3>站点与行驶步骤</h3>'+diagramRecordList(model,key,services,diagramVirtualRows(r,key));
}
function renderNetworkDiagram(rebuild=true){
  const rs=networkAppliedRoutes(),topology=resolvedTopology(),key=JSON.stringify([rs,project.routes,project.topology||null]);
  $('diagram-details').hidden=true;
  if(!rs.length||!networkModel||networkModelKey!==key){
    networkRepairLayout=null;$('network-repair-toolbar').hidden=!networkRepairActive;
    if(!rs.length){stopNetworkJob();networkError='';networkFailedKey=null}
    else if(networkFailedKey!==key&&networkJob?.key!==key)beginNetworkBuild(rs,key,topology);
    $('network-component').disabled=true;
    $('diagram-summary').textContent=rs.length?(networkJob?'正在计算所选 '+rs.length+' 条线路…':'所选线路尚未绘制'):'尚未选择线路';
    $('diagram-legend').innerHTML='';$('diagram-note').textContent='';
    diagramEmpty(!rs.length?'勾选上方线路并点击绘制，即可查看选中的线网。':networkJob?'正在后台计算线路布局，请稍候。可随时取消或改选其他线路。':networkError||'请重新绘制所选线路。');
    updateNetworkPickerStatus();return;
  }
  $('network-component').disabled=!networkModel.components.length;
  updateNetworkPickerStatus();
  const model=networkModel,colors=sharedRouteColors().byId;
  const unresolved=rs.reduce((n,r)=>n+['outbound','inbound'].reduce((a,k)=>a+r[k].stops.filter(s=>s.station.trim()&&!s.road.trim()).length,0),0);
  $('diagram-summary').textContent=networkScopeLabel()+' · '+model.routes.length+' 条线路 · '+model.roads+' 条道路 · '+model.stations+' 个站点'+(model.gaps?' · '+model.gaps+' 处未连接':'')+(unresolved?' · '+unresolved+' 条停站记录待补道路':'')+(model.alignmentConflicts?' · '+model.alignmentConflicts+' 个站位暂无法无变形叠合':'')+(model.autoJunctionStatus?.length?' · '+model.autoJunctionStatus.length+' 组自动路口':'')+(model.autoJunctionConflicts?' · '+model.autoJunctionConflicts+' 组自动路口待叠合':'')+(model.junctionStatus?.length?' · '+model.junctionStatus.length+' 处已确认路口匹配':'')+(model.junctionConflicts?' · '+model.junctionConflicts+' 处已确认路口暂无法叠合':'')+(model.separationConflicts?' · '+model.separationConflicts+' 条不相交规则待处理':'')+(model.shapeConflicts?' · '+model.shapeConflicts+' 个路口方向待校对':'');
  $('diagram-legend').innerHTML=diagramKey('站点','dot','#263b45')+diagramKey('共用站','dot shared-dot','#263b45')+diagramKey('行驶方向','arrow','#506c71')+serviceLegend()+(model.alignmentConflicts?diagramKey('暂未叠合的共同站','dot network-conflict-key','#7953a5'):'')+model.routes.map(r=>diagramKey((r.company?r.company+' · ':'')+r.number+(networkComparing()?' · '+C.periodLabel(r):'')+(r.variant?' · '+r.variant:''),'',colors.get(r.id))).join('');
  $('diagram-note').textContent='全网图直接叠加所选线路的单线路图（去程与回程），连通片段整体旋转、平移或调整示意距离；保留原图的道路、转弯、曲线顶点、去回程贴合及断开位置。按相同道路上的同站异名、逐步生成的路口及已确认的路口关系对齐。主动确认的不相交道路优先拉开，保留共用站位。无法同时叠合的站点保留各自位置并标记，不强行改变单线路走向。重叠线条分色显示，不代表未确认的路段已证实共线。站点标记必要时以短引线指向原锚点；无共同站点的片段分开放置。图示不代表实际地理距离、方位或交叉位置。';
  $('diagram-note').textContent+=' '+serviceNote+' 全网图标记表示至少有一条线路单向停靠，点击或悬停站点可查看具体线路和方向。';
  $('diagram-details').hidden=true;
  if(!model.components.length){diagramEmpty(rs.length?'尚无可绘制的道路资料。已保存线路及站序仍保留；补录道路和行驶步骤后，全网示意图会自动生成。':'尚无已保存的站点资料。保存线路并选择绘制后可生成示意图；未保存的草稿可在单条线路图预览。');return}
  if(model.components.some(c=>c.layers.some(l=>l.chunk.aotouProfile)))$('diagram-note').textContent+=' '+aotouCrossingNote;
  const selected=$('network-component').value,components=model.components.filter((c,i)=>selected==='all'||selected===String(i));
  const mode=$('network-detail').value,mobile=window.matchMedia?.('(max-width: 760px)').matches;
  const count=components.reduce((n,c)=>n+c.stations.length,0),edgeCount=components.reduce((n,c)=>n+c.edges.length,0);
  const light=mode==='light'||mode==='auto'&&(mobile?count>140||edgeCount>350:count>450||edgeCount>1200);
  if(light)$('diagram-note').textContent+=' 当前为轻量概览：保留全部所选线路的走向、箭头和站点标记，保留站名和停靠线路圆牌，暂不绘制路名；也可关闭圆牌进一步减轻手机负担。';
  $('diagram-stage').innerHTML=networkSvg(components,colors,model.routes,new Map(rs.map(r=>[r.id,D.stopServices(r)])),light,new Map(rs.map(r=>[r.id,r])),$('network-show-routes').checked);
}
function renderDiagram({selectors=false,rebuild=true,keepZoom=false,keepAnchor=false,reframe=false}={}){
  const anchor=keepZoom&&keepAnchor&&!diagramAutoCamera?visibleDiagramAnchor():null;
  if(selectors)refreshDiagramSelectors();
  const line=diagramMode==='line';
  $('line-controls').hidden=!line;$('network-controls').hidden=line;$('diagram-fit').textContent=line?'适应宽度':'适应画布';
  if(line){$('network-repair-toolbar').hidden=true;renderLineDiagram()}else renderNetworkDiagram(rebuild);
  $('diagram-legend').insertAdjacentHTML('beforeend',virtualLegend());if($('diagram-show-virtual').checked)$('diagram-note').textContent+=' 虚拟站为示意提醒点，不代表真实停靠位置。';
  $('diagram-angle').textContent=diagramRotation[diagramMode]*90+'°';
  $('diagram-canvas').classList.toggle('empty',!hasDiagram());
  if(!keepZoom)resetDiagramCamera(1,line?'start':'fit');
  // New route/direction: keep the user-selected zoom or auto-fit mode,
  // but frame the new content rather than reuse an unrelated translation.
  else if(reframe)resetDiagramCamera(diagramZoom,diagramAutoCamera?.mode==='fit'?'fit':'start');
  else if(diagramAutoCamera)updateAutomaticCamera();
  else if(keepAnchor)restoreDiagramAnchor(anchor);
  else applyDiagramCamera();
  if(!line&&networkModel&&networkRepairLayout)repairAfterNetworkRender();
}
function rotateDiagram(delta){
  diagramRotation[diagramMode]=delta===0?0:(diagramRotation[diagramMode]+delta+4)%4;
  renderDiagram({rebuild:false,keepZoom:true,keepAnchor:true});
}

function exportProject(){
  const json=JSON.stringify({...project,draft},null,2),blob=new Blob([json],{type:'application/json;charset=utf-8'}),url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download='汕头公交线路记录-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);showToast('已生成包含已保存线路及草稿的备份文件');
}
async function importProject(file){
  if(!file)return;if(file.size>25*1024*1024){showToast('文件超过 25 MB，无法导入');return}
  try{const p=C.validateProject(JSON.parse(await file.text()));if((project.routes.length||dirty())&&!confirm('导入将替换当前已保存线路和草稿，请先导出备份。是否继续？'))return;
    project={format:C.FORMAT,version:C.VERSION,routes:p.routes,...(p.topology?{topology:p.topology}:{})};draft=p.draft||C.blankRoute();persist('data');renderForm();setView('entry');message('已导入 '+project.routes.length+' 条线路。','success');showToast('导入成功');
  }catch(e){setView('entry');message('导入失败：'+e.message)}finally{$('file').value=''}
}
function init(){
  let restoredLegacyCount=false;
  try{
    const raw=localStorage.getItem(STORAGE);
    if(raw){
      const stored=JSON.parse(raw),p=C.validateProject(stored);
      project={format:C.FORMAT,version:C.VERSION,routes:p.routes,...(p.topology?{topology:p.topology}:{})};draft=p.draft||C.blankRoute();
      if(stored.draftRevision!==DRAFT_REVISION){
        const normalized=C.resetLegacyDraftCounts(draft,activeRoute());
        restoredLegacyCount=['outbound','inbound'].some(k=>normalized[k].stops.length!==draft[k].stops.length);
        draft=normalized;
        persist(); // Mark the one-time upgrade; later manually chosen row counts persist.
      }else setStatus(dirty()?'已恢复本机草稿':project.routes.length?'已载入本机资料':'尚未录入资料');
    }
  }catch(e){setStatus('本机记录无法读取，请导入备份',true);message('读取本机记录失败。原记录未被自动覆盖，请导入备份或导出当前资料后重新录入。')}
  renderForm();restoreDirectionFolds();bindTopology();
  if(restoredLegacyCount)showToast('旧草稿的空白站点行已调整，已填写资料完整保留');
  for(const k of ['number','start','end'])$(k).addEventListener('input',e=>updateField(k,e.target.value));
  $('company').addEventListener('input',e=>{if(e.target.value)draft.company=e.target.value;else delete draft.company;renderHistoryVersions();message('');persist()});
  $('dispatch-mode').onchange=e=>{if(e.target.value)draft.dispatchMode=e.target.value;else delete draft.dispatchMode;updateRouteLabels();for(const k of ['outbound','inbound'])renderRows(k);message('');persist()};
  $('inbound-provisional').onchange=e=>{if(e.target.checked)draft.inboundProvisional=true;else delete draft.inboundProvisional;updateRouteLabels();message('');persist()};
  $('period-label').addEventListener('input',e=>{if(e.target.value)draft.period=e.target.value;else delete draft.period;renderHistoryVersions();message('');persist()});
  $('history-family').onchange=e=>{const v=e.target.value;if(v.startsWith('family:'))draft.familyId=v.slice(7);else delete draft.familyId;renderHistoryLinks();message('');persist()};
  $('history-version-list').onclick=e=>{const b=e.target.closest('[data-version-id]');if(b)openRoute(b.dataset.versionId)};
  $('copy-version').onclick=copyHistoricalVersion;
  $('analysis-period').onchange=$('analysis-company').onchange=renderAnalysis;
  $('sidebar-company').onchange=renderList;
  $('network-company').onchange=$('network-selected-only').onchange=refreshNetworkPicker;
  $('network-period').onchange=()=>keepPagePosition(()=>{
    refreshNetworkPicker();renderDiagram({rebuild:false,keepZoom:true,reframe:true});
  });
  $('network-search').oninput=refreshNetworkPicker;
  $('network-route-list').onchange=e=>{
    const id=e.target.dataset.networkId;if(!id||!networkScopeRoutes().some(r=>r.id===id))return;
    if(e.target.checked)networkChosen.add(id);else networkChosen.delete(id);
    if($('network-selected-only').checked)refreshNetworkPicker();else{refreshNetworkVariants();updateNetworkPickerStatus()}
  };
  $('network-variants').onchange=e=>{const r=project.routes.find(r=>r.id===e.target.dataset.variantRoute);if(r){changeVariant(r,e.target.value);updateNetworkPickerStatus()}};
  $('diagram-variant').onchange=()=>keepPagePosition(()=>{changeVariant(currentDiagramBase(),$('diagram-variant').value);renderDiagram({keepZoom:true,reframe:true})});
  $('network-show-routes').onchange=$('network-show-junctions').onchange=$('network-show-auto').onchange=$('diagram-show-auto').onchange=()=>keepPagePosition(()=>renderDiagram({rebuild:false,keepZoom:true}));
  $('network-select-all').onclick=()=>{for(const r of networkCandidates())networkChosen.add(r.id);refreshNetworkPicker()};
  $('network-clear').onclick=()=>{networkChosen.clear();refreshNetworkPicker()};
  $('network-apply').onclick=()=>keepPagePosition(applyNetworkSelection);
  $('network-cancel').onclick=()=>keepPagePosition(cancelNetworkBuild);
  $('network-detail').onchange=()=>keepPagePosition(()=>renderDiagram({rebuild:false,keepZoom:true}));
  for(const key of ['outbound','inbound']){
    const count=$(key+'-stop-count'),rows=$(key+'-rows');
    count.addEventListener('focus',()=>count.select());
    count.addEventListener('click',()=>count.select());
    count.addEventListener('input',()=>applyStopCount(key,{commit:false}));
    count.addEventListener('blur',()=>applyStopCount(key));
    count.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();applyStopCount(key)}});
    const updateRow=e=>{
      const row=e.target.closest('.station-row'),field=e.target.dataset.field;
      if(!row||!['station','road','movement'].includes(field))return;
      const i=Number(row.dataset.index),stop=draft[key].stops[i];
      if(!stop)return;
      if(field==='station')stop.station=e.target.value;
      else{
        const step=e.target.closest('.travel-step'),j=Number(step?.dataset.step),steps=C.stopSteps(stop);
        if(!Number.isInteger(j)||!steps[j])return;
        steps[j]={...steps[j],[field]:e.target.value};
        draft[key].stops[i]=C.withStopSteps(stop,steps);
        if(field==='movement'){
          const original=step.querySelector('.legacy-movement');
          if(original)original.hidden=C.MOVEMENTS.includes(e.target.value)||!e.target.value;
        }
      }
      message('');persist();
    };
    rows.addEventListener('input',e=>{if(e.target.tagName==='INPUT')updateRow(e)});
    rows.addEventListener('change',e=>{if(e.target.tagName==='SELECT')updateRow(e)});
    rows.addEventListener('click',e=>{
      const insertBtn=e.target.closest('[data-insert-before]');
      if(insertBtn){insertRow(key,Number(insertBtn.dataset.insertBefore));return}
      const stepBtn=e.target.closest('[data-step-action]');
      if(stepBtn){
        stepAction(key,Number(stepBtn.closest('.station-row').dataset.index),stepBtn.dataset.stepAction,Number(stepBtn.closest('.travel-step')?.dataset.step));return;
      }
      const btn=e.target.closest('[data-action]');if(btn)rowAction(key,Number(btn.closest('.station-row').dataset.index),btn.dataset.action);
    });
  }
  document.querySelectorAll('.add-row').forEach(btn=>btn.addEventListener('click',()=>addRow(btn.dataset.direction)));
  document.querySelectorAll('.copy-direction').forEach(btn=>btn.addEventListener('click',()=>copyDirection(btn.dataset.source)));
  $('new-route').addEventListener('click',()=>openNew());$('search').addEventListener('input',renderList);
  $('route-list').addEventListener('click',e=>{const b=e.target.closest('[data-id]');if(b)openRoute(b.dataset.id)});
  $('tab-entry').addEventListener('click',()=>setView('entry'));$('tab-analysis').addEventListener('click',()=>setView('analysis'));$('refresh-analysis').addEventListener('click',()=>{renderAnalysis();showToast('已重新分析已保存的线路')});$('back-entry').addEventListener('click',()=>setView('entry'));
  $('tab-diagram').onclick=()=>setView('diagram');$('tab-network').onclick=()=>setView('network');$('tab-announcement').onclick=()=>setView('announcement');
  $('diagram-announcement').onclick=()=>{const r=$('diagram-route').value,k=$('diagram-direction').value;setView('announcement');Announce.select(r,k==='inbound'?'inbound':'outbound');highlightSidebarRoute()};$('open-diagram').onclick=()=>setView('network');
  for(const id of ['diagram-route','diagram-direction'])$(id).onchange=()=>keepPagePosition(()=>{
    renderDiagram({keepZoom:true,reframe:true});highlightSidebarRoute();
  });
  $('diagram-show-virtual').onchange=()=>renderDiagram({rebuild:false,keepZoom:true});$('sidebar-show-virtual').onchange=renderList;
  for(const k of ['outbound','inbound']){$(k+'-show-virtual').onchange=()=>renderVirtualEntryRows(k);$(k+'-manage-virtual').onclick=()=>{if(!draft.id){showToast('请先保存线路，再设置虚拟站');return}setView('announcement');Announce.select('draft',k);highlightSidebarRoute()}}
  $('network-component').onchange=()=>keepPagePosition(()=>renderDiagram({rebuild:false,keepZoom:true,reframe:true}));
  $('diagram-details').onclick=e=>{const b=e.target.closest('[data-announce-index]');if(!b)return;const route=$('diagram-route').value,key=b.dataset.announceDirection,index=D.variantSourceIndex(lineDisplayRoute,key,Number(b.dataset.announceIndex));setView('announcement');Announce.select(route,key,index);highlightSidebarRoute();Announce.play()};
  $('diagram-plus').onclick=()=>setDiagramZoom(diagramZoom*1.25);$('diagram-minus').onclick=()=>setDiagramZoom(diagramZoom/1.25);
  $('diagram-rotate-left').onclick=()=>rotateDiagram(-1);$('diagram-rotate-right').onclick=()=>rotateDiagram(1);$('diagram-rotate-reset').onclick=()=>rotateDiagram(0);
  $('diagram-fit').onclick=fitDiagram;bindDiagramGestures();
  $('save-route').onclick=$('save-bottom').onclick=()=>saveRoute();$('save-new').onclick=()=>saveRoute(true);
  $('delete-route').onclick=deleteRoute;$('discard-draft').onclick=()=>{if(dirty()&&!confirm('清空当前草稿？已保存的线路不受影响。'))return;openNew({force:true})};
  Announce.init({routes:()=>project.routes,draft:()=>draft,routeText,companyRouteOptions,toast:showToast,saved:()=>RepoSync.changed('data'),directionLabel:C.directionLabel,virtualChanged:()=>{renderList();for(const k of ['outbound','inbound'])renderVirtualEntryRows(k);if(view==='diagram'||view==='network')renderDiagram({rebuild:false,keepZoom:true})}});
  const announceRouteChanged=$('announce-route').onchange;
  $('announce-route').onchange=e=>keepPagePosition(()=>{announceRouteChanged?.call($('announce-route'),e);highlightSidebarRoute()});
  RepoSync.init({
    routes:includeDraft=>C.validateProject({...clone(project),...(includeDraft?{draft:clone(draft)}:{})}),
    audio:Announce.syncSnapshot,
    restore:async data=>{
      const p=C.validateProject(data.routes);Announce.validateSyncSnapshot(data.audio);
      const old=localStorage.getItem(STORAGE),nextProject={format:C.FORMAT,version:C.VERSION,routes:p.routes,...(p.topology?{topology:p.topology}:{})},nextDraft=p.draft||C.blankRoute();
      // Route storage is written first; on audio transaction failure restore the old value.
      localStorage.setItem(STORAGE,JSON.stringify({...nextProject,draft:nextDraft,draftRevision:DRAFT_REVISION}));
      try{await Announce.replaceSyncSnapshot(data.audio)}
      catch(e){if(old===null)localStorage.removeItem(STORAGE);else localStorage.setItem(STORAGE,old);throw e}
      project=nextProject;draft=nextDraft;stopNetworkJob();networkFailedKey=null;networkError='';renderForm();setView('entry');Announce.refresh();setStatus('已恢复 GitHub 资料');showToast('已从 GitHub 恢复线路与报站资料');
    }
  });
  $('export').onclick=exportProject;$('import').onclick=()=>$('file').click();$('file').addEventListener('change',e=>importProject(e.target.files?.[0]));
}
init();


