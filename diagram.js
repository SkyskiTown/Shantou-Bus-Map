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
      const heading=mod(Math.round(Math.atan2(last.y-prev.y,last.x-prev.x)/(Math.PI/2)),4);
      segments.push({...r,points,label:{x:(last.x+prev.x)/2,y:(last.y+prev.y)/2},heading,sharedPath:true,corridorIds:f.corridorIds?.slice().reverse()});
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
        const free=x=>{const p=target.at(x);return occupied.every(o=>o.key===stationKey(s)||Math.hypot(o.point.x-p.x,o.point.y-p.y)>=STATION_CLEARANCE)};
        let selected=d;
        if(!free(d))for(const shift of [46,-46,64,-64,82,-82,100,-100,23,-23]){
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
// A drawing coordinate is never evidence of a common station or road. Keep
// different station identities a full marker diameter apart, even if alignment
// (or an extra stop on a common road) initially puts them at the same point.
const STATION_CLEARANCE=46;
function separateStations(chunk,anchors,placed){
  const positions=new Map(anchors),path=indexedPath(chunk),controls=[];
  const earlier=placed.flatMap(l=>l.chunk.segments.flatMap(s=>s.points.slice(1).map((p,i)=>[s.points[i],p])));
  for(const st of chunk.stations){
    const key=stationKey(st),at=path.stations.get(st.index);
    if(!positions.has(key)){
      const p=st.point,shared=path.segments.some(s=>s.segment.sharedPath&&(s.start===at||s.end===at));
      const free=q=>[...positions.values()].every(v=>Math.hypot(v.x-q.x,v.y-q.y)>=STATION_CLEARANCE-1e-6)&&
        (shared||earlier.every(([a,b])=>pointSegmentDistance(q,a,b)>=24));
      let chosen=p;
      if(!free(p)){
        // Search concentric rings, preferring nearby positions rather than
        // shifting a previously established common station.
        search:for(let r=STATION_CLEARANCE;;r+=STATION_CLEARANCE)for(let k=0;k<16;k++){
          const angle=k*Math.PI/8,q={x:p.x+r*Math.cos(angle),y:p.y+r*Math.sin(angle)};
          if(free(q)){chosen=q;break search}
        }
      }
      positions.set(key,chosen);
    }
    const q=positions.get(key),p=path.points[at];
    controls.push({at,dx:q.x-p.x,dy:q.y-p.y});
  }
  if(!controls.some(c=>Math.hypot(c.dx,c.dy)>1e-7))return chunk;
  const mapped=path.points.map((p,i)=>{
    let n=controls.findIndex(c=>c.at>=i);
    const a=n<=0?(n<0?controls.at(-1):controls[0]):controls[n-1],b=n<0?a:controls[n];
    const d=path.lengths[b.at]-path.lengths[a.at],t=a===b?0:d?(path.lengths[i]-path.lengths[a.at])/d:(i-a.at)/(b.at-a.at||1);
    return {x:p.x+a.dx+(b.dx-a.dx)*t,y:p.y+a.dy+(b.dy-a.dy)*t};
  });
  for(const st of chunk.stations)mapped[path.stations.get(st.index)]={...positions.get(stationKey(st))};
  return {...chunk,stations:chunk.stations.map(st=>({...st,point:{...positions.get(stationKey(st))}})),
    segments:path.segments.map(({segment,start,end})=>{
      const points=mapped.slice(start,end+1),unchanged=points.every((p,i)=>near(p,segment.points[i]));
      return unchanged?segment:segmentShape(segment,points,false);
    })};
}
function edgeCoverage(a,b,c,d){
  const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
  if(len<1e-7)return null;
  const ux=dx/len,uy=dy/len,normal=p=>-uy*(p.x-a.x)+ux*(p.y-a.y);
  if(Math.abs(normal(c))>1e-5||Math.abs(normal(d))>1e-5)return null;
  const project=p=>ux*(p.x-a.x)+uy*(p.y-a.y),lo=Math.min(project(c),project(d)),hi=Math.max(project(c),project(d));
  return {len,lo,hi,overlap:Math.min(len,hi)-Math.max(0,lo)};
}
function corridorsClash(a,b,c,d){
  const exact=edgeCoverage(a,b,c,d);
  if(exact&&exact.overlap>1e-5)return true;
  const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy),other=Math.hypot(d.x-c.x,d.y-c.y);
  if(len<1e-7||other<1e-7)return false;
  const ux=dx/len,uy=dy/len;
  if(Math.abs(ux*(d.y-c.y)-uy*(d.x-c.x))/other>.025)return false;
  const normal=p=>-uy*(p.x-a.x)+ux*(p.y-a.y),project=p=>ux*(p.x-a.x)+uy*(p.y-a.y);
  if(Math.max(Math.abs(normal(c)),Math.abs(normal(d)))>=12)return false;
  return Math.min(len,Math.max(project(c),project(d)))-Math.max(0,Math.min(project(c),project(d)))>16;
}
function pointSegmentDistance(p,a,b){
  const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));
  return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
}
// Only spans explicitly verified by sharedSpan (or exact reversal) may reuse
// another corridor ID. Any coincident unverified segment is bent away while
// keeping station/turn endpoints attached. Ordinary point crossings are not
// shared corridors. Geometry here is schematic, not surveyed street geometry.
function separateCorridors(chunk,placed){
  const prior=[],occupied=[];
  for(const l of placed){
    occupied.push(...l.chunk.stations.map(s=>s.point));
    for(const s of l.chunk.segments)for(let i=1;i<s.points.length;i++)prior.push({a:s.points[i-1],b:s.points[i],id:s.corridorIds?.[i-1]});
  }
  const seen=[...prior],markers=occupied.concat(chunk.stations.map(s=>s.point));
  let serial=0;
  const newId=()=>placed.length+':'+serial++;
  function free(a,b){
    if(near(a,b))return true;
    return !seen.some(e=>corridorsClash(a,b,e.a,e.b))&&
      !markers.some(p=>!near(p,a)&&!near(p,b)&&pointSegmentDistance(p,a,b)<20);
  }
  // Choose a parallel offset with tapered joins. A segment may cross a
  // different path at an isolated point, but must not run down its centerline.
  function detour(a,b){
    if(free(a,b))return [a,b];
    const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy),ux=dx/len,uy=dy/len;
    const taper=Math.min(28,len*.27);
    for(let offset=46;offset<=460;offset+=23)for(const sign of [1,-1]){
      const n=offset*sign,points=[a,{x:a.x+ux*taper-uy*n,y:a.y+uy*taper+ux*n},{x:b.x-ux*taper-uy*n,y:b.y-uy*taper+ux*n},b];
      if(points.slice(1).every((p,i)=>free(points[i],p)))return points;
    }
    // If the local corridor is very congested, choose another two-bend
    // orientation. A finite set of existing line segments cannot block all
    // possible offsets; test for exact centerline conflicts before accepting.
    for(let k=1;;k++){
      const t=.25+(k%11)*.05,n=(k%2?1:-1)*(460+k*23),mid={x:a.x+dx*t-uy*n,y:a.y+dy*t+ux*n};
      const points=[a,mid,b];
      const clear=(p,q)=>!seen.some(e=>corridorsClash(p,q,e.a,e.b));
      if(clear(a,mid)&&clear(mid,b))return points;
    }
  }
  return {...chunk,segments:chunk.segments.map(s=>{
    const points=[s.points[0]],corridorIds=[];
    for(let i=1;i<s.points.length;i++){
      const a=s.points[i-1],b=s.points[i];
      if(near(a,b))continue;
      const source=s.sharedPath&&prior.find(e=>{
        const c=edgeCoverage(a,b,e.a,e.b);return e.id!=null&&c&&c.overlap>=c.len-1e-5;
      });
      const shape=source?[a,b]:detour(a,b);
      for(let j=1;j<shape.length;j++){
        const id=source?source.id:newId(),p=shape[j-1],q=shape[j];
        points.push(q);corridorIds.push(id);seen.push({a:p,b:q,id});
      }
    }
    // Degenerate source edges are retained only if no drawable edge exists.
    if(points.length===1){points.push(s.points.at(-1));corridorIds.push(newId())}
    const result=segmentShape(s,points,s.sharedPath&&corridorIds.every(id=>prior.some(e=>e.id===id)));
    return {...result,corridorIds};
  })};
}
function finishChunk(chunk,anchors,placed){
  return separateCorridors(separateStations(chunk,anchors,placed),placed);
}
function buildSingleRoute(direction){
  const model=buildRoute(direction);
  return {...model,chunks:model.chunks.map(chunk=>{
    const pins=new Map(),counts=new Map();
    for(const st of chunk.stations){const key=stationKey(st);counts.set(key,(counts.get(key)||0)+1)}
    for(const st of chunk.stations){const key=stationKey(st);if(counts.get(key)>1&&!pins.has(key))pins.set(key,st.point)}
    return finishChunk(alignChunk(chunk,pins,[]),new Map(),[]);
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
    remember(finishChunk(moved,anchors,placed),direction,!!matches.length);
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
// A line-network schematic is built from the recorded route polylines,
// never from a road-to-station relationship graph. A shared stop identity is
// a positional constraint; a road name alone does not establish stop order.
function placeNetworkChunk(item,anchors,headings,placed){
  const chunk=item.chunk,matches=chunk.stations.filter(s=>anchors.has(stationKey(s)));
  let moved=chunk;
  if(matches.length){
    let best;
    for(let turn=0;turn<4;turn++){
      const rotated=rotateRouteChunk(chunk,turn),pairs=rotated.stations.filter(s=>anchors.has(stationKey(s))).map(s=>{
        const k=stationKey(s),p=anchors.get(k),previous=headings.get(k),h=stationHeading(rotated,s);
        let penalty=0;
        if(previous?.heading!=null&&h!=null){
          const same=previous.routeId===item.routeId,opposite=same&&previous.direction!==item.direction;
          const diff=mod(previous.heading+(opposite?2:0)-h,4);
          penalty=same?Math.min(diff,4-diff):diff%2;
        }
        return {x:p.x-s.point.x,y:p.y-s.point.y,penalty};
      });
      const penalty=pairs.reduce((sum,p)=>sum+p.penalty,0);
      for(const p of pairs){
        let count=0,error=0;
        for(const q of pairs){const d=(p.x-q.x)**2+(p.y-q.y)**2;if(d<.01)count++;error+=d}
        if(!best||count>best.count||count===best.count&&(error<best.error||error===best.error&&penalty<best.penalty))best={turn,x:p.x,y:p.y,count,error,penalty};
      }
    }
    moved=moveChunk(rotateRouteChunk(chunk,best.turn),best.x,best.y);
  }
  const pins=new Map(anchors),counts=new Map();
  for(const st of moved.stations){const k=stationKey(st);counts.set(k,(counts.get(k)||0)+1)}
  for(const st of moved.stations){const k=stationKey(st);if(counts.get(k)>1&&!pins.has(k))pins.set(k,st.point)}
  return finishChunk(alignChunk(moved,pins,placed),anchors,placed);
}
// Split verified common corridor portions at every endpoint. Each atomic
// corridor retains every route and its actual traversal direction, including
// a route which skips stops. Parallel colored lanes are a rendering decision,
// not a fabricated extra road; physical node coordinates remain shared.
function networkCorridors(layers){
  const groups=new Map();let serial=0;
  const round=n=>Math.round(n*1e5)/1e5,project=(p,u)=>p.x*u.x+p.y*u.y;
  for(const l of layers)for(const s of l.chunk.segments)for(let i=1;i<s.points.length;i++){
    const a=s.points[i-1],b=s.points[i],len=Math.hypot(b.x-a.x,b.y-a.y);if(len<1e-7)continue;
    let ux=(b.x-a.x)/len,uy=(b.y-a.y)/len;
    if(ux< -1e-8||Math.abs(ux)<1e-8&&uy<0){ux=-ux;uy=-uy}
    const u={x:ux,y:uy},d=-uy*a.x+ux*a.y,key=JSON.stringify([s.corridorIds?.[i-1]??("unverified:"+serial),round(ux),round(uy),round(d)]);
    if(!groups.has(key))groups.set(key,{u,d,events:new Map()});
    const g=groups.get(key),ta=project(a,g.u),tb=project(b,g.u),forward=ta<tb,lo=round(Math.min(ta,tb)),hi=round(Math.max(ta,tb));
    if(hi-lo<1e-7)continue;
    const ref={routeId:l.routeId,direction:l.direction,travel:forward?1:-1,road:s.road,from:s.from,stationIndex:s.stationIndex,stepIndex:s.stepIndex},id=serial++;
    function event(t,p){if(!g.events.has(t))g.events.set(t,{p,add:[],remove:[]});return g.events.get(t)}
    event(lo,forward?a:b).add.push([id,ref]);event(hi,forward?b:a).remove.push(id);
  }
  const edges=[];
  for(const g of groups.values()){
    const entries=[...g.events].sort((a,b)=>a[0]-b[0]),active=new Map();
    for(let i=0;i<entries.length-1;i++){
      const [t,e]=entries[i],next=entries[i+1][1];
      for(const id of e.remove)active.delete(id);for(const [id,ref] of e.add)active.set(id,ref);
      if(!active.size||near(e.p,next.p))continue;
      const lanes=new Map();
      for(const ref of active.values()){
        if(!lanes.has(ref.routeId))lanes.set(ref.routeId,{routeId:ref.routeId,directions:new Set(),refs:[]});
        const lane=lanes.get(ref.routeId);lane.directions.add(ref.travel);lane.refs.push(ref);
      }
      edges.push({a:{...e.p},b:{...next.p},lanes:[...lanes.values()].map(l=>({...l,directions:[1,-1].filter(d=>l.directions.has(d))}))});
    }
  }
  return edges;
}
function buildNetworkSchematic(routes){
  const chunks=[],roads=new Set(),routeList=routes.map((r,index)=>({id:r.id,number:r.number,company:C.companyKey(r),index}));
  let gaps=0;
  for(const route of routes)for(const direction of ['outbound','inbound']){
    const model=buildRoute(route[direction]);gaps+=model.gaps;
    for(const chunk of model.chunks){
      if(!chunk.stations.length&&!chunk.segments.length)continue;
      chunks.push({routeId:route.id,direction,chunk,order:chunks.length});
      if(chunk.originRoad)roads.add(chunk.originRoad);
      for(const s of chunk.stations)roads.add(s.road);
      for(const s of chunk.segments){if(s.from)roads.add(s.from);if(s.road)roads.add(s.road)}
    }
  }
  // Group only through a proven shared stop; missing movements never create
  // an edge between otherwise disconnected fragments.
  const parents=chunks.map((_,i)=>i),owners=new Map();
  function root(i){while(parents[i]!==i){parents[i]=parents[parents[i]];i=parents[i]}return i}
  for(let i=0;i<chunks.length;i++)for(const s of chunks[i].chunk.stations){
    const k=stationKey(s);if(owners.has(k))parents[root(i)]=root(owners.get(k));else owners.set(k,i);
  }
  const groups=new Map();
  chunks.forEach((c,i)=>{const r=root(i);if(!groups.has(r))groups.set(r,[]);groups.get(r).push(c)});
  const components=[];
  for(const group of groups.values()){
    const anchors=new Map(),headings=new Map(),placed=[],layers=[],stations=new Map(),remaining=[...group];
    // Start with the most complete chunk, then greedily attach the chunk with
    // the most established common station positions. This handles bridge
    // routes connecting two routes that had no direct shared station.
    while(remaining.length){
      let best=0,score=-Infinity;
      for(let i=0;i<remaining.length;i++){
        const c=remaining[i].chunk,count=c.stations.filter(s=>anchors.has(stationKey(s))).length;
        const value=count*1e9+c.stations.length*1e5+c.segments.length;
        if(value>score){score=value;best=i}
      }
      const item=remaining.splice(best,1)[0];
      const sibling=layers.find(l=>l.routeId===item.routeId&&l.direction!==item.direction&&l.chunk.stations.length===item.chunk.stations.length);
      let chunk=sibling?reverseGeometry(sibling.chunk,item.chunk):null;
      // An exact reverse is usable only if every already-established anchor
      // agrees. Otherwise align the independently recorded path instead.
      if(chunk&&chunk.stations.some(s=>anchors.has(stationKey(s))&&!near(anchors.get(stationKey(s)),s.point)))chunk=null;
      if(!chunk)chunk=placeNetworkChunk(item,anchors,headings,placed);
      const layer={...item,chunk};layers.push(layer);placed.push({chunk,path:indexedPath(chunk)});
      for(const s of chunk.stations){
        const key=stationKey(s);
        if(!anchors.has(key)){anchors.set(key,s.point);headings.set(key,{heading:stationHeading(chunk,s),routeId:item.routeId,direction:item.direction})}
        if(!stations.has(key))stations.set(key,{id:key,name:s.name,road:s.road,point:{...anchors.get(key)},refs:[]});
        stations.get(key).refs.push({routeId:item.routeId,direction:item.direction,index:s.index});
      }
    }
    const labels=[],seen=new Set();
    function label(road,p,heading){
      if(!road)return;
      // Coincident reused paths need only one road label. Nearby repeated
      // labels on lengthy roads are filtered visually by the renderer.
      const k=JSON.stringify([road,Math.round(p.x/70),Math.round(p.y/70)]);
      if(!seen.has(k)){seen.add(k);labels.push({road,point:{...p},heading})}
    }
    for(const l of layers){
      const c=l.chunk,first=c.stations[0];let last=null;
      if(first){label(c.originRoad,first.point,stationHeading(c,first)||0);last={road:c.originRoad,point:first.point};}
      for(const s of c.segments)if(!s.sharedPath&&(!last||last.road!==s.road||Math.hypot(last.point.x-s.label.x,last.point.y-s.label.y)>440)){
        label(s.road,s.label,s.heading);last={road:s.road,point:s.label};
      }
    }
    components.push({layers,stations:[...stations.values()],edges:networkCorridors(layers),labels,routeIds:[...new Set(layers.map(l=>l.routeId))]});
  }
  return {routes:routeList,components,roads:roads.size,stations:components.reduce((n,c)=>n+c.stations.length,0),edges:components.reduce((n,c)=>n+c.edges.length,0),gaps};
}
// Rotate true line/station geometry, then pack disconnected fragments into
// one canvas with whitespace rather than inventing connecting lines.
function layoutNetworkSchematic(components,turns=0){
  let width=0,y=0;
  const groups=components.map(c=>{
    const rotate=p=>rotatePoint(p,turns);
    const points=c.edges.flatMap(e=>[rotate(e.a),rotate(e.b)]).concat(c.stations.map(s=>rotate(s.point)),c.labels.map(l=>rotate(l.point)));
    const bounds=points.reduce((b,p)=>[Math.min(b[0],p.x),Math.min(b[1],p.y),Math.max(b[2],p.x),Math.max(b[3],p.y)],[Infinity,Infinity,-Infinity,-Infinity]);
    const marginX=155,marginY=86,w=Math.max(360,bounds[2]-bounds[0]+2*marginX),h=Math.max(180,bounds[3]-bounds[1]+2*marginY);
    const move=p=>{const q=rotate(p);return {x:q.x-bounds[0]+marginX,y:q.y-bounds[1]+marginY+y}};
    const result={...c,edges:c.edges.map(e=>({...e,a:move(e.a),b:move(e.b)})),stations:c.stations.map(s=>({...s,point:move(s.point)})),labels:c.labels.map(l=>({...l,point:move(l.point),heading:mod(l.heading+turns,4)})),bounds:{x:0,y,width:w,height:h}};
    width=Math.max(width,w);y+=h+28;return result;
  });
  return {groups,width:Math.ceil(width||360),height:Math.ceil(Math.max(180,y-28))};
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
return {buildRoute,buildSingleRoute,buildOverlay,offsetPolyline,buildNetworkSchematic,layoutNetworkSchematic,networkCorridors,rotatePoint,rotateRouteChunk,routeColors,arrowPoints,zoomCamera,clampCamera,MIN_ZOOM,MAX_ZOOM};
});
