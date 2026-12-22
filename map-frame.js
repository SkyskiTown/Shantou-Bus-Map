/* Run provider scripts in a sandboxed frame without access to the editor's
 * origin, GitHub token, IndexedDB, or saved project. */
(()=>{'use strict';
const M=BaiduRouteMatch,tip=document.getElementById('frame-status');
const parentOrigin=(()=>{try{return new URL(document.referrer).origin}catch(_){return ''}})();
const send=(type,data={})=>parent.postMessage({type,...data},parentOrigin||'*');
const status=s=>{tip.textContent=s;tip.hidden=!s};
let provider=null,map=null,loadPromise=null,epoch=0,lastCameraKey='',lastPoints=[];
const isAmap=()=>provider==='amap',providerName=()=>isAmap()?'高德':'百度';
const cache=new Map();
function load(message){
  // A different provider always gets a freshly sandboxed frame and different
  // credentials; provider coordinates and query caches are never mixed.
  const requested=message.provider==='amap'?'amap':'baidu';
  if(provider&&requested!==provider)return Promise.reject(Error('切换地图来源后请重新授权。'));
  provider=requested;
  if(loadPromise)return loadPromise;
  if(isAmap()){
    loadPromise=loadAmap(message.ak,message.security);
    return loadPromise;
  }
  const ak=message.ak;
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
function loadAmap(key,security){
  return new Promise((resolve,reject)=>{
    if(!key||!security){reject(Error('高德地图需要 Web端 Key 和安全密钥。'));return}
    const timer=setTimeout(()=>reject(Error('高德地图初始化超时，请检查 Web端 Key、安全密钥、域名白名单和网络。')),25000);
    // This is the official client-side development configuration. The
    // user supplies it at runtime; it is never part of the published code.
    window._AMapSecurityConfig={securityJsCode:security};
    window.geoAmapReady=()=>{
      if(!window.AMap?.Map){clearTimeout(timer);reject(Error('高德地图 SDK 未成功加载。'));return}
      try{
        map=new AMap.Map('provider-map',{center:[116.710,23.365],zoom:12,viewMode:'2D',resizeEnable:true,dragEnable:true,scrollWheel:true,touchZoom:true});
        AMap.plugin(['AMap.LineSearch','AMap.ToolBar','AMap.Scale'],()=>{
          clearTimeout(timer);
          if(!AMap.LineSearch){reject(Error('高德地图公交查询插件未成功加载。'));return}
          if(AMap.ToolBar)map.addControl(new AMap.ToolBar());
          if(AMap.Scale)map.addControl(new AMap.Scale());
          status('');send('geo-status',{message:'已加载高德地图，正在核对线路…'});resolve();
        });
      }catch(_){clearTimeout(timer);reject(Error('高德地图初始化失败，请检查凭据、域名白名单和浏览器环境。'))}
    };
    const script=document.createElement('script');
    script.src='https://webapi.amap.com/maps?v=2.0&key='+encodeURIComponent(key)+'&callback=geoAmapReady';
    script.onerror=()=>{clearTimeout(timer);reject(Error('高德地图加载失败，请检查网络及 Key。'))};
    document.head.append(script);
  });
}
function amapPoint(p){
  if(!p)return null;
  const lng=Number(Array.isArray(p)?p[0]:typeof p.getLng==='function'?p.getLng():p.lng),lat=Number(Array.isArray(p)?p[1]:typeof p.getLat==='function'?p.getLat():p.lat);
  return Number.isFinite(lng)&&Number.isFinite(lat)?{lng,lat}:null;
}
function queryAmap(key){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('高德公交线路查询超时')),12000);
    try{
      const service=new AMap.LineSearch({city:'汕头市',pageIndex:1,pageSize:20,extensions:'all'});
      service.search(key+'路',(state,result)=>{
        clearTimeout(timer);
        if(state==='no_data'){resolve([]);return}
        if(state!=='complete'||!Array.isArray(result?.lineInfo)){reject(Error('高德公交查询失败'));return}
        const lines=result.lineInfo.map(l=>({
          name:String(l.name||''),company:String(l.company||''),
          stations:(l.via_stops||[]).map(s=>({name:String(s.name||''),position:amapPoint(s.location)})),
          path:(l.path||[]).map(amapPoint)
        })).filter(l=>M.lineMatches(key,l.name));
        resolve(lines);
      });
    }catch(_){clearTimeout(timer);reject(Error('高德公交查询失败'))}
  });
}
function clearMap(){if(isAmap())map.clearMap();else map.clearOverlays()}
function fitMap(points){if(!points.length)return;if(isAmap())map.setFitView(null,true,[35,35,35,35],17);else map.setViewport(points)}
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
    if(isAmap())return queryAmap(key);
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
const point=p=>isAmap()?[p.lng,p.lat]:new BMap.Point(p.lng,p.lat);
function arrowTexture(color,dashed){
  const canvas=document.createElement('canvas');canvas.width=16;canvas.height=64;
  const c=canvas.getContext('2d');c.fillStyle=color;c.fillRect(0,0,16,dashed?45:64);
  c.strokeStyle='#fff';c.lineWidth=2.8;c.lineCap='round';c.lineJoin='round';
  c.beginPath();c.moveTo(4,25);c.lineTo(8,19);c.lineTo(12,25);c.stroke();
  return {url:canvas.toDataURL('image/png'),width:16,height:64};
}
function addPath(path,color,weight,dashed,zIndex){
  const ps=path.map(point);
  if(isAmap()){
    map.add(new AMap.Polyline({path:ps,strokeColor:color,strokeOpacity:1,strokeWeight:Math.max(7,weight),strokeStyle:dashed?'dashed':'solid',strokeDasharray:[10,6],showDir:true,zIndex,bubble:true,geodesic:false}));
    return ps;
  }
  map.addOverlay(new BMap.Polyline(ps,{strokeColor:color,strokeOpacity:1,strokeWeight:weight,strokeStyle:dashed?'dashed':'solid',strokeTexture:arrowTexture(color,dashed),zIndex,enableClicking:false}));
  return ps;
}
function escape(s){return String(s).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[x])}
function drawMarker(g,labels){
  const p=point(g.position),color=g.conflict?'#b43c31':g.routes.length>1?'#263b45':g.routes[0].color;
  if(isAmap()){
    const marker=new AMap.Marker({position:p,anchor:'center',zIndex:100,title:g.name+(g.road?' · '+g.road:'')+' · '+g.routes.map(r=>r.label).join('、'),
      content:'<div style="box-sizing:border-box;width:15px;height:15px;background:white;border:3px solid '+color+';border-radius:50%"></div>'});
    if(labels)marker.setLabel({direction:'right',offset:new AMap.Pixel(4,0),content:escape(g.name)});
    if(marker.on&&AMap.InfoWindow)marker.on('click',()=>new AMap.InfoWindow({content:'<strong>'+escape(g.name)+'</strong><p>'+escape(g.road||'道路未录入')+'</p><p>'+escape(g.routes.map(r=>r.label).join('、'))+'</p><p>高德现行站点坐标'+(g.conflict?' · 同路同名站坐标冲突，未合并':'')+'</p>'}).open(map,p));
    map.add(marker);return p;
  }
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
  status('正在加载'+(message.provider==='amap'?'高德':'百度')+'地图…');
  try{await load(message)}catch(e){if(gen===epoch){status(e.message);send('geo-error',{request,message:e.message})}return}
  if(gen!==epoch)return;
  if(!rs.length){clearMap();lastPoints=[];status('请保存线路或调整公司、时期筛选。');send('geo-results',{request,results:[],conflicts:[]});return}
  status('正在查询 '+rs.length+' 条线路的现行公交路径…');
  const results=[],paths=[],markers=[];
  let next=0;
  async function worker(){
    for(;;){
      if(gen!==epoch)return;
      const i=next++;if(i>=rs.length)return;
      const r=rs[i],label=(r.company?r.company+' · ':'')+r.number+(r.period?' · '+r.period:'');
      let lines=[],err='';
      try{lines=await query(r.number)}catch(_){err=providerName()+'公交查询失败或超时，请检查授权后重试'}
      if(gen!==epoch)return;
      const matches=M.matchDirections(r,lines);
      for(const k of ['outbound','inbound']){
        if(message.direction!=='both'&&message.direction!==k)continue;
        const dir=k==='outbound'?'去程':'回程',m=matches[k],count=(r[k]?.stops||[]).filter(s=>M.norm(s.station)).length;
        if(!m){results.push({i,k,label,dir,kind:'missing',count,matched:0,missing:(r[k]?.stops||[]).filter(s=>M.norm(s.station)).map(s=>s.station),message:err||(!count?'未录入站点':'未找到站序相符的'+providerName()+'现行方向；不推测路线')});continue}
        const companyDiff=!!(M.norm(r.company)&&M.norm(m.line.company)&&M.norm(r.company)!==M.norm(m.line.company));
        const solid=m.complete&&isCurrent(r.period)&&!companyDiff;
        const show=solid||message.references;
        results.push({i,k,label,dir,kind:solid?'exact':'reference',count,matched:m.pairs.length,missing:m.missing,additional:m.additional,aliases:m.pairs.filter(p=>p.alias).map(p=>p.record.station+' ↔ '+p.station.name),provider:m.line.name,company:m.line.company,shown:show,message:solid?'站序相符 · '+providerName()+'现行路径':m.complete?(companyDiff?'站序相符，但公交公司名称不同 · 仅供参考':'站序相符，但所选时期未确认是现行 · 仅供参考'):'站序不同 · '+providerName()+'现行路径仅供参考'});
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
    clearMap();
    const points=[];
    // Preserve true coordinates, using nested strokes when paths share a road.
    paths.sort((a,b)=>a.i-b.i||a.k.localeCompare(b.k));
    for(const p of paths)points.push(...addPath(p.path,p.color,Math.min(16,6+2*(rs.length-1-p.i)),p.dashed,20+p.i));
    const groups=M.stationGroups(markers);
    for(const g of groups)points.push(drawMarker(g,message.labels));
    lastPoints=points;
    const cameraKey=JSON.stringify([rs.map(r=>r.id),message.direction]);
    if(points.length&&lastCameraKey!==cameraKey)fitMap(points);
    lastCameraKey=cameraKey;
    status(points.length?'':'没有可确认的现行路径；请查看下方核对结果。');
    send('geo-results',{request,results:results.sort((a,b)=>a.i-b.i||b.k.localeCompare(a.k)),conflicts:groups.filter(g=>g.conflict).map(g=>g.name+' · '+g.road).filter((v,i,a)=>a.indexOf(v)===i)});
  }catch(_){status(providerName()+'地图绘制失败，请重新连接。');send('geo-error',{request,message:providerName()+'地图绘制失败，请检查 SDK 版本及授权。'})}
}
window.addEventListener('message',e=>{
  if(e.source!==parent||!parentOrigin||e.origin!==parentOrigin||!e.data)return;
  if(e.data.type==='geo-render')render(e.data);
  else if(e.data.type==='geo-fit'&&lastPoints.length)fitMap(lastPoints);
  else if(e.data.type==='geo-retry'){cache.clear();lastCameraKey=''}
});
send('geo-ready');
})();
