/* Run provider scripts in a sandboxed frame without access to the editor's
 * origin, GitHub token, IndexedDB, or saved project. */
(()=>{'use strict';
const M=BaiduRouteMatch,tip=document.getElementById('frame-status');
const parentOrigin=(()=>{try{return new URL(document.referrer).origin}catch(_){return ''}})();
const send=(type,data={})=>parent.postMessage({type,...data},parentOrigin||'*');
const status=s=>{tip.textContent=s;tip.hidden=!s};
let map=null,loadPromise=null,epoch=0,lastCameraKey='',lastPoints=[];
const cache=new Map();
function load(ak){
  if(loadPromise)return loadPromise;
  loadPromise=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('百度地图初始化超时，请检查 AK、Referer 白名单及网络。')),25000);
    window.geoBaiduReady=()=>{clearTimeout(timer);if(window.BMap?.Map&&window.BMap?.BusLineSearch)resolve();else reject(Error('此 AK 未能加载百度地图公交查询服务。'))};
    const script=document.createElement('script');
    script.src='https://api.map.baidu.com/api?v=4.0&ak='+encodeURIComponent(ak)+'&callback=geoBaiduReady';
    script.onerror=()=>{clearTimeout(timer);reject(Error('百度地图加载失败，请检查网络及 AK。'))};
    document.head.append(script);
  }).then(()=>{
    map=new BMap.Map('provider-map');
    map.centerAndZoom(new BMap.Point(116.710,23.365),12);
    map.enableScrollWheelZoom?.(true);map.enableDragging?.();map.enablePinchToZoom?.();
    if(BMap.NavigationControl)map.addControl(new BMap.NavigationControl());
    if(BMap.ScaleControl)map.addControl(new BMap.ScaleControl());
    status('');send('geo-status',{message:'已加载百度地图，正在核对线路…'});
  });
  return loadPromise;
}
function waitCall(setter,call){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('百度公交查询超时')),12000);
    try{setter(result=>{clearTimeout(timer);resolve(result)});call()}catch(e){clearTimeout(timer);reject(e)}
  });
}
function extract(line){
  if(!line)return null;
  const stations=[];
  for(let i=0;i<line.getNumBusStations();i++){
    const s=line.getBusStation(i);
    stations.push({name:String(s.name||''),position:s.position&&{lng:s.position.lng,lat:s.position.lat}});
  }
  const path=(line.getPath()||[]).map(p=>({lng:p.lng,lat:p.lat}));
  return {name:String(line.name||''),company:String(line.company||''),stations,path};
}
async function query(number){
  const key=M.norm(number).replace(/路$/,'');if(!key)return [];
  if(cache.has(key))return cache.get(key);
  const task=(async()=>{
    const svc=new BMap.BusLineSearch('汕头市');
    const list=await waitCall(cb=>svc.setGetBusListCompleteCallback(cb),()=>svc.getBusList(key+'路'));
    if(!list)return [];
    const items=[];
    for(let i=0;i<Math.min(list.getNumBusList(),20);i++){
      const item=list.getBusListItem(i);
      if(item&&(!item.name||M.lineMatches(key,item.name)))items.push(item);
    }
    const lines=[];
    for(const item of items.slice(0,8)){
      const line=extract(await waitCall(cb=>svc.setGetBusLineCompleteCallback(cb),()=>svc.getBusLine(item)));
      if(line&&M.lineMatches(key,line.name))lines.push(line);
    }
    return lines;
  })();
  cache.set(key,task);try{return await task}catch(e){cache.delete(key);throw e}
}
const point=p=>new BMap.Point(p.lng,p.lat);
function arrowTexture(color,dashed){
  const canvas=document.createElement('canvas');canvas.width=16;canvas.height=64;
  const c=canvas.getContext('2d');c.fillStyle=color;c.fillRect(0,0,16,dashed?45:64);
  c.strokeStyle='#fff';c.lineWidth=2.8;c.lineCap='round';c.lineJoin='round';
  c.beginPath();c.moveTo(4,25);c.lineTo(8,19);c.lineTo(12,25);c.stroke();
  return {url:canvas.toDataURL('image/png'),width:16,height:64};
}
function addPath(path,color,weight,dashed,zIndex){
  const ps=path.map(point);
  map.addOverlay(new BMap.Polyline(ps,{strokeColor:color,strokeOpacity:1,strokeWeight:weight,strokeStyle:dashed?'dashed':'solid',strokeTexture:arrowTexture(color,dashed),zIndex,enableClicking:false}));
  return ps;
}
function escape(s){return String(s).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[x])}
function drawMarker(g,labels){
  const p=point(g.position),color=g.conflict?'#b43c31':g.routes.length>1?'#263b45':g.routes[0].color;
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="6" fill="white" stroke="'+color+'" stroke-width="3"/></svg>';
  const icon=new BMap.Icon('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg),new BMap.Size(16,16),{anchor:new BMap.Size(8,8)});
  const marker=new BMap.Marker(p,{icon,title:g.name+(g.road?' · '+g.road:'')+' · '+g.routes.map(r=>r.label).join('、')});
  map.addOverlay(marker);
  if(labels){
    const label=new BMap.Label(escape(g.name),{offset:new BMap.Size(12,-9)});
    label.setStyle?.({color:'#1b3e46',border:'1px solid #ced9d8',borderRadius:'3px',fontSize:'11px',backgroundColor:'rgba(255,255,255,.92)',padding:'1px 3px'});
    marker.setLabel(label);
  }
  marker.addEventListener?.('click',()=>{if(BMap.InfoWindow)map.openInfoWindow(new BMap.InfoWindow('<strong>'+escape(g.name)+'</strong><p>'+escape(g.road||'道路未录入')+'</p><p>'+escape(g.routes.map(r=>r.label).join('、'))+'</p><p>百度现行站点坐标'+(g.conflict?' · 同路同名站坐标冲突，未合并':'')+'</p>'),p)});
  return p;
}
function isCurrent(period){return new RegExp('^'+new Date().getFullYear()+'(?:年(?:版)?)?$').test(String(period||'').trim())}
async function render(message){
  const gen=++epoch,rs=message.routes||[],request=message.request;
  status('正在加载百度地图…');
  try{await load(message.ak)}catch(e){if(gen===epoch){status(e.message);send('geo-error',{request,message:e.message})}return}
  if(gen!==epoch)return;
  if(!rs.length){map.clearOverlays();lastPoints=[];status('请保存线路或调整公司、时期筛选。');send('geo-results',{request,results:[],conflicts:[]});return}
  status('正在查询 '+rs.length+' 条线路的现行公交路径…');
  const results=[],paths=[],markers=[];
  let next=0;
  async function worker(){
    for(;;){
      if(gen!==epoch)return;
      const i=next++;if(i>=rs.length)return;
      const r=rs[i],label=(r.company?r.company+' · ':'')+r.number+(r.period?' · '+r.period:'');
      let lines=[],err='';
      try{lines=await query(r.number)}catch(_){err='百度公交查询失败或超时，请重试'}
      if(gen!==epoch)return;
      const matches=M.matchDirections(r,lines);
      for(const k of ['outbound','inbound']){
        if(message.direction!=='both'&&message.direction!==k)continue;
        const dir=k==='outbound'?'去程':'回程',m=matches[k],count=(r[k]?.stops||[]).filter(s=>M.norm(s.station)).length;
        if(!m){results.push({i,k,label,dir,kind:'missing',count,matched:0,missing:(r[k]?.stops||[]).filter(s=>M.norm(s.station)).map(s=>s.station),message:err||(!count?'未录入站点':'未找到站序相符的百度现行方向；不推测路线')});continue}
        const companyDiff=!!(M.norm(r.company)&&M.norm(m.line.company)&&M.norm(r.company)!==M.norm(m.line.company));
        const solid=m.complete&&isCurrent(r.period)&&!companyDiff;
        const show=solid||message.references;
        results.push({i,k,label,dir,kind:solid?'exact':'reference',count,matched:m.pairs.length,missing:m.missing,additional:m.additional,aliases:m.pairs.filter(p=>p.alias).map(p=>p.record.station+' ↔ '+p.station.name),provider:m.line.name,company:m.line.company,shown:show,message:solid?'站序相符 · 百度现行路径':m.complete?(companyDiff?'站序相符，但公交公司名称不同 · 仅供参考':'站序相符，但所选时期未确认是现行 · 仅供参考'):'站序不同 · 百度现行路径仅供参考'});
        if(show){
          paths.push({i,k,path:m.line.path,color:r.color,dashed:!solid});
          for(const p of m.pairs)markers.push({id:r.id,label,color:r.color,name:p.record.station,road:p.record.road,position:p.station.position});
        }
      }
    }
  }
  await Promise.all(Array.from({length:Math.min(3,rs.length)},worker));
  if(gen!==epoch)return;
  try{
    map.clearOverlays();
    const points=[];
    // Preserve true coordinates, using nested strokes when paths share a road.
    paths.sort((a,b)=>a.i-b.i||a.k.localeCompare(b.k));
    for(const p of paths)points.push(...addPath(p.path,p.color,Math.min(16,6+2*(rs.length-1-p.i)),p.dashed,20+p.i));
    const groups=M.stationGroups(markers);
    for(const g of groups)points.push(drawMarker(g,message.labels));
    lastPoints=points;
    const cameraKey=JSON.stringify([rs.map(r=>r.id),message.direction]);
    if(points.length&&lastCameraKey!==cameraKey)map.setViewport(points);
    lastCameraKey=cameraKey;
    status(points.length?'':'没有可确认的现行路径；请查看下方核对结果。');
    send('geo-results',{request,results:results.sort((a,b)=>a.i-b.i||b.k.localeCompare(a.k)),conflicts:groups.filter(g=>g.conflict).map(g=>g.name+' · '+g.road).filter((v,i,a)=>a.indexOf(v)===i)});
  }catch(_){status('百度地图绘制失败，请重新连接。');send('geo-error',{request,message:'百度地图绘制失败，请检查 SDK 版本及 AK。'})}
}
window.addEventListener('message',e=>{
  if(e.source!==parent||!parentOrigin||e.origin!==parentOrigin||!e.data)return;
  if(e.data.type==='geo-render')render(e.data);
  else if(e.data.type==='geo-fit'&&lastPoints.length)map?.setViewport(lastPoints);
  else if(e.data.type==='geo-retry'){cache.clear();lastCameraKey=''}
});
send('geo-ready');
})();
