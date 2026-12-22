/* Data-only schematic models. Coordinates are local drawing coordinates, not geography. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./core.js'));
  else root.RouteDiagram=factory(root.RouteCore);
})(typeof self!=='undefined'?self:this,function(C){
'use strict';
const txt=v=>typeof v==='string'?v.trim().normalize('NFKC'):'';
const dirs=[[1,0],[0,1],[-1,0],[0,-1]];
const mod=(n,m)=>((n%m)+m)%m;
const advance=(p,h,n)=>({x:p.x+dirs[h][0]*n,y:p.y+dirs[h][1]*n});
const pointKey=p=>p.x+','+p.y;
const movementName=d=>d===-1?'左转':d===1?'右转':Math.abs(d)===2?'掉头':'直行';
function buildRoute(direction){
  const stops=direction?.stops||[],chunks=[],records=[];
  let chunk=null,pos={x:0,y:0},heading=0,prevRoad='',pending='',gaps=0,incomplete=0,stepCount=0;
  function begin(road,note=''){
    pos={x:0,y:0};heading=0;chunk={originRoad:road,note,segments:[],stations:[],used:new Set([pointKey(pos)])};chunks.push(chunk);prevRoad=road;
  }
  function station(s,i){
    chunk.stations.push({point:{...pos},name:txt(s.station),road:txt(s.road),index:i+1});
  }
  function breakPath(reason){chunk=null;prevRoad='';pending=reason;gaps++}
  let last=stops.length;while(last&&!C.hasStopData(stops[last-1]))last--;
  for(let i=0;i<last;i++){
    const s=stops[i];
    if(!txt(s.station)||!txt(s.road)){
      if(C.hasStopData(s))incomplete++;
      if(chunk)breakPath('上一站资料不完整，以下片段未连接');
      continue;
    }
    const steps=C.stopSteps(s);
    records.push({index:i+1,station:txt(s.station),road:txt(s.road),steps:i===0?[]:steps.map(t=>({road:txt(t.road),movement:txt(t.movement)}))});
    if(!chunk){
      begin(txt(s.road),pending);pending='';station(s,i);continue;
    }
    for(let j=0;j<steps.length;j++){
      const t=steps[j],to=txt(t.road),m=C.parseMovement(t.movement,prevRoad,to);
      stepCount++;
      if(!to){breakPath('第 '+(i+1)+' 站第 '+(j+1)+' 步缺少道路名称');continue}
      if(!chunk||!prevRoad||m.kind!=='relative'){
        const reason=pending||('第 '+(i+1)+' 站第 '+(j+1)+' 步的相对转向待核对');
        if(chunk)gaps++;
        begin(to,reason);pending='';continue;
      }
      const before=heading,after=mod(heading+m.delta,4),points=[{...pos}];
      // The short approach is an illustrative piece of the previous road;
      // it puts the turn away from the station marker. No distances are inferred.
      let anchor=pos;
      if(m.delta!==0){
        anchor=advance(pos,before,48);points.push(anchor);
        if(Math.abs(m.delta)===2){
          anchor=advance(anchor,mod(before+1,4),34);points.push(anchor);
        }
      }
      let distance=152,end=advance(anchor,after,distance);
      while(chunk.used.has(pointKey(end))&&distance<608){distance+=57;end=advance(anchor,after,distance)}
      points.push(end);
      chunk.segments.push({
        from:prevRoad,road:to,movement:movementName(m.delta),delta:m.delta,points,
        label:{x:(anchor.x+end.x)/2,y:(anchor.y+end.y)/2},
        heading:after,stationIndex:i+1,stepIndex:j+1,
        intermediate:j!==steps.length-1,
      });
      chunk.used.add(pointKey(end));pos=end;heading=after;prevRoad=to;
    }
    if(!chunk){begin(txt(s.road),pending);pending=''}
    station(s,i);prevRoad=txt(s.road);
  }
  return {chunks:chunks.map(({used,...c})=>c),records,stations:records.length,stepCount,gaps,incomplete};
}

// Overlay independently recorded directions without inventing real coordinates.
const stationKey=s=>JSON.stringify([s.name,s.road]);
function chunkBounds(chunk){
  const points=chunk.segments.flatMap(s=>s.points).concat(chunk.stations.map(s=>s.point));
  return points.reduce((b,p)=>({minX:Math.min(b.minX,p.x),minY:Math.min(b.minY,p.y),maxX:Math.max(b.maxX,p.x),maxY:Math.max(b.maxY,p.y)}),{minX:0,minY:0,maxX:0,maxY:0});
}
function moveChunk(chunk,x,y){
  const move=p=>({x:p.x+x,y:p.y+y});
  return {...chunk,segments:chunk.segments.map(s=>({...s,points:s.points.map(move),label:move(s.label)})),stations:chunk.stations.map(s=>({...s,point:move(s.point)}))};
}
// Only reuse exact geometry if *each* recorded leg reverses all road steps.
function reverseGeometry(a,b){
  const n=a.stations.length;
  if(n!==b.stations.length||n<2)return null;
  const segments=[];
  for(let i=0;i<n;i++){
    if(stationKey(a.stations[n-i-1])!==stationKey(b.stations[i]))return null;
    if(!i)continue;
    const forward=a.segments.filter(s=>s.stationIndex===a.stations[n-i].index).reverse();
    const backward=b.segments.filter(s=>s.stationIndex===b.stations[i].index);
    if(!forward.length||forward.length!==backward.length)return null;
    for(let j=0;j<forward.length;j++){
      const f=forward[j],r=backward[j];
      if(f.from!==r.road||f.road!==r.from||mod(f.delta+r.delta,4)!==0)return null;
      const points=[...f.points].reverse(),last=points[points.length-1],prev=points[points.length-2];
      const heading=dirs.findIndex(([dx,dy])=>dx===Math.sign(last.x-prev.x)&&dy===Math.sign(last.y-prev.y));
      segments.push({...r,points,label:{x:(last.x+prev.x)/2,y:(last.y+prev.y)/2},heading});
    }
  }
  return {...b,segments,stations:b.stations.map((s,i)=>({...s,point:{...a.stations[n-i-1].point}}))};
}
// Each path has ordered vertices, with stations located at the end of their
// recorded leg. This also handles a fragment which begins during a multi-step leg.
function indexedPath(chunk){
  const points=[],segments=[],stations=new Map(),lengths=[];
  const add=p=>{points.push({...p});lengths.push(points.length===1?0:lengths.at(-1)+Math.hypot(p.x-points.at(-2).x,p.y-points.at(-2).y));return points.length-1};
  let cursor=0;
  const consume=()=>{const s=chunk.segments[cursor++];if(!points.length)add(s.points[0]);
    const start=points.length-1;
    for(const p of s.points.slice(1))add(p);
    segments.push({segment:s,start,end:points.length-1});
  };
  for(const st of chunk.stations){
    while(cursor<chunk.segments.length&&chunk.segments[cursor].stationIndex<=st.index)consume();
    if(!points.length)add(st.point);
    stations.set(st.index,points.length-1);
  }
  while(cursor<chunk.segments.length)consume();
  return {points,segments,stations,lengths};
}
const near=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)<1e-7;
const sameRoadStraight=s=>s.from===s.road&&s.delta===0;
function spanSignature(path,a,b){
  const forward=a<b,lo=Math.min(a,b),hi=Math.max(a,b);
  let segs=path.segments.filter(s=>s.start>=lo&&s.end<=hi).map(s=>s.segment);
  if(!forward)segs=segs.reverse().map(s=>({...s,from:s.road,road:s.from,delta:Math.abs(s.delta)===2?2:-s.delta}));
  // Extra stops on the same road do not change the physical road sequence.
  return JSON.stringify(segs.filter(s=>!sameRoadStraight(s)).map(s=>[s.from,s.road,mod(s.delta,4)]));
}
function pathMetrics(points){
  const lengths=[0];for(let i=1;i<points.length;i++)lengths.push(lengths.at(-1)+Math.hypot(points[i].x-points[i-1].x,points[i].y-points[i-1].y));
  const total=lengths.at(-1);
  function at(d){
    if(d<=0)return {...points[0]};if(d>=total)return {...points.at(-1)};
    let lo=0,hi=lengths.length-1;while(hi-lo>1){const mid=(hi+lo)>>1;if(lengths[mid]<d)lo=mid;else hi=mid}
    const a=points[lo],b=points[hi],t=(d-lengths[lo])/(lengths[hi]-lengths[lo]||1);
    return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t};
  }
  function slice(a,b){
    const out=[at(a)];for(let i=1;i<points.length-1;i++)if(lengths[i]>a+1e-7&&lengths[i]<b-1e-7)out.push({...points[i]});
    const end=at(b);if(!near(out.at(-1),end)||out.length===1)out.push(end);return out;
  }
  return {lengths,total,at,slice};
}
function segmentShape(s,points,sharedPath=false){
  let a=points[0],b=points.at(-1),longest=-1;
  for(let i=1;i<points.length;i++){const len=Math.hypot(points[i].x-points[i-1].x,points[i].y-points[i-1].y);if(len>longest){longest=len;a=points[i-1];b=points[i]}}
  return {...s,points,label:{x:(a.x+b.x)/2,y:(a.y+b.y)/2},heading:mod(Math.round(Math.atan2(b.y-a.y,b.x-a.x)/(Math.PI/2)),4),sharedPath};
}
// Reuse one already-drawn road sequence, even if one direction skips stations.
// Different road sequences between the same stations remain distinct.
function sharedSpan(placed,first,last,signature){
  for(const l of placed){
    const path=l.path,starts=l.chunk.stations.filter(s=>stationKey(s)===first),ends=l.chunk.stations.filter(s=>stationKey(s)===last);
    for(const a of starts)for(const b of ends){
      const i=path.stations.get(a.index),j=path.stations.get(b.index);
      if(i===j||spanSignature(path,i,j)!==signature)continue;
      const points=i<j?path.points.slice(i,j+1):path.points.slice(j,i+1).reverse();
      if(pathMetrics(points).total>0)return points;
    }
  }
  return null;
}
function translated(p,from,to){return {x:p.x+to.x-from.x,y:p.y+to.y-from.y}}
function alignChunk(chunk,anchors,placed){
  const path=indexedPath(chunk);if(!path.points.length)return chunk;
  const pins=[];
  for(const st of chunk.stations){
    const p=anchors.get(stationKey(st));if(p)pins.push({at:path.stations.get(st.index),point:p,key:stationKey(st)});
  }
  if(!pins.length)return chunk;
  const mapped=path.points.map(p=>({...p})),pieces=new Map(),shared=new Set();
  const first=pins[0],last=pins.at(-1);
  for(let i=0;i<=first.at;i++)mapped[i]=translated(path.points[i],path.points[first.at],first.point);
  for(let i=last.at;i<path.points.length;i++)mapped[i]=translated(path.points[i],path.points[last.at],last.point);
  for(let k=1;k<pins.length;k++){
    const a=pins[k-1],b=pins[k],lo=a.at,hi=b.at;
    if(lo===hi)continue;
    const source=path.points.slice(lo,hi+1),metric=pathMetrics(source);
    const reuse=sharedSpan(placed,a.key,b.key,spanSignature(path,lo,hi));
    if(reuse){
      const target=pathMetrics(reuse);
      const base=i=>metric.total?metric.lengths[i-lo]/metric.total*target.total:0;
      // Different stop names may fall at the same illustrative midpoint when
      // directions have different extra stops. Keep them distinguishable by
      // sliding only unshared stops along the common path, in travel order.
      const inner=chunk.stations.map(s=>({s,i:path.stations.get(s.index)})).filter(({i})=>i>lo&&i<hi);
      const occupied=placed.flatMap(l=>l.chunk.stations).map(s=>({key:stationKey(s),point:s.point}));
      const controls=[{i:lo,d:0}];
      for(let n=0;n<inner.length;n++){
        const {s,i}=inner[n],d=base(i),min=controls.at(-1).d,max=n+1<inner.length?base(inner[n+1].i):target.total;
        const free=x=>{const p=target.at(x);return occupied.every(o=>o.key===stationKey(s)||Math.hypot(o.point.x-p.x,o.point.y-p.y)>=30)};
        let selected=d;
        if(!free(d))for(const shift of [36,-36,55,-55,72,-72,18,-18]){
          const c=d+shift;if(c>min+16&&c<max-16&&free(c)){selected=c;break}
        }
        controls.push({i,d:selected});occupied.push({key:stationKey(s),point:target.at(selected)});
      }
      controls.push({i:hi,d:target.total});
      let control=1;
      const distances=new Map();
      for(let i=lo;i<=hi;i++){
        while(control<controls.length-1&&i>controls[control].i)control++;
        const a=controls[control-1],b=controls[control],den=base(b.i)-base(a.i);
        const t=den?(base(i)-base(a.i))/den:0;
        distances.set(i,a.d+(b.d-a.d)*t);
      }
      const distance=i=>distances.get(i);
      for(let i=lo;i<=hi;i++)mapped[i]=target.at(distance(i));
      for(const seg of path.segments)if(seg.start>=lo&&seg.end<=hi){
        const points=target.slice(distance(seg.start),distance(seg.end));pieces.set(seg,points);shared.add(seg);
      }
    }else{
      const p=source[0],q=source.at(-1),dx=q.x-p.x,dy=q.y-p.y,ax=b.point.x-a.point.x,ay=b.point.y-a.point.y,den=dx*dx+dy*dy;
      // A similarity transform preserves recorded turn angles in a diverging
      // span. A closed loop is kept visible instead of collapsing to a point.
      const rigid=den>1e-7&&Math.hypot(ax,ay)>1e-7;
      const u=rigid?(ax*dx+ay*dy)/den:1,v=rigid?(ay*dx-ax*dy)/den:0;
      for(let i=lo;i<=hi;i++){
        const old=path.points[i],x=old.x-p.x,y=old.y-p.y,t=metric.total?metric.lengths[i-lo]/metric.total:(i-lo)/(hi-lo);
        mapped[i]={x:a.point.x+u*x-v*y+(rigid?0:(ax-dx)*t),y:a.point.y+v*x+u*y+(rigid?0:(ay-dy)*t)};
      }
      // When an outbound/return loop visits the same stop again, a purely
      // straight recorded span cannot be collapsed; draw a small loop.
      if(near(a.point,b.point)&&mapped.slice(lo,hi+1).every(p=>near(p,a.point))){
        for(let i=lo+1;i<hi;i++){const t=(i-lo)/(hi-lo);mapped[i]={x:a.point.x+90*Math.sin(Math.PI*t),y:a.point.y+50*Math.sin(2*Math.PI*t)}}
        if(hi===lo+1){const seg=path.segments.find(s=>s.start===lo&&s.end===hi);if(seg)pieces.set(seg,[a.point,{x:a.point.x+64,y:a.point.y-44},{x:a.point.x+64,y:a.point.y+44},b.point])}
      }
    }
    // Copy the actual anchor values, not floating point approximations.
    mapped[lo]={...a.point};mapped[hi]={...b.point};
  }
  for(const pin of pins)mapped[pin.at]={...pin.point};
  return {...chunk,stations:chunk.stations.map(st=>({...st,point:{...mapped[path.stations.get(st.index)]}})),segments:path.segments.map(s=>{
    const points=pieces.has(s)?pieces.get(s).map(p=>({...p})):mapped.slice(s.start,s.end+1).map(p=>({...p}));
    points[0]={...mapped[s.start]};points[points.length-1]={...mapped[s.end]};
    return segmentShape(s.segment,points,shared.has(s));
  })};
}
function stationHeading(chunk,st){
  const arriving=chunk.segments.filter(s=>s.stationIndex===st.index).at(-1);
  if(arriving)return arriving.heading;
  const next=chunk.segments.find(s=>s.stationIndex>st.index);
  return next?mod(next.heading-next.delta,4):null;
}
function buildOverlay(route){
  const outbound=buildRoute(route.outbound),inbound=buildRoute(route.inbound),layers=[],placed=[],anchors=new Map(),headings=new Map();
  let bottom=-300,exactReverse=false,anchored=0,unanchored=0;
  function remember(chunk,direction,aligned){
    layers.push({direction,chunk,aligned});placed.push({chunk,path:indexedPath(chunk)});
    for(const s of chunk.stations){const key=stationKey(s);if(!anchors.has(key)){anchors.set(key,s.point);headings.set(key,stationHeading(chunk,s))}}
    bottom=Math.max(bottom,chunkBounds(chunk).maxY);
  }
  function place(chunk,direction){
    const matches=chunk.stations.filter(s=>anchors.has(stationKey(s)));
    let moved;
    if(!matches.length){
      const b=chunkBounds(chunk);moved=moveChunk(chunk,-b.minX,bottom+300-b.minY);
      bottom+=300+b.maxY-b.minY;
    }else{
      let best=null;
      for(let turn=0;turn<4;turn++){
        const rotated=rotateRouteChunk(chunk,turn);
        const pairs=rotated.stations.filter(s=>anchors.has(stationKey(s))).map(s=>{
          const key=stationKey(s),a=anchors.get(key),from=headings.get(key),to=stationHeading(rotated,s);
          const penalty=from===null||to===null?0:mod(from+(direction==='inbound'?2:0)-to,4);
          return {x:a.x-s.point.x,y:a.y-s.point.y,penalty:Math.min(penalty,4-penalty)};
        });
        const penalty=pairs.reduce((n,p)=>n+p.penalty,0);
        for(const p of pairs){
          let equal=0,error=0;
          for(const q of pairs){const d=(p.x-q.x)**2+(p.y-q.y)**2;if(d<.01)equal++;error+=d}
          if(!best||equal>best.equal||equal===best.equal&&(error<best.error||error===best.error&&penalty<best.penalty))best={turn,x:p.x,y:p.y,equal,error,penalty};
        }
      }
      moved=moveChunk(rotateRouteChunk(chunk,best.turn),best.x,best.y);
    }
    // Same road + same station is a single identity, including later visits.
    // Different roads with the same station name remain independent.
    const pins=new Map(anchors),counts=new Map();
    for(const s of moved.stations){const k=stationKey(s);counts.set(k,(counts.get(k)||0)+1)}
    for(const s of moved.stations){const k=stationKey(s);if(counts.get(k)>1&&!pins.has(k))pins.set(k,s.point)}
    moved=alignChunk(moved,pins,placed);
    remember(moved,direction,!!matches.length);
    return !!matches.length;
  }
  outbound.chunks.forEach(c=>place(c,'outbound'));
  for(const c of inbound.chunks){
    const reverse=outbound.chunks.length===1&&inbound.chunks.length===1?reverseGeometry(layers[0].chunk,c):null;
    if(reverse){remember(reverse,'inbound',true);exactReverse=true;anchored++;continue}
    if(place(c,'inbound'))anchored++;else unanchored++;
  }
  return {outbound,inbound,layers,exactReverse,anchored,unanchored};
}
// Offset a drawn lane to the right of travel, preserving right-angle joins.
function offsetPolyline(points,offset){
  if(!offset||points.length<2)return points;
  const normal=(a,b)=>{const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy)||1;return {x:-dy/len,y:dx/len}};
  return points.map((p,i)=>{
    const a=i?normal(points[i-1],p):normal(p,points[i+1]);
    const b=i+1<points.length?normal(p,points[i+1]):a;
    const factor=1+a.x*b.x+a.y*b.y;
    return {x:p.x+offset*(factor>.01?(a.x+b.x)/factor:a.x),y:p.y+offset*(factor>.01?(a.y+b.y)/factor:a.y)};
  });
}
// A whole-network graph uses *recorded text identity*, not a guessed coordinate.
// Same-name road nodes are shared; same-name stations on different roads are not.
function buildNetwork(routes){
  const nodes=new Map(),edges=new Map();
  const routeList=routes.map((r,index)=>({id:r.id,number:r.number,company:C.companyKey(r),index}));
  const getNode=(type,name,road='')=>{
    const id=JSON.stringify([type,name,road]);
    if(!nodes.has(id))nodes.set(id,{id,type,name,road,routeIds:new Set()});
    return nodes.get(id);
  };
  const roadNode=(name,route)=>{
    if(!name)return null;
    const n=getNode('road',name);n.routeIds.add(route.id);return n;
  };
  const edge=(a,b,type,route,key,movement,known)=>{
    if(!a||!b||a.id===b.id)return;
    const ids=[a.id,b.id].sort(),id=JSON.stringify([type,...ids]);
    if(!edges.has(id))edges.set(id,{id,a:ids[0],b:ids[1],type,refs:new Map(),known:false});
    const e=edges.get(id),refKey=JSON.stringify([route.id,key,movement,a.id,b.id]);
    e.refs.set(refKey,{id:route.id,number:route.number,company:C.companyKey(route),direction:key,movement,from:a.id,to:b.id,known});
    e.known=e.known||known;
  };
  for(const route of routes){
    for(const key of ['outbound','inbound']){
      let prev=null,prevName='';
      for(let i=0;i<route[key].stops.length;i++){
        const s=route[key].stops[i],name=txt(s.station),road=txt(s.road);
        if(!name||!road){prev=null;prevName='';continue}
        if(i>0){
          for(const step of C.stopSteps(s)){
            const n=roadNode(txt(step.road),route);
            if(!n){prev=null;prevName='';continue}
            const m=C.parseMovement(step.movement,prevName,n.name);
            if(prev)edge(prev,n,'road',route,key,m.kind==='relative'?movementName(m.delta):txt(step.movement)||'转向未填',m.kind==='relative');
            prev=n;prevName=n.name;
          }
        }
        const r=roadNode(road,route),station=getNode('station',name,road);
        station.routeIds.add(route.id);
        edge(r,station,'station',route,key,'停靠',true);
        prev=r;prevName=road;
      }
    }
  }
  const list=[...nodes.values()].map(n=>({...n,routeIds:[...n.routeIds]}));
  const connections=[...edges.values()].map(e=>({...e,refs:[...e.refs.values()]}));
  const byId=new Map(list.map(n=>[n.id,n])),links=new Map(list.map(n=>[n.id,new Set()]));
  for(const e of connections){links.get(e.a).add(e.b);links.get(e.b).add(e.a)}
  const visited=new Set(),components=[],componentOf=new Map();
  // High-degree road nodes are reliable *layout* roots, not central locations.
  const roots=[...list].sort((a,b)=>(b.type==='road')-(a.type==='road')||links.get(b.id).size-links.get(a.id).size||a.name.localeCompare(b.name,'zh-CN'));
  for(const root of roots){
    if(visited.has(root.id))continue;
    const level=new Map([[root.id,0]]),queue=[root.id],layers=[];
    visited.add(root.id);
    for(let i=0;i<queue.length;i++){
      const id=queue[i],l=level.get(id);(layers[l]||=[]).push(id);
      for(const n of links.get(id)){if(visited.has(n))continue;visited.add(n);level.set(n,l+1);queue.push(n)}
    }
    let width=0,maxLayer=0;const positions=new Map(),placedOrder=new Map();
    for(let l=0;l<layers.length;l++){
      const ids=layers[l];
      if(l){
        const anchor=id=>{const p=[...links.get(id)].filter(x=>placedOrder.has(x));return p.length?p.reduce((a,x)=>a+placedOrder.get(x),0)/p.length:Infinity};
        ids.sort((a,b)=>anchor(a)-anchor(b)||byId.get(a).name.localeCompare(byId.get(b).name,'zh-CN'));
      }
      maxLayer=Math.max(maxLayer,ids.length);
      for(let j=0;j<ids.length;j++){positions.set(ids[j],{x:114+l*245,y:52+j*76});placedOrder.set(ids[j],j)}
      width=Math.max(width,228+l*245);
    }
    const index=components.length;
    queue.forEach(id=>componentOf.set(id,index));
    components.push({nodes:queue.map(id=>({...byId.get(id),...positions.get(id)})),edges:[],width:Math.max(360,width),height:Math.max(150,90+maxLayer*76)});
  }
  for(const e of connections)components[componentOf.get(e.a)].edges.push(e);
  return {routes:routeList,components,nodes:list.length,roads:list.filter(x=>x.type==='road').length,stations:list.filter(x=>x.type==='station').length,edges:connections.length};
}
// Clockwise quarter-turns in screen coordinates. Never mutate recorded route data.
function rotatePoint(point,turns){
  const {x,y}=point;
  switch(mod(turns,4)){
    case 1:return {x:-y,y:x};
    case 2:return {x:-x,y:-y};
    case 3:return {x:y,y:-x};
    default:return {x,y};
  }
}
function rotateRouteChunk(chunk,turns){
  return {...chunk,segments:chunk.segments.map(s=>({...s,points:s.points.map(p=>rotatePoint(p,turns)),label:rotatePoint(s.label,turns),heading:mod(s.heading+turns,4)})),stations:chunk.stations.map(s=>({...s,point:rotatePoint(s.point,turns)}))};
}
function rotateNetworkLayout(component,turns){
  turns=mod(turns,4);
  if(!turns||!component.nodes.length)return component;
  // Exchange the horizontal/vertical grid spacing for quarter turns, leaving
  // enough room for the upright road and station labels in the new layout.
  const nodes=component.nodes.map(n=>{
    const p=turns%2?{x:n.x*76/245,y:n.y*245/76}:{x:n.x,y:n.y};
    return {...n,...rotatePoint(p,turns)};
  });
  const [minX,minY,maxX,maxY]=nodes.reduce((b,n)=>[Math.min(b[0],n.x),Math.min(b[1],n.y),Math.max(b[2],n.x),Math.max(b[3],n.y)],[Infinity,Infinity,-Infinity,-Infinity]);
  return {...component,nodes:nodes.map(n=>({...n,x:Math.round(n.x-minX+114),y:Math.round(n.y-minY+52)})),width:Math.max(360,Math.ceil(maxX-minX+228)),height:Math.max(150,Math.ceil(maxY-minY+116))};
}
// One shared, non-repeating color per route across the two drawing views.
const baseColors=['#176d73','#bf573b','#6651a9','#4277ac','#8c6512','#ba437a','#507c37','#596574','#a83a36','#1f4ca6','#7c3c97','#99643d'];
function hslColor(h,s,l){
  const f=n=>{const k=(n+h/30)%12,a=s*Math.min(l,1-l);return Math.round(255*(l-a*Math.max(-1,Math.min(k-3,9-k,1)))).toString(16).padStart(2,'0')};
  return '#'+f(0)+f(8)+f(4);
}
function routeColors(count){
  const colors=baseColors.slice(0,count),used=new Set(colors);
  let n=0;
  while(colors.length<count){
    const color=hslColor((19+n*137.507764)%360,[.72,.62,.83,.49,.92][Math.floor(n/19)%5],[.36,.43,.31,.47,.39][Math.floor(n/7)%5]);
    if(!used.has(color)){colors.push(color);used.add(color)}
    n++;
  }
  return colors;
}
// A triangle centered along the actual travel segment. Drawing coordinates
// are recomputed after rotation, so the arrow always follows the path.
function arrowPoints(a,b,t=.5,direction=1,length=12,width=7){
  const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
  if(!len)return [];
  const cx=a.x+dx*t,cy=a.y+dy*t,ux=dx/len*direction,uy=dy/len*direction;
  return [{x:cx+ux*length/2,y:cy+uy*length/2},{x:cx-ux*length/2-uy*width/2,y:cy-uy*length/2+ux*width/2},{x:cx-ux*length/2+uy*width/2,y:cy-uy*length/2-ux*width/2}];
}
function edgeDirections(edge,routeId){
  if(edge.type!=='road')return [];
  const refs=edge.refs.filter(r=>r.id===routeId);
  return [1,-1].filter(d=>refs.some(r=>d===1?r.from===edge.a&&r.to===edge.b:r.from===edge.b&&r.to===edge.a));
}
// Map-style camera; all coordinates are screen CSS pixels. Keep the same
// world point under the pointer through a zoom, rather than resizing at top-left.
const MIN_ZOOM=.005,MAX_ZOOM=8;
function zoomCamera(camera,next,point){
  const zoom=Math.max(MIN_ZOOM,Math.min(MAX_ZOOM,next));
  const ratio=zoom/camera.zoom;
  return {zoom,x:point.x-(point.x-camera.x)*ratio,y:point.y-(point.y-camera.y)*ratio};
}
function clampCamera(camera,viewport,content){
  const axis=(p,frame,size)=>{
    const remain=Math.min(48,frame/2,size/2);
    return Math.max(remain-size,Math.min(frame-remain,p));
  };
  return {...camera,x:axis(camera.x,viewport.width,content.width*camera.zoom),y:axis(camera.y,viewport.height,content.height*camera.zoom)};
}
return {buildRoute,buildOverlay,offsetPolyline,buildNetwork,rotatePoint,rotateRouteChunk,rotateNetworkLayout,routeColors,arrowPoints,edgeDirections,zoomCamera,clampCamera,MIN_ZOOM,MAX_ZOOM};
});
