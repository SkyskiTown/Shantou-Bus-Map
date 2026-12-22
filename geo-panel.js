/* The provider receives only the selected route display fields and temporary AK.
 * No writes to project, GitHub, localStorage or IndexedDB. */
const GeoPanel=(()=>{
'use strict';
const $=id=>document.getElementById(id);
let frame=null,ready=false,ak='',request=0,selected=[],signature='',lastPayload=null;
const message=s=>{$('geo-status').textContent=s};
function post(data){if(ready&&frame)frame.contentWindow.postMessage(data,'*')}
function selectedPayload(){
  return {type:'geo-render',request:++request,ak,routes:selected,direction:$('geo-direction').value,references:$('geo-references').checked,labels:$('geo-labels').checked};
}
function dispatch(force=false){
  if(!ak)return;
  const p=selectedPayload(),sig=JSON.stringify({...p,request:0,ak:''});
  if(!force&&sig===signature)return;
  signature=sig;lastPayload=p;
  $('geo-results').replaceChildren();
  message('正在查询百度地图现行线路…');
  post(p);
}
function connect(){
  const key=$('geo-ak').value.trim();
  if(!key){message('请填写百度地图浏览器端 AK（不是 GitHub 令牌）。');return}
  if(!/^[A-Za-z0-9_-]{8,128}$/.test(key)){message('AK 格式不正确，请复制百度开放平台提供的浏览器端 AK。');return}
  ak=key;$('geo-ak').value='';
  if(frame)frame.remove();
  frame=document.createElement('iframe');
  frame.title='百度地图实际道路与公交线路';
  frame.setAttribute('sandbox','allow-scripts allow-popups allow-popups-to-escape-sandbox');
  frame.setAttribute('referrerpolicy','origin');
  ready=false;signature='';lastPayload=null;
  frame.src='map-frame.html?v=11.0';
  $('geo-map').replaceChildren(frame);$('geo-map').hidden=false;$('geo-placeholder').hidden=true;
  $('geo-fit').disabled=false;$('geo-retry').disabled=false;$('geo-disconnect').disabled=false;
  $('geo-connect').textContent='更换 AK';
  dispatch(true);
}
function close(){
  if(frame)frame.remove();frame=null;ready=false;ak='';signature='';lastPayload=null;request++;
  $('geo-map').hidden=true;$('geo-placeholder').hidden=false;
  $('geo-results').replaceChildren();$('geo-connect').textContent='连接百度地图';
  $('geo-fit').disabled=$('geo-retry').disabled=$('geo-disconnect').disabled=true;
  $('geo-ak').value='';message('地图未连接。你的线路资料不受影响。');
}
function fillResults(data){
  const box=$('geo-results');box.replaceChildren();
  if(data.conflicts?.length){
    const warning=document.createElement('p');warning.className='geo-warning';
    warning.textContent='同路同名站点的百度坐标存在冲突，暂不合并：'+data.conflicts.join('、');box.append(warning);
  }
  for(const r of data.results||[]){
    const item=document.createElement('details');item.className='geo-result '+r.kind;
    const title=document.createElement('summary');title.textContent=r.label+' · '+r.dir+' · '+r.matched+'/'+r.count+' 站匹配 · '+(r.kind==='exact'?'现行站序相符':r.kind==='reference'?'现行参考'+(r.shown?'':'（已隐藏）'):'未绘制');
    item.append(title);
    const p=document.createElement('p');p.textContent=r.message+(r.provider?'；百度线路：'+r.provider:'')+(r.company?' · '+r.company:'');item.append(p);
    for(const [label,values] of [['录入站点未匹配',r.missing],['百度现行新增或未匹配站',r.additional],['站名别称待核对',r.aliases]]){
      if(!values?.length)continue;
      const detail=document.createElement('p');detail.textContent=label+'：'+values.join('、');item.append(detail);
    }
    if(r.kind!=='exact')item.open=true;
    box.append(item);
  }
  const all=data.results||[],exact=all.filter(r=>r.kind==='exact').length,ref=all.filter(r=>r.kind==='reference').length;
  message(all.length?'现行站序相符 '+exact+' 个方向 · 现行参考 '+ref+' 个方向 · 未绘制 '+(all.length-exact-ref)+' 个方向':'暂无所选线路。');
}
window.addEventListener('message',e=>{
  if(!frame||e.source!==frame.contentWindow||e.origin!=='null'||!e.data)return;
  if(e.data.type==='geo-ready'){ready=true;if(lastPayload)post(lastPayload);return}
  if(e.data.type==='geo-status'){message(e.data.message);return}
  if(e.data.request!==request)return;
  if(e.data.type==='geo-error')message(e.data.message);
  if(e.data.type==='geo-results')fillResults(e.data);
});
function render(routes,colors){
  selected=routes.map(r=>({id:r.id,number:r.number,company:r.company,period:r.period,start:r.start,end:r.end,color:colors.get(r.id)||'#176d73',
    outbound:{stops:r.outbound.stops.map(s=>({station:s.station,road:s.road}))},inbound:{stops:r.inbound.stops.map(s=>({station:s.station,road:s.road}))}}));
  // The URI opens the provider's public current-route view without an AK.
  const n=selected[0]?.number;
  $('geo-open-baidu').href=n?'https://api.map.baidu.com/line?region='+encodeURIComponent('汕头市')+'&name='+encodeURIComponent(/路$/.test(n)?n:n+'路')+'&output=html&src=webapp.skyskitown.shantoubusmap':'https://map.baidu.com/';
  dispatch();
}
function init(){
  $('geo-connect').onclick=connect;$('geo-disconnect').onclick=close;
  $('geo-ak').addEventListener('keydown',e=>{if(e.key==='Enter')connect()});
  $('geo-fit').onclick=()=>post({type:'geo-fit'});
  $('geo-retry').onclick=()=>{post({type:'geo-retry'});dispatch(true)};
  for(const id of ['geo-direction','geo-labels','geo-references'])$(id).onchange=()=>dispatch();
}
return {init,render};
})();
