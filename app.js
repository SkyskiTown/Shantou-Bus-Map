'use strict';
const C=RouteCore,$=id=>document.getElementById(id);
const STORAGE='shantou-bus-route-records-v1',DRAFT_REVISION=2;
let project=C.blank(),draft=C.blankRoute(),view='entry',analysis=null,toastTimer=null;
const clone=v=>JSON.parse(JSON.stringify(v));
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
const trim=s=>String(s||'').trim();
function activeRoute(){return project.routes.find(r=>r.id===draft.id)||null}
function fingerprint(r){return JSON.stringify(r)}
function dirty(){const saved=activeRoute();return saved?fingerprint(saved)!==fingerprint(draft):fingerprint(C.blankRoute())!==fingerprint(draft)}
function setStatus(value,bad=false){$('save-status').textContent=value;$('save-status').style.color=bad?'#a33d34':''}
function persist(){
  try{localStorage.setItem(STORAGE,JSON.stringify({...project,draft,draftRevision:DRAFT_REVISION}));setStatus(dirty()?'草稿已保存于本机':project.routes.length?'已保存于本机':'尚未录入资料');return true}
  catch(e){setStatus('本地保存失败，请导出备份',true);return false}
}
function message(s,type='error'){const el=$('message');el.textContent=s;el.className='message'+(type==='success'?' success':'');el.hidden=!s}
function showToast(s){const el=$('toast');el.textContent=s;el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,3000)}
function updateRouteLabels(){
  const start=trim(draft.start)||'起始站',end=trim(draft.end)||'终点站';
  $('outbound-label').textContent=start+' → '+end;
  $('inbound-label').textContent=end+' → '+start;
}
function renderList(){
  $('route-count').textContent=project.routes.length;
  const s=$('search').value.trim().toLowerCase();
  const rs=project.routes.filter(r=>[r.number,r.start,r.end,...r.outbound.stops.flatMap(x=>[x.station,...C.stopSteps(x).map(step=>step.road)]),...r.inbound.stops.flatMap(x=>[x.station,...C.stopSteps(x).map(step=>step.road)])].some(v=>v.toLowerCase().includes(s)));
  $('route-list').innerHTML=rs.length?rs.map(r=>'<button class="route-item'+(r.id===draft.id?' selected':'')+'" data-id="'+esc(r.id)+'"><span class="route-number">'+esc(r.number)+'</span><span class="route-text"><span class="route-title">'+esc(r.start)+' → '+esc(r.end)+'</span><span class="route-sub">去程 '+r.outbound.stops.length+' 站 · 回程 '+r.inbound.stops.length+' 站</span></span></button>').join(''):'<div class="list-empty">'+(project.routes.length?'没有符合搜索条件的线路。':'暂无线路，点击「新增线路」开始。')+'</div>';
  $('direction-badge').textContent=project.routes.length;
}
function stepMarkup(step,prefix,stationIndex,j,length){
  const multi=length>1,first=stationIndex===0,last=j===length-1;
  const stepPrefix=prefix+(multi?' 第 '+(j+1)+' 步':'');
  const legacy=!!step.movement&&!C.MOVEMENTS.includes(step.movement);
  const opts='<option value="">'+(first&&!multi?'首站（无需选择）':'未选择')+'</option>'+
    C.MOVEMENTS.map(m=>'<option value="'+esc(m)+'"'+(step.movement===m?' selected':'')+'>'+esc(m)+'</option>').join('')+
    (legacy?'<option value="'+esc(step.movement)+'" selected>旧记录（保留）</option>':'');
  const original=legacy?'<details class="legacy-movement"><summary>查看原行驶描述</summary><p>'+esc(step.movement)+'</p></details>':'';
  return '<div class="travel-step'+(multi?' multi-step':'')+'" data-step="'+j+'">'+
    (multi?'<div class="step-head"><span>第 '+(j+1)+' 步 · '+(last?'到站道路':'途中道路')+'</span><button type="button" class="step-delete" data-step-action="delete" aria-label="'+stepPrefix+' 删除行驶步骤">删除步骤</button></div>':'')+
    '<div class="movement-field"><label><span class="mobile-label">行驶方式（从上一处）</span><select data-field="movement" aria-label="'+stepPrefix+' 行驶方式">'+opts+'</select></label>'+original+'</div>'+
    '<label class="road-field"><span class="mobile-label">'+(last?'进入道路 / 所在道路':'进入的途中道路')+'</span><input data-field="road" aria-label="'+stepPrefix+' '+(last?'进入道路 / 所在道路':'进入的途中道路')+'" maxlength="300" placeholder="'+(first&&!multi?'填写首站所在道路':last?'手动填写道路名称':'填写进入的途中道路')+'" value="'+esc(step.road)+'" autocomplete="off"></label></div>';
}
function rowMarkup(r,key,i,length){
  const label=key==='outbound'?'去程':'回程',prefix=label+' 第 '+(i+1)+' 站',steps=C.stopSteps(r);
  return '<div class="station-row" data-index="'+i+'"><span class="row-num">'+(i+1)+'</span>'+
    '<label class="station-field"><span class="mobile-label">站点名称</span><input data-field="station" aria-label="'+prefix+' 站点名称" maxlength="300" placeholder="填写站点名称" value="'+esc(r.station)+'" autocomplete="off"></label>'+
    '<div class="steps-field">'+steps.map((step,j)=>stepMarkup(step,prefix,i,j,steps.length)).join('')+
    (i>0?'<button type="button" class="add-step" data-step-action="add" aria-label="'+prefix+' 添加行驶步骤" '+(steps.length>=C.MAX_STEPS?'disabled':'')+'>＋ 添加行驶步骤</button>':'')+
    (i===0&&steps.length>1?'<p class="field-note">首站没有上一站，已录步骤保留供核对。</p>':'')+'</div>'+
    '<div class="row-actions"><button class="icon-btn" data-action="up" title="上移" aria-label="'+prefix+' 上移" '+(i===0?'disabled':'')+'>↑</button>'+
    '<button class="icon-btn" data-action="down" title="下移" aria-label="'+prefix+' 下移" '+(i===length-1?'disabled':'')+'>↓</button>'+
    '<button class="icon-btn del-row" data-action="delete" title="删除" aria-label="'+prefix+' 删除">×</button></div></div>';
}
function countFeedback(key,message='',invalid=false){
  const el=$(key+'-count-feedback'),input=$(key+'-stop-count');
  el.textContent=message;el.hidden=!message;input.setAttribute('aria-invalid',String(invalid));
}
function renderRows(key,{syncCount=true}={}){
  const rs=draft[key].stops;
  $(key+'-rows').innerHTML=rs.map((r,i)=>rowMarkup(r,key,i,rs.length)).join('');
  if(syncCount)$(key+'-stop-count').value=rs.length;
  countFeedback(key);
  document.querySelectorAll('.add-row[data-direction="'+key+'"]').forEach(btn=>btn.disabled=rs.length>=C.MAX_STOPS);
}
function renderForm(){
  const saved=activeRoute();
  $('form-title').textContent=saved?'编辑 '+saved.number+' 线路':'新增公交线路';
  $('delete-route').hidden=!saved;
  for(const k of ['number','start','end'])$(k).value=draft[k];
  for(const k of ['outbound','inbound'])renderRows(k);
  updateRouteLabels();renderList();
}
function setView(v){view=v;$('entry').hidden=v!=='entry';$('analysis').hidden=v!=='analysis';for(const key of ['entry','analysis']){const tab=$('tab-'+key);tab.classList.toggle('active',v===key);if(v===key)tab.setAttribute('aria-current','page');else tab.removeAttribute('aria-current')}if(v==='analysis')renderAnalysis();window.scrollTo({top:0,behavior:'instant'})}
function allowSwitch(){return !dirty()||confirm('当前存在未保存为线路的草稿。继续会放弃这份草稿（已保存线路不受影响）。是否继续？')}
function openNew({force=false}={}){
  if(!force&&!allowSwitch())return;
  draft=C.blankRoute();message('');persist();renderForm();setView('entry');$('number').focus();
}
function openRoute(id){const r=project.routes.find(x=>x.id===id);if(!r)return;if(draft.id===id){setView('entry');return}if(!allowSwitch())return;draft=clone(r);message('');persist();renderForm();setView('entry');}
function updateField(key,value){draft[key]=value;updateRouteLabels();message('');persist()}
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
function addRow(key){
  if(draft[key].stops.length>=C.MAX_STOPS){showToast('每个方向最多录入 500 站');return}
  draft[key].stops.push(C.emptyRow());renderRows(key);persist();message('');
  const fields=$(''+key+'-rows').querySelectorAll('[data-field="station"]');fields[fields.length-1]?.focus();
}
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
  if(action==='delete'){const r=rs[i];if(C.hasStopData(r)&&!confirm('删除这条站点记录？保存前不会改动已保存线路。'))return;rs.splice(i,1)}
  else if(action==='up'&&i>0)[rs[i],rs[i-1]]=[rs[i-1],rs[i]];
  else if(action==='down'&&i<rs.length-1)[rs[i],rs[i+1]]=[rs[i+1],rs[i]];
  else return;
  renderRows(key);message('');persist();
}
function saveRoute(next=false){
  const toSave=clone(draft);if(!toSave.id)toSave.id=uid();
  let cleaned;
  try{
    cleaned=C.validateRoute(toSave);
    if(project.routes.some(r=>r.id!==cleaned.id&&trim(r.number)===trim(cleaned.number)&&trim(r.start)===trim(cleaned.start)&&trim(r.end)===trim(cleaned.end)))throw Error('这条编号、起始站和终点站完全相同的线路已存在，请在左侧打开它编辑。');
  }catch(e){message(e.message);$('message').scrollIntoView({block:'nearest'});return false}
  const idx=project.routes.findIndex(r=>r.id===cleaned.id);
  if(idx>=0)project.routes[idx]=cleaned;else project.routes.push(cleaned);
  draft=clone(cleaned);
  const ok=persist();
  if(next)openNew({force:true});else renderForm();
  if(ok){message('线路 '+cleaned.number+' 已保存。'+(next?'可以继续录入下一条。':''),'success');showToast('线路 '+cleaned.number+' 已保存')}
  else message('线路仅暂存在当前页面，浏览器存储失败。请立即导出 JSON 备份。');
  return true;
}
function deleteRoute(){
  const r=activeRoute();if(!r||!confirm('确认删除已保存的 '+r.number+' 线路及其去程、回程记录？建议先导出备份。'))return;
  project.routes=project.routes.filter(x=>x.id!==r.id);draft=C.blankRoute();persist();renderForm();message('已删除线路。','success');showToast('已删除线路');
}
function renderAnalysis(){
  analysis=C.analyze(project);
  const s=analysis.summary;
  $('analysis-stats').innerHTML=[['确认方向',s.confirmed],['相对方向未锚定',s.relative],['方向冲突',s.conflict],['记录道路',s.roads]].map(([name,n])=>'<div class="stat"><b>'+n+'</b><span>'+name+'</span></div>').join('');
  $('empty-analysis').hidden=!!project.routes.length;$('analysis-content').hidden=!project.routes.length;
  if(!project.routes.length)return;
  const direction=r=>r.state==='conflict'?'方向冲突 · 暂不判定':r.state==='relative'?'相对组 '+r.relativeGroup+' · 横纵待定':r.axis==='h'?'横向（东西向）':'纵向（南北向）';
  $('analysis-roads').innerHTML=analysis.roads.map(r=>'<tr><td>'+esc(r.name)+'</td><td class="'+(r.state==='confirmed'?'axis':'')+'">'+esc(direction(r))+'</td><td>'+esc(r.references.join('、'))+'</td></tr>').join('')||'<tr><td colspan="3">暂无道路资料</td></tr>';
  $('analysis-relations').innerHTML=analysis.relations.map(r=>{const kinds=[r.straight?'直行 × '+r.straight:'',r.turn?'左/右转 × '+r.turn:'',r.uTurn?'掉头 × '+r.uTurn:''].filter(Boolean);return '<tr><td>'+esc(r.roads.join(' ↔ '))+'</td><td>'+esc(kinds.join('；'))+'</td><td>'+(r.turn+r.straight+r.uTurn)+'</td></tr>'}).join('')||'<tr><td colspan="3">暂未获得明确的相邻道路关系。</td></tr>';
  $('analysis-issues').innerHTML=[
    ...analysis.conflicts.map(c=>'<div class="issue"><strong>方向矛盾 · 关联组 '+c.component+'</strong><p>'+esc(c.message)+'</p></div>'),
    ...analysis.pending.map(p=>'<div class="issue"><strong>'+esc(p.label+' · '+p.station)+'</strong><p class="record">'+esc(p.description||'（未填写）')+'</p><p>'+esc(p.reason)+'</p></div>')
  ].join('')||'<p class="field-note">当前没有已识别的方向冲突或待人工解释的行驶描述。</p>';
}
function exportProject(){
  const json=JSON.stringify({...project,draft},null,2),blob=new Blob([json],{type:'application/json;charset=utf-8'}),url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download='汕头公交线路记录-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);showToast('已生成包含已保存线路及草稿的备份文件');
}
async function importProject(file){
  if(!file)return;if(file.size>25*1024*1024){showToast('文件超过 25 MB，无法导入');return}
  try{const p=C.validateProject(JSON.parse(await file.text()));if((project.routes.length||dirty())&&!confirm('导入将替换当前已保存线路和草稿，请先导出备份。是否继续？'))return;
    project={format:C.FORMAT,version:C.VERSION,routes:p.routes};draft=p.draft||C.blankRoute();persist();renderForm();setView('entry');message('已导入 '+project.routes.length+' 条线路。','success');showToast('导入成功');
  }catch(e){setView('entry');message('导入失败：'+e.message)}finally{$('file').value=''}
}
function init(){
  let restoredLegacyCount=false;
  try{
    const raw=localStorage.getItem(STORAGE);
    if(raw){
      const stored=JSON.parse(raw),p=C.validateProject(stored);
      project={format:C.FORMAT,version:C.VERSION,routes:p.routes};draft=p.draft||C.blankRoute();
      if(stored.draftRevision!==DRAFT_REVISION){
        const normalized=C.resetLegacyDraftCounts(draft,activeRoute());
        restoredLegacyCount=['outbound','inbound'].some(k=>normalized[k].stops.length!==draft[k].stops.length);
        draft=normalized;
        persist(); // Mark the one-time upgrade; later manually chosen row counts persist.
      }else setStatus(dirty()?'已恢复本机草稿':project.routes.length?'已载入本机资料':'尚未录入资料');
    }
  }catch(e){setStatus('本机记录无法读取，请导入备份',true);message('读取本机记录失败。原记录未被自动覆盖，请导入备份或导出当前资料后重新录入。')}
  renderForm();
  if(restoredLegacyCount)showToast('旧草稿的空白站点行已调整，已填写资料完整保留');
  for(const k of ['number','start','end'])$(k).addEventListener('input',e=>updateField(k,e.target.value));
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
      const stepBtn=e.target.closest('[data-step-action]');
      if(stepBtn){
        stepAction(key,Number(stepBtn.closest('.station-row').dataset.index),stepBtn.dataset.stepAction,Number(stepBtn.closest('.travel-step')?.dataset.step));return;
      }
      const btn=e.target.closest('[data-action]');if(btn)rowAction(key,Number(btn.closest('.station-row').dataset.index),btn.dataset.action);
    });
  }
  document.querySelectorAll('.add-row').forEach(btn=>btn.addEventListener('click',()=>addRow(btn.dataset.direction)));
  $('new-route').addEventListener('click',()=>openNew());$('search').addEventListener('input',renderList);
  $('route-list').addEventListener('click',e=>{const b=e.target.closest('[data-id]');if(b)openRoute(b.dataset.id)});
  $('tab-entry').addEventListener('click',()=>setView('entry'));$('tab-analysis').addEventListener('click',()=>setView('analysis'));$('refresh-analysis').addEventListener('click',()=>{renderAnalysis();showToast('已重新分析已保存的线路')});$('back-entry').addEventListener('click',()=>setView('entry'));
  $('save-route').onclick=$('save-bottom').onclick=()=>saveRoute();$('save-new').onclick=()=>saveRoute(true);
  $('delete-route').onclick=deleteRoute;$('discard-draft').onclick=()=>{if(dirty()&&!confirm('清空当前草稿？已保存的线路不受影响。'))return;openNew({force:true})};
  $('export').onclick=exportProject;$('import').onclick=()=>$('file').click();$('file').addEventListener('change',e=>importProject(e.target.files?.[0]));
}
init();
