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
// Stop service is a property of the recorded stop sequence, not of rendered
// geometry. A missing/partial opposite direction cannot prove one-way service.
function stopServices(route){
  const keys=['outbound','inbound'],rows={},complete={},result={outbound:[],inbound:[]};
  const note=txt(route.sourceNote);
  for(const key of keys){
    const raw=route[key]?.stops||[],label=key==='outbound'?'去程':'回程';
    rows[key]=raw.map((s,i)=>({name:txt(s.station),road:txt(s.road),index:i+1,gapBefore:s.gapBefore===true}));
    const named=rows[key].filter(s=>s.name),declared=note.match(new RegExp(label+'原文标注\\s*(\\d+)\\s*站'));
    complete[key]=!(key==='inbound'&&route.inboundProvisional)&&named.length>0&&named.length===raw.length&&named.every(s=>s.road)&&!rows[key].some(s=>s.gapBefore)&&(!declared||named.length>=Number(declared[1]));
  }
  for(const key of keys){
    const opposite=key==='outbound'?'inbound':'outbound';
    for(const s of rows[key]){
      if(!s.name)continue;
      const sameName=rows[opposite].filter(t=>t.name===s.name||!!s.road&&s.road===t.road&&C.stationIdentity(t.name,t.road)===C.stationIdentity(s.name,s.road));
      const shared=!!s.road&&sameName.some(t=>t.road===s.road);
      // A name occurring on another road might be the opposite platform;
      // keep geometry separate, but do not infer a one-way-only stop.
      result[key][s.index]=shared?'both':!complete[key]||!complete[opposite]||sameName.length?'unknown':key+'-only';
    }
  }
  return result;
}
// Expand only the recorded Aotou approach (including its exact inverse).
// Equal illustrative lengths put X053 on the G15 centerline and make a
// non-junction look like a turn. Lengths here are layout units, NOT distances.
function aotouLayout(stops){
  const forward=[
    {name:'中泰运动场北(泰山路)',road:'泰山南路',steps:[]},
    {name:'澳头',road:'南滨路',steps:[['G15',0,48,248],['西澳路',1,48,152],['南滨路',1,48,148]]},
    {name:'澳头村',road:'澳头路',steps:[['澳头路',1,48,268]]},
    {name:'华能电厂',road:'北山湾路',steps:[['X053',1,48,152],['X053',-1,48,152],['北山湾路',1,48,152]]}
  ];
  const backward=forward.slice().reverse().map((row,i)=>{
    if(!i)return {...row,steps:[]};
    const source=forward[forward.length-i],steps=source.steps.map(([road,delta,approach,length],j)=>[
      j?source.steps[j-1][0]:row.road,-delta,length,approach
    ]).reverse();
    return {...row,steps};
  });
  const result=new Map();
  for(const profile of [forward,backward])for(let i=0;i+profile.length<=stops.length;i++){
    if(!profile.every((row,j)=>{
      const st=stops[i+j];if(txt(st.station)!==row.name||txt(st.road)!==row.road)return false;
      if(!j)return true;
      if(st.gapBefore||st.isStart===true&&!C.hasIncomingSteps(st))return false;
      const steps=C.stopSteps(st);
      return steps.length===row.steps.length&&steps.every((step,k)=>{
        const [road,delta]=row.steps[k],from=k?row.steps[k-1][0]:profile[j-1].road;
        const m=C.parseMovement(step.movement,from,road);
        return txt(step.road)===road&&m.kind==='relative'&&m.delta===delta;
      });
    }))continue;
    for(let j=1;j<profile.length;j++)profile[j].steps.forEach(([, ,approach,length],k)=>result.set((i+j)+':'+k,{approach,length}));
  }
  return result;
}
function buildRoute(direction){
  const stops=direction?.stops||[],chunks=[],records=[],aotou=aotouLayout(stops);
  let chunk=null,pos={x:0,y:0},heading=0,prevRoad='',pending='',gaps=0,incomplete=0,stepCount=0;
  function begin(road,note=''){
    pos={x:0,y:0};heading=0;chunk={originRoad:road,note,segments:[],stations:[],used:new Set([pointKey(pos)])};chunks.push(chunk);prevRoad=road;
  }
  function station(s,i){
    chunk.stations.push({point:{...pos},name:txt(s.station),road:txt(s.road),index:i+1,...(s.isStart===true?{isStart:true}:{}),...(s.isEnd===true?{isEnd:true}:{})});
  }
  function breakPath(reason){chunk=null;prevRoad='';pending=reason;gaps++}
  let last=stops.length;while(last&&!C.hasStopData(stops[last-1]))last--;
  for(let i=0;i<last;i++){
    const s=stops[i],steps=C.stopSteps(s);
    if(s.gapBefore)breakPath('原资料省略中途站点，以下片段未连接');
    if(txt(s.station))records.push({index:i+1,station:txt(s.station),road:txt(s.road),steps:i===0||s.isStart===true&&!C.hasIncomingSteps(s)?[]:steps.map(t=>({road:txt(t.road),movement:txt(t.movement)})),...(s.isStart===true?{isStart:true}:{}),...(s.isEnd===true?{isEnd:true}:{}),...(s.gapBefore?{gapBefore:true}:{})});
    if(!txt(s.station)||!txt(s.road)){
      if(C.hasStopData(s))incomplete++;
      if(chunk)breakPath('上一站资料不完整，以下片段未连接');
      continue;
    }
    if(s.isStart===true&&!C.hasIncomingSteps(s)&&chunk)breakPath('正式首站，前置站连接未填写');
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
      const layout=aotou.get(i+':'+j);if(layout)chunk.aotouProfile=true;
      const before=heading,after=mod(heading+m.delta,4),points=[{...pos}];
      // The short approach is an illustrative piece of the previous road;
      // it puts the turn away from the station marker. No distances are inferred.
      let anchor=pos;
      if(m.delta!==0||prevRoad!==to){
        anchor=advance(pos,before,layout?.approach??48);points.push(anchor);
        if(Math.abs(m.delta)===2){
          anchor=advance(anchor,mod(before+1,4),34);points.push(anchor);
        }
      }
      let distance=layout?.length??(m.delta===0&&prevRoad!==to?104:152),end=advance(anchor,after,distance);
      while(chunk.used.has(pointKey(end))&&distance<608){distance+=57;end=advance(anchor,after,distance)}
      points.push(end);
      chunk.segments.push({
        from:prevRoad,road:to,movement:movementName(m.delta),delta:m.delta,points,
        edgeRoads:points.slice(1).map((_,i)=>i===points.length-2?to:prevRoad),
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
const stationKey=s=>JSON.stringify([C.stationIdentity(s.name,s.road),s.road]);
function addStationMarker(stations,st,point,ref){
  const key=stationKey(st),name=C.canonicalStationName(st.name,st.road);
  if(!stations.has(key))stations.set(key,{id:key,name,road:st.road,point:{...point},refs:[]});
  const marker=stations.get(key);
  if(marker.name!==st.name){
    if(!marker.aliases)marker.aliases=[];
    if(!marker.aliases.includes(st.name))marker.aliases.push(st.name);
    ref={...ref,sourceName:st.name};
  }
  marker.refs.push(ref);
}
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
      segments.push({...r,points,label:{x:(last.x+prev.x)/2,y:(last.y+prev.y)/2},heading,sharedPath:true,edgeRoads:f.edgeRoads.slice().reverse(),corridorIds:f.corridorIds?.slice().reverse()});
    }
  }
  return {...b,segments,stations:b.stations.map((s,i)=>({...s,point:{...a.stations[n-i-1].point}}))};
}
// Each path has ordered vertices, with stations located at the end of their
// recorded leg. This also handles a fragment which begins during a multi-step leg.
function indexedPath(chunk){
  const points=[],edgeRoads=[],segments=[],stations=new Map(),lengths=[];
  const add=p=>{points.push({...p});lengths.push(points.length===1?0:lengths.at(-1)+Math.hypot(p.x-points.at(-2).x,p.y-points.at(-2).y));return points.length-1};
  let cursor=0;
  const consume=()=>{const s=chunk.segments[cursor++];if(!points.length)add(s.points[0]);
    const start=points.length-1;
    for(let i=1;i<s.points.length;i++){add(s.points[i]);edgeRoads.push(s.edgeRoads[i-1])}
    segments.push({segment:s,start,end:points.length-1});
  };
  for(const st of chunk.stations){
    while(cursor<chunk.segments.length&&chunk.segments[cursor].stationIndex<=st.index)consume();
    if(!points.length)add(st.point);
    stations.set(st.index,points.length-1);
  }
  while(cursor<chunk.segments.length)consume();
  return {points,edgeRoads,segments,stations,lengths};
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
function segmentShape(s,points,sharedPath=false,edgeRoads=s.edgeRoads){
  let a=points[0],b=points.at(-1),longest=-1;
  for(let i=1;i<points.length;i++){const len=Math.hypot(points[i].x-points[i-1].x,points[i].y-points[i-1].y);if((edgeRoads[i-1]===s.road||!edgeRoads.includes(s.road))&&len>longest){longest=len;a=points[i-1];b=points[i]}}
  return {...s,points,edgeRoads,label:{x:(a.x+b.x)/2,y:(a.y+b.y)/2},heading:mod(Math.round(Math.atan2(b.y-a.y,b.x-a.x)/(Math.PI/2)),4),sharedPath};
}
// Reuse one already-drawn road sequence, even if one direction skips stations.
// Different road sequences between the same stations remain distinct.
// When the same service returns along the same named roads, a driver
// may take a different approach on the same street. Match the named road
// transitions only to identify candidate common straight sections; NEVER
// treat a different bend sequence as a full reversal.
function bendOmissionCompatible(a,b){
  const profile=signature=>{
    const changes=[],bends=[[]];
    for(const [from,to,delta] of JSON.parse(signature)){
      if(from!==to){changes.push([from,to,delta]);bends.push([])}
      else bends.at(-1).push(delta);
    }
    return {changes,bends};
  };
  const x=profile(a),y=profile(b);
  if(!x.changes.length||JSON.stringify(x.changes)!==JSON.stringify(y.changes))return false;
  let omitted=false;
  for(let i=0;i<x.bends.length;i++){
    const p=x.bends[i],q=y.bends[i];
    if(JSON.stringify(p)===JSON.stringify(q))continue;
    if(p.length&&q.length||p.includes(2)||q.includes(2))return false;
    omitted=true;
  }
  return omitted;
}
function sharedSpan(placed,first,last,signature,context,terminalDeparture=false){
  let fallback=null,loop=null;
  for(const l of placed){
    const path=l.path,starts=l.chunk.stations.filter(s=>stationKey(s)===first),ends=l.chunk.stations.filter(s=>stationKey(s)===last);
    for(const a of starts)for(const b of ends){
      const i=path.stations.get(a.index),j=path.stations.get(b.index);
      if(i===j)continue;
      const candidate=spanSignature(path,i,j),exact=candidate===signature;
      const sameService=!!context&&l.routeId===context.routeId&&l.direction!==context.direction;
      const partial=!exact&&sameService&&bendOmissionCompatible(signature,candidate);
      // A confirmed terminal loop can have additional roads in one direction.
      // Consider its common approach separately; never match an arbitrary
      // same-name street elsewhere in the network.
      const terminalLoop=!exact&&!partial&&sameService&&terminalDeparture&&i>j&&a===l.chunk.stations.at(-1);
      if(!exact&&!partial&&!terminalLoop)continue;
      const points=i<j?path.points.slice(i,j+1):path.points.slice(j,i+1).reverse();
      const edgeRoads=i<j?path.edgeRoads.slice(i,j):path.edgeRoads.slice(j,i).reverse();
      if(pathMetrics(points).total<=0)continue;
      const reuse={points,edgeRoads,...(l.chunk.continuousWestLoop?{continuousWestLoop:true,westCurveT:l.chunk.westCurveT}:{})};
      if(exact)return reuse;
      if(partial&&!fallback)fallback={...reuse,partial:true};
      if(terminalLoop&&!loop)loop={...reuse,terminalLoop:true,extraStops:l.chunk.stations.filter(s=>s.index>b.index&&s.index<a.index).length};
    }
  }
  return fallback||loop;
}
function roadRuns(roads){
  const runs=[];
  for(let i=0;i<roads.length;i++){
    const prev=runs.at(-1);
    if(prev&&prev.road===roads[i])prev.end=i+1;
    else runs.push({road:roads[i],start:i,end:i+1});
  }
  return runs;
}
function roadMatchedReuse(path,lo,hi,reuse){
  if(!reuse)return null;
  const source=roadRuns(path.edgeRoads.slice(lo,hi)),target=roadRuns(reuse.edgeRoads);
  return source.length===target.length&&source.every((r,i)=>r.road===target[i].road)?{...reuse,source,target}:null;
}
function translated(p,from,to){return {x:p.x+to.x-from.x,y:p.y+to.y-from.y}}
// Fit a recorded rectilinear polyline between the shared endpoint constraints
// by changing edge lengths, rather than rotating the entire road sequence.
function fitOrthogonalSpan(source,start,end){
  const edges=source.slice(1).map((p,i)=>{const a=source[i],dx=p.x-a.x,dy=p.y-a.y;return {axis:Math.abs(dx)>=Math.abs(dy)?'x':'y',sign:Math.sign(Math.abs(dx)>=Math.abs(dy)?dx:dy)||1,length:Math.hypot(dx,dy)}});
  const residual={x:0,y:0};
  for(const axis of ['x','y']){
    const list=edges.filter(e=>e.axis===axis),target=end[axis]-start[axis];
    if(!list.length){residual[axis]=target;continue}
    const signs=new Set(list.map(e=>e.sign));
    const min=e=>Math.min(30,e.length*.45);
    let low=signs.has(-1)?-Infinity:list.reduce((n,e)=>n+min(e),0),high=signs.has(1)?Infinity:-list.reduce((n,e)=>n+min(e),0);
    // A short monotone span may need to shrink below its preferred length.
    const feasible=Math.max(low,Math.min(high,target));
    residual[axis]=target-feasible;
    const total=t=>list.reduce((n,e)=>n+e.sign*Math.max(min(e),e.length+e.sign*t*Math.max(.25,e.length/152)),0);
    let l=-1,h=1;while(total(l)>feasible+1e-7&&l>-1e6)l*=2;while(total(h)<feasible-1e-7&&h<1e6)h*=2;
    for(let i=0;i<55;i++){const m=(l+h)/2;if(total(m)<feasible)l=m;else h=m}
    for(const e of list)e.fitted=Math.max(min(e),e.length+e.sign*(l+h)/2*Math.max(.25,e.length/152));
  }
  // Rare inconsistent anchor directions require a schematic jog. Keep it
  // local to one edge, rather than skewing the entire route onto a diagonal.
  let jog=-1;
  if(Math.hypot(residual.x,residual.y)>1e-6){
    let best=-Infinity;
    edges.forEach((e,i)=>{const other=e.axis==='x'?'y':'x';const value=(Math.abs(residual[other])>1e-6?1000:0)+e.fitted;if(value>best){best=value;jog=i}});
  }
  const shapes=[],vertices=[{...start}];let pos={...start};
  for(let i=0;i<edges.length;i++){
    const e=edges[i],other=e.axis==='x'?'y':'x',next={...pos,[e.axis]:pos[e.axis]+e.sign*e.fitted},shape=[{...pos}];
    if(i===jog){
      const dest={x:next.x+residual.x,y:next.y+residual.y};
      if(Math.abs(residual[other])>1e-6){
        const midpoint={...pos,[e.axis]:pos[e.axis]+e.sign*e.fitted*.5};
        shape.push(midpoint,{...midpoint,[other]:dest[other]});
      }else{
        const gap=46,half=e.sign*e.fitted*.5;
        shape.push({...pos,[e.axis]:pos[e.axis]+half},{...pos,[e.axis]:pos[e.axis]+half,[other]:pos[other]+gap},
          {...dest,[e.axis]:dest[e.axis]-half,[other]:dest[other]+gap},{...dest,[e.axis]:dest[e.axis]-half});
      }
      shape.push(dest);pos=dest;
    }else{shape.push(next);pos=next}
    const clean=shape.filter((p,i)=>!i||!near(p,shape[i-1]));if(clean.length<2)clean.push({...pos});
    shapes.push(clean);vertices.push({...pos});
  }
  if(shapes.length){vertices[vertices.length-1]={...end};shapes.at(-1)[shapes.at(-1).length-1]={...end}}
  return {shapes,vertices,jog:jog!==-1};
}
// Fit the independently recorded orthogonal turns to the station anchors and
// to straight shared street axes. Each input edge retains its axis and sign:
// no bend, reverse movement, or closed-loop approach is copied from the
// opposite direction. Extend a shared street only where the input path needs
// to reach it. This is a schematic constraint, not a surveyed intersection.
function partialStreetFit(path,lo,hi,reuse,start,end){
  const raw=path.points.slice(lo,hi+1);
  function edgesOf(points){
    return points.slice(1).map((p,i)=>{
      const dx=p.x-points[i].x,dy=p.y-points[i].y,axis=Math.abs(dx)>=Math.abs(dy)?'x':'y';
      if(Math.abs(dx)>1e-6&&Math.abs(dy)>1e-6||Math.hypot(dx,dy)<1e-7)return null;
      return {axis,sign:Math.sign(axis==='x'?dx:dy),length:Math.hypot(dx,dy)};
    });
  }
  function straight(edges,run){
    const list=edges.slice(run.start,run.end),a=list[0];
    return a&&list.every(e=>e&&e.axis===a.axis&&e.sign===a.sign)?a:null;
  }
  const targets=edgesOf(reuse.points);
  let best=null;
  for(let turn=0;turn<4;turn++){
    const source=raw.map(p=>rotatePoint(p,turn)),edges=edgesOf(source);
    if(edges.some(e=>!e))continue;
    const candidates=[];
    for(let k=0;k<reuse.source.length;k++){
      const a=straight(edges,reuse.source[k]),b=straight(targets,reuse.target[k]);
      if(a&&b&&a.axis===b.axis&&a.sign===b.sign)candidates.push(k);
    }
    if(!candidates.length)continue;
    function fit(selected){
      const dim={};
      for(const axis of ['x','y']){
        const groups=[0],list=[];
        for(const e of edges){
          if(e.axis===axis)list.push(e);
          groups.push(list.length);
        }
        const fixed=new Map();
        const pin=(i,v)=>{
          const k=groups[i];
          if(fixed.has(k)&&Math.abs(fixed.get(k)-v)>1e-5)return false;
          fixed.set(k,v);return true;
        };
        if(!pin(0,start[axis])||!pin(edges.length,end[axis]))return null;
        for(const k of selected){
          const run=reuse.source[k],target=reuse.target[k],direction=edges[run.start];
          if(direction.axis===axis)continue;
          if(!pin(run.start,reuse.points[target.start][axis])||!pin(run.end,reuse.points[target.end][axis]))return null;
        }
        const controls=[...fixed].sort((a,b)=>a[0]-b[0]),values=[];
        for(let i=1;i<controls.length;i++){
          const [a,av]=controls[i-1],[b,bv]=controls[i],steps=list.slice(a,b),delta=bv-av,min=2;
          const signs=new Set(steps.map(e=>e.sign));
          if(!signs.has(-1)&&delta<steps.length*min-1e-6||!signs.has(1)&&delta>-steps.length*min+1e-6)return null;
          const total=t=>steps.reduce((n,e)=>n+e.sign*Math.max(min,e.length+e.sign*t),0);
          let low=-1,high=1;while(total(low)>delta+1e-7&&low>-1e7)low*=2;while(total(high)<delta-1e-7&&high<1e7)high*=2;
          if(total(low)>delta+1e-5||total(high)<delta-1e-5)return null;
          for(let n=0;n<55;n++){const m=(low+high)/2;if(total(m)<delta)low=m;else high=m}
          let v=av;values[a]=v;
          for(let j=0;j<steps.length;j++){v+=steps[j].sign*Math.max(min,steps[j].length+steps[j].sign*(low+high)/2);values[a+j+1]=v}
          values[b]=bv;
        }
        if(controls.length===1)values[0]=controls[0][1];
        dim[axis]=groups.map(k=>values[k]);
      }
      const vertices=dim.x.map((x,i)=>({x,y:dim.y[i]})),shapes=[],flags=[];
      let overlap=0;
      for(let i=0;i<edges.length;i++){
        const a=vertices[i],b=vertices[i+1],axis=edges[i].axis,len=b[axis]-a[axis];
        if(!Number.isFinite(len)||edges[i].sign*len<=0)return null;
        const k=reuse.source.findIndex(r=>i>=r.start&&i<r.end);
        const run=reuse.target[k],ranges=[];
        if(selected.includes(k)){
          for(let j=run.start;j<run.end;j++){
            const p=reuse.points[j],q=reuse.points[j+1],other=axis==='x'?'y':'x';
            if(Math.abs(p[other]-a[other])>1e-5||Math.abs(q[other]-a[other])>1e-5)continue;
            const t=(p[axis]-a[axis])/len,u=(q[axis]-a[axis])/len,lower=Math.max(0,Math.min(t,u)),upper=Math.min(1,Math.max(t,u));
            if(upper-lower>1e-7)ranges.push([lower,upper]);
          }
        }
        const cuts=[0,1,...ranges.flat()].sort((a,b)=>a-b).filter((t,j,all)=>j===0||t-all[j-1]>1e-8);
        const pieces=cuts.map(t=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t})),shared=[];
        for(let j=1;j<cuts.length;j++){
          const mid=(cuts[j-1]+cuts[j])/2,ok=ranges.some(([a,b])=>mid>=a-1e-8&&mid<=b+1e-8);
          shared.push(ok);if(ok)overlap+=Math.abs(len)*(cuts[j]-cuts[j-1]);
        }
        shapes.push(pieces);flags.push(shared);
      }
      if(overlap<1e-5)return null;
      return {vertices,shapes,flags,overlap,turn};
    }
    const subsets=[candidates,...(candidates.length>1?candidates.map(k=>[k]):[])];
    for(const selected of subsets){
      const result=fit(selected);
      if(result&&(!best||result.overlap>best.overlap+1e-6||Math.abs(result.overlap-best.overlap)<1e-6&&result.turn<best.turn))best=result;
    }
  }
  return best;
}
// Two directions may use different parallel connecting streets between
// common stops on the same two outer roads. Keep the recorded axes and turn
// signs; reuse only the collinear portions of the actual common outer arms.
// A rotated similarity fit would turn both straight streets into diagonals.
function fitDifferentConnector(path,lo,hi,placed,context,start,end,first,last){
  if(!context)return null;
  const raw=path.points.slice(lo,hi+1),roads=path.edgeRoads.slice(lo,hi),runs=roadRuns(roads);
  if(runs.length!==3||new Set(runs.map(r=>r.road)).size!==3)return null;
  const straight=(points,run)=>{
    let axis=null,sign=0;
    for(let i=run.start;i<run.end;i++){
      const a=points[i],b=points[i+1],dx=b.x-a.x,dy=b.y-a.y;
      if(Math.hypot(dx,dy)<1e-7||Math.abs(dx)>1e-6&&Math.abs(dy)>1e-6)return null;
      const d=Math.abs(dx)>Math.abs(dy)?'x':'y',s=Math.sign(b[d]-a[d]);
      if(axis!==null&&(axis!==d||sign!==s))return null;
      axis=d;sign=s;
    }
    return {axis,sign};
  };
  const axes=runs.map(r=>straight(raw,r));
  if(axes.some(a=>!a)||axes[0].axis===axes[1].axis||axes[0].axis!==axes[2].axis)return null;
  for(const l of placed){
    if(l.routeId!==context.routeId||l.direction===context.direction)continue;
    const refs=l.chunk.stations;
    for(let k=1;k<refs.length;k++){
      const s=refs[k-1],t=refs[k],reverse=stationKey(t)===first&&stationKey(s)===last;
      if(!reverse&&!(stationKey(s)===first&&stationKey(t)===last))continue;
      const u=l.path.stations.get(s.index),v=l.path.stations.get(t.index);
      if(u===v)continue;
      const points=l.path.points.slice(u,v+1),refRoads=l.path.edgeRoads.slice(u,v);
      if(reverse){points.reverse();refRoads.reverse()}
      if(!near(points[0],start)||!near(points.at(-1),end))continue;
      const target=roadRuns(refRoads);
      if(target.length!==3||target[0].road!==runs[0].road||target[2].road!==runs[2].road||
        target[1].road===runs[1].road||new Set(target.map(r=>r.road)).size!==3)continue;
      const refAxes=target.map(r=>straight(points,r));
      if(refAxes.some((a,i)=>!a||a.axis!==axes[i].axis))continue;
      const fit=fitOrthogonalSpan(raw,start,end);
      // Do not invent jogs or move a common station when the recorded
      // directions cannot be expressed by these existing anchors.
      if(fit.jog||fit.shapes.some((s,i)=>{
        if(s.length!==2)return true;
        const before=straight(raw,{start:i,end:i+1}),after=straight(s,{start:0,end:1});
        return !before||!after||before.axis!==after.axis||before.sign!==after.sign;
      }))continue;
      const a=fit.vertices[runs[1].start],b=points[target[1].start],normal=axes[0].axis;
      if(Math.abs(a[normal]-b[normal])<24)continue;
      let overlap=0;const shapes=[],flags=[];
      for(let i=0;i<roads.length;i++){
        const p=fit.vertices[i],q=fit.vertices[i+1],ranges=[];
        // Only the terminal approaches have shared road identity; the
        // distinct connector is deliberately not eligible for sharing.
        if(roads[i]!==runs[1].road)for(let j=0;j<refRoads.length;j++){
          if(roads[i]!==refRoads[j])continue;
          const c=edgeCoverage(p,q,points[j],points[j+1]);
          if(c&&c.overlap>1e-6)ranges.push([Math.max(0,c.lo/c.len),Math.min(1,c.hi/c.len)]);
        }
        const cuts=[0,1,...ranges.flat()].sort((a,b)=>a-b).filter((t,j,all)=>!j||t-all[j-1]>1e-8);
        const shape=cuts.map(t=>({x:p.x+(q.x-p.x)*t,y:p.y+(q.y-p.y)*t})),shared=[];
        for(let j=1;j<cuts.length;j++){
          const m=(cuts[j-1]+cuts[j])/2,ok=ranges.some(([a,b])=>m>=a-1e-8&&m<=b+1e-8);
          shared.push(ok);if(ok)overlap+=Math.hypot(q.x-p.x,q.y-p.y)*(cuts[j]-cuts[j-1]);
        }
        shapes.push(shape);flags.push(shared);
      }
      if(overlap>1e-6)return {vertices:fit.vertices,shapes,flags};
    }
  }
  return null;
}
// A calibrated physical span is reusable only for the exact adjacent
// station identities and recorded road/turn sequence (or its inverse).
const WEST_PROFILE={crossApproach:100,along:222,across:200,stationT:.38};
function westApproachProfile(cross,heading){
  const depart=mod(heading+1,4),corner=advance(cross,heading,WEST_PROFILE.crossApproach);
  const join=advance(advance(corner,depart,WEST_PROFILE.along),mod(depart+1,4),WEST_PROFILE.across);
  const west=westRoadCircuit(corner,join,depart,WEST_PROFILE.stationT);
  const points=[cross,...west.points.slice(0,west.stationIndex+1)];
  return {points,edgeRoads:['南海横路',...points.slice(2).map(()=> '外马路')]};
}
function westProfileLegs(chunk){
  const result=[];
  for(let i=1;i<chunk.stations.length;i++){
    const a=chunk.stations[i-1],b=chunk.stations[i],legs=chunk.segments.filter(s=>s.stationIndex===b.index);
    if(legs.length!==1)continue;
    const s=legs[0],from=a.name+'|'+a.road,to=b.name+'|'+b.road;
    const forward=from==='南海横路|南海横路'&&to==='外马路西|外马路'&&s.from==='南海横路'&&s.road==='外马路'&&s.delta===1;
    const reverse=from==='外马路西|外马路'&&to==='南海横路|南海横路'&&s.from==='外马路'&&s.road==='南海横路'&&s.delta===-1;
    if(forward||reverse)result.push({a,b,s,reverse});
  }
  return result;
}
function applyWestProfile(chunk){
  if(chunk.continuousWestLoop||chunk.verifiedWestApproach)return chunk;
  const matches=westProfileLegs(chunk);if(!matches.length)return chunk;
  const bySegment=new Map(matches.map(m=>[m.s,m])),byStation=new Map();
  let dx=0,dy=0;
  const move=p=>({x:p.x+dx,y:p.y+dy});
  const segments=chunk.segments.map(s=>{
    const match=bySegment.get(s);
    if(!match){const moved={...s,points:s.points.map(move),label:move(s.label)};byStation.set(s.stationIndex,{x:dx,y:dy});return moved;}
    const start=move(s.points[0]),heading=mod(s.heading-s.delta,4);
    const profile=westApproachProfile({x:0,y:0},match.reverse?mod(heading+1,4):heading);
    const local=match.reverse?profile.points.slice().reverse():profile.points;
    const points=local.map(p=>({x:p.x-local[0].x+start.x,y:p.y-local[0].y+start.y}));
    const end=s.points.at(-1),last=points.at(-1);dx=last.x-end.x;dy=last.y-end.y;
    byStation.set(s.stationIndex,{x:dx,y:dy});
    return {...segmentShape(s,points,false,match.reverse?profile.edgeRoads.slice().reverse():profile.edgeRoads),westProfileLeg:true};
  });
  let offset={x:0,y:0};
  const stations=chunk.stations.map(st=>{offset=byStation.get(st.index)||offset;return {...st,point:{x:st.point.x+offset.x,y:st.point.y+offset.y}}});
  return {...chunk,verifiedWestApproach:true,segments,stations};
}
// When the reference service is present, use the already fitted physical
// centerline for the exact span in every other service. Both station anchors
// must coincide; copying is local, never adds a missing connecting leg.
function syncWestProfileLayers(layers){
  const source=layers.find(l=>l.chunk.continuousWestLoop);
  if(!source)return layers;
  const ref=westProfileLegs(source.chunk).find(m=>!m.reverse);
  if(!ref||!ref.s.edgeRoads.some((road,i)=>road==='外马路'&&Math.abs(ref.s.points[i+1].x-ref.s.points[i].x)>1e-6&&Math.abs(ref.s.points[i+1].y-ref.s.points[i].y)>1e-6))return layers;
  return layers.map(l=>{
    if(l===source)return l;
    const matches=westProfileLegs(l.chunk),patches=new Map();
    for(const m of matches){
      const points=m.reverse?ref.s.points.slice().reverse():ref.s.points,roads=m.reverse?ref.s.edgeRoads.slice().reverse():ref.s.edgeRoads;
      if(!near(m.a.point,points[0])||!near(m.b.point,points.at(-1)))continue;
      const ids=m.reverse?ref.s.corridorIds?.slice().reverse():ref.s.corridorIds;
      patches.set(m.s,{...segmentShape(m.s,points,true,roads),corridorIds:ids,westProfileLeg:true});
    }
    return patches.size?{...l,chunk:{...l.chunk,verifiedWestApproach:true,segments:l.chunk.segments.map(s=>patches.get(s)||s)}}:l;
  });
}
// Route 3: exact user-approved terminal circuit. Shengping and Nanhai
// are a straight line. Nanhai Cross turns right into Wai Ma; the terminal
// lies on the same smooth Wai Ma arc used before and after the terminal.
// The return turns left only at the Shengping/Nanhai boundary.
function continuousWestLoopArrival(chunk,opposite){
  const tail=chunk.stations.slice(-4),back=opposite?.stations.slice(0,2);
  if(tail.map(s=>s.name).join('|')!=='金凤坛|总工会|南海横路|外马路西'||
     back?.map(s=>s.name).join('|')!=='外马路西|金凤坛')return null;
  const legs=chunk.segments.filter(s=>s.stationIndex>tail[0].index),returns=opposite.segments.filter(s=>s.stationIndex<=back[1].index);
  const spec=ss=>ss.map(s=>[s.from,s.road,s.delta]);
  if(JSON.stringify(spec(legs))!==JSON.stringify([['中山路','民族路',-1],['民族路','升平路',-1],['升平路','南海路',0],['南海路','南海横路',1],['南海横路','外马路',1]])||
     JSON.stringify(spec(returns))!==JSON.stringify([['外马路','升平路',-1],['升平路','民族路',1],['民族路','中山路',1]]))return null;
  const [m,z,n,h,w]=legs,heading=z.heading;
  const joint=z.points.at(-2),horizontal=advance(joint,heading,80),roadChange=advance(joint,heading,148);
  const union=advance(roadChange,heading,130),hCorner=advance(union,heading,WEST_PROFILE.along-130),after=mod(heading+1,4);
  const cross=advance(hCorner,after,WEST_PROFILE.across-WEST_PROFILE.crossApproach);
  const westCurveT=WEST_PROFILE.stationT,profile=westApproachProfile(cross,after),terminal=profile.points.at(-1);
  const patched=[m,segmentShape(z,[...z.points.slice(0,-1),horizontal]),
    segmentShape(n,[horizontal,roadChange,union],false,['升平路','南海路']),
    segmentShape(h,[union,hCorner,cross]),segmentShape(w,profile.points,false,profile.edgeRoads)];
  return {...chunk,continuousWestLoop:true,westCurveT,segments:[...chunk.segments.slice(0,-legs.length),...patched],
    stations:[...chunk.stations.slice(0,-3),{...tail[1],point:union},{...tail[2],point:cross},{...tail[3],point:terminal}]};
}
// A grid may constrain the station coordinates of several routes. Fit this
// same topology only when anchor order permits it; keep the stations pinned.
function fitContinuousWestArrival(raw,aligned,placed,planned){
  if(!raw.continuousWestLoop)return aligned;
  const tail=aligned.stations.slice(-4),base=tail[0].point,legs=aligned.segments.filter(s=>s.stationIndex>tail[0].index);
  if(legs.length!==5)return aligned;
  const turn=mod(raw.segments.at(-5).heading+1,4);
  const local=p=>rotatePoint({x:p.x-base.x,y:p.y-base.y},-turn);
  const world=p=>{const q=rotatePoint(p,turn);return {x:base.x+q.x,y:base.y+q.y}};
  const [a,b,c,t]=tail.map(s=>local(s.point));
  if(c.y>=b.y-4||c.x>=b.x-4||t.y>=c.y-4||t.x<=c.x+4||b.y>=-8)return aligned;
  // The three local platforms are pinned by the network. Solve the
  // rounded Wai Ma centerline through the terminal instead of moving it
  // off the common station marker. The shape's normalized coordinates give
  // the corner and road-change position directly from the terminal anchor.
  const prior=placed.flatMap(l=>l.chunk.segments).concat(aligned.segments.slice(0,-5)).flatMap(s=>s.points.slice(1).map((p,i)=>[s.points[i],p]));
  const stations=placed.flatMap(l=>l.chunk.stations).concat(aligned.stations);
  let best=null;
  for(const u of [.38,.42,.36,.48,.30,.25,.54,.20,.16]){
    const pos=westCurveUnit(u),change=c.x+(t.x-c.x)/pos.x,cy=(t.y-pos.y*b.y)/(1-pos.y);
    if(change<=Math.max(b.x,t.x)+14||cy>=c.y-12)continue;
    const corner={x:c.x,y:cy},join={x:change,y:b.y};
    const west=westRoadCircuit(world(corner),world(join),turn,u);
    if(!west||!near(west.points[west.stationIndex],world(t)))continue;
    west.points[west.stationIndex]=world(t);
    const approach=west.points.slice(0,west.stationIndex+1);
    for(const xPad of [0,36,72,120,180,264]){
      const jx=Math.max(48,change+54+xPad),j={x:jx,y:b.y};
      const mEnd={x:jx,y:b.y*.72},zEnd={x:(jx+change)/2,y:b.y};
      const points=[[a,{x:jx,y:0},mEnd],[mEnd,j,zEnd],[zEnd,join,b],[b,{x:c.x,y:b.y},c]].map(ps=>ps.map(world));
      points.push([world(c),...approach]);
      const rs=[['中山路','民族路'],['民族路','升平路'],['升平路','南海路'],['南海路','南海横路'],['南海横路',...approach.slice(1).map(()=> '外马路')]];
      // Prefer a stop slightly before the midpoint of the complete road.
      let cost=4000*Math.abs(pathMetrics(approach).total/pathMetrics(west.points).total-.45);
      function measure(p,q,road){
        cost+=Math.hypot(q.x-p.x,q.y-p.y);
        if(prior.some(([u,v])=>corridorsClash(p,q,u,v)))cost+=1e6;
        // The curve legitimately runs through its own terminal marker.
        if(stations.some(st=>!(road==='外马路'&&near(st.point,world(t)))&&!near(p,st.point)&&!near(q,st.point)&&pointSegmentDistance(st.point,p,q)<20))cost+=1e6;
        if(planned.some(st=>st.road!==road&&!near(p,st.point)&&!near(q,st.point)&&pointSegmentDistance(st.point,p,q)<20))cost+=1e6;
      }
      for(let i=0;i<points.length;i++)for(let k=1;k<points[i].length;k++)measure(points[i][k-1],points[i][k],rs[i][k-1]);
      const curve=west.points.slice(west.stationIndex);
      for(let k=1;k<curve.length;k++)measure(curve[k-1],curve[k],'外马路');
      if(!best||cost<best.cost)best={cost,points,rs,u};
    }
  }
  if(!best||best.cost>=1e6)return aligned;
  return {...aligned,westCurveT:best.u,segments:[...aligned.segments.slice(0,-5),...legs.map((s,i)=>segmentShape(s,best.points[i],false,best.rs[i]))]};
}
// One normalized cubic between short tangent approaches at the ends.
// Sampling includes the same exact interior parameter on both directions
// so the shared station is on the arc with continuous travel direction.
function westCurveUnit(t){
  const u=1-t;
  return {x:u*u*u*.10+3*u*u*t*.757+3*u*t*t+t*t*t,y:3*u*t*t*.288+t*t*t*.96};
}
function westRoadCircuit(corner,join,depart,stationT){
  const [ux,uy]=dirs[depart],[vx,vy]=dirs[mod(depart+1,4)],dx=join.x-corner.x,dy=join.y-corner.y;
  const along=dx*ux+dy*uy,across=dx*vx+dy*vy;
  if(along<=12||across<=12||!(stationT>0&&stationT<1))return null;
  const at=t=>{const p=westCurveUnit(t);return {x:corner.x+ux*along*p.x+vx*across*p.y,y:corner.y+uy*along*p.x+vy*across*p.y}};
  const points=[corner,at(0)],steps=Math.max(24,Math.ceil((along+across)/10)),n=Math.max(3,Math.ceil(steps*stationT)),m=Math.max(3,Math.ceil(steps*(1-stationT)));
  for(let i=1;i<=n;i++)points.push(at(stationT*i/n));
  const stationIndex=points.length-1;
  for(let i=1;i<=m;i++)points.push(at(stationT+(1-stationT)*i/m));
  points.push(join);
  return {points,stationIndex};
}
// Follow through the terminal with the arrival heading, curve on Wai Ma,
// join exactly at the Shengping/Nanhai boundary, then reverse the actual
// shared Shengping/Minzu/Zhongshan edges. Never add phantom road segments.
function continuousWestLoopReturn(raw,roads,reuse,start,end){
  const a=roadRuns(roads),b=roadRuns(reuse.edgeRoads);
  if(!reuse.continuousWestLoop||!reuse.extraStops||a.map(r=>r.road).join('|')!=='外马路|升平路|民族路|中山路'||
     b.map(r=>r.road).join('|')!=='外马路|南海横路|南海路|升平路|民族路|中山路')return null;
  const heading=(p,q)=>{
    const dx=q.x-p.x,dy=q.y-p.y;
    return Math.hypot(dx,dy)<1e-7||Math.abs(dx)>1e-6&&Math.abs(dy)>1e-6?null:mod(Math.round(Math.atan2(dy,dx)/(Math.PI/2)),4);
  };
  const th=reuse.points.slice(1).map((p,i)=>heading(reuse.points[i],p)),sh=raw.slice(1).map((p,i)=>heading(raw[i],p));
  if(th.slice(b[0].end).includes(null)||sh.includes(null)||!near(start,reuse.points[0])||!near(end,reuse.points.at(-1)))return null;
  if(a.slice(1).map((r,i)=>mod(sh[r.start]-sh[a[i].start],4)).join(',')!=='3,1,1')return null;
  const arm=th[b[3].start],depart=arm,join=reuse.points[b[3].start],corner=reuse.points[b[0].end];
  if(mod(th[b[1].start]+3,4)!==depart||th.slice(b[3].start,b[3].end).some(h=>h!==arm)||
     th.slice(b[2].start,b[2].end).some(h=>h!==arm)||
     mod(arm+1,4)!==th[b[4].start]||mod(arm+2,4)!==th[b[5].start])return null;
  const west=westRoadCircuit(corner,join,depart,reuse.westCurveT??.42);
  if(!west||!near(start,west.points[west.stationIndex]))return null;
  const prefixPoints=west.points.slice(0,west.stationIndex+1).reverse();
  // The actual arrival must be the other half of this same centerline.
  if(prefixPoints.length!==b[0].end+1||prefixPoints.some((p,i)=>!near(p,reuse.points[i])))return null;
  const curve=west.points.slice(west.stationIndex);curve[0]=start;
  const metric=pathMetrics(reuse.points),src=pathMetrics(raw),prefix=pathMetrics(curve);
  const shapes=[],flags=[];
  for(let k=0;k<a.length;k++){
    const r=a[k],at=src.lengths[r.start],len=src.lengths[r.end]-at;
    const target=k?metric:prefix,u=k?metric.lengths[b[k+2].start]:0,v=k?metric.lengths[b[k+2].end]:prefix.total;
    for(let i=r.start;i<r.end;i++){
      const t=j=>(src.lengths[j]-at)/len,piece=target.slice(u+(v-u)*t(i),u+(v-u)*t(i+1));
      shapes.push(piece);flags.push(piece.slice(1).map(()=>k>0));
    }
  }
  return {vertices:[start,...shapes.map(s=>s.at(-1))],shapes,flags,verifiedWestCurve:true};
}
// Fit a diverging terminal loop to its proven common trailing approach.
// Only a same-service, adjacent-terminal span is eligible. Match road runs
// from the common downstream station, requiring identical turn geometry for
// the shared suffix and the same junction road immediately before it.
// If continuing through the terminal needs one omitted quarter-turn on that
// junction road, draw that bend locally, never reverse the whole loop.
function terminalLoopFit(path,lo,hi,reuse,start,end){
  const raw=path.points.slice(lo,hi+1),roads=path.edgeRoads.slice(lo,hi);
  const continuous=continuousWestLoopReturn(raw,roads,reuse,start,end);
  if(continuous)return continuous;
  const a=roadRuns(roads),b=roadRuns(reuse.edgeRoads);
  if(a.length<4||b.length<4||a.length===b.length||a[0].road!==b[0].road)return null;
  const heading=(p,q)=>{
    const dx=q.x-p.x,dy=q.y-p.y;
    if(Math.hypot(dx,dy)<1e-7||Math.abs(dx)>1e-6&&Math.abs(dy)>1e-6)return null;
    return mod(Math.round(Math.atan2(dy,dx)/(Math.PI/2)),4);
  };
  const headings=pts=>pts.slice(1).map((p,i)=>heading(pts[i],p));
  const sh=headings(raw),th=headings(reuse.points);
  if(sh.includes(null)||th.includes(null)||!near(start,reuse.points[0])||!near(end,reuse.points.at(-1)))return null;
  // Restrict to straight road runs at the shared junction. Existing explicit
  // same-road curves must not be overwritten by this local inference.
  const straight=(hs,r)=>hs.slice(r.start,r.end).every(h=>h===hs[r.start]);
  let ai=a.length-1,bi=b.length-1,count=0;
  const turn=mod(th.at(-1)-sh.at(-1),4);
  while(ai>=0&&bi>=0&&a[ai].road===b[bi].road&&straight(sh,a[ai])&&straight(th,b[bi])&&mod(sh[a[ai].start]+turn,4)===th[b[bi].start]){
    count++;ai--;bi--;
  }
  // With intervening stops, the first common run can itself be the
  // curved junction road. Reserve it for the bend/merge rather than
  // consuming it as part of the straight common suffix.
  if(reuse.extraStops&&count>=3&&(ai<1||bi<1||a[ai]?.road!==b[bi]?.road)){ai++;bi++;count--}
  if(count<2||ai<1||bi<1||a[ai].road!==b[bi].road||!straight(sh,a[ai]))return null;
  // There must actually be a different road sequence before that junction.
  if(JSON.stringify(a.slice(0,ai+1).map(r=>r.road))===JSON.stringify(b.slice(0,bi+1).map(r=>r.road)))return null;
  const split=a[ai+1].start,targetSplit=b[bi+1].start;
  if(reuse.extraStops){
    return multiStopTerminalFit(raw,roads,reuse,start,a,b,ai,bi,sh,th,turn);
  }
  const initial=mod(th[0]+2-sh[0],4),bend=mod(turn-initial,4);
  if(bend!==1&&bend!==3)return null; // no invented U-turn or multi-bend loop
  const join=reuse.points[targetSplit],prefix=[],owner=[];
  // Preserve every recorded turn. Insert one 90-degree bend inside the
  // last non-shared road (before its already-recorded turn at the junction).
  const bendAt=a[ai].end-1;
  let pos={...start};prefix.push(pos);
  for(let i=0;i<split;i++){
    const len=Math.hypot(raw[i+1].x-raw[i].x,raw[i+1].y-raw[i].y);
    if(i===bendAt){
      pos=advance(pos,mod(sh[i]+initial,4),Math.max(48,len*.5));prefix.push(pos);owner.push(i);
      pos=advance(pos,mod(sh[i]+turn,4),Math.max(96,len*.5));prefix.push(pos);owner.push(i);
    }else{
      pos=advance(pos,mod(sh[i]+initial,4),i===0?Math.max(104,len):len);prefix.push(pos);owner.push(i);
    }
  }
  const fit=fitOrthogonalSpan(prefix,start,join);
  if(fit.jog)return null;
  const shapes=roads.map(()=>[]),flags=roads.map(()=>[]);
  for(let i=0;i<owner.length;i++){
    const k=owner[i],piece=fit.shapes[i];
    if(!shapes[k].length)shapes[k].push(piece[0]);
    shapes[k].push(...piece.slice(1));flags[k].push(...piece.slice(1).map(()=>false));
  }
  const src=pathMetrics(raw),target=pathMetrics(reuse.points);
  for(let k=ai+1,j=bi+1;k<a.length;k++,j++){
    const u=a[k],v=b[j],from=src.lengths[u.start],span=src.lengths[u.end]-from;
    const map=i=>target.lengths[v.start]+(target.lengths[v.end]-target.lengths[v.start])*(src.lengths[i]-from)/span;
    for(let i=u.start;i<u.end;i++){
      shapes[i]=target.slice(map(i),map(i+1));flags[i]=shapes[i].slice(1).map(()=>true);
    }
  }
  return {vertices:[start,...shapes.map(s=>s.at(-1))],shapes,flags};
}
// Fit a terminal loop when the arriving direction contains additional real
// stops. Join the common road at its first existing vertex, including the
// junction road itself, rather than forcing the entire loop to be a reversal.
// The terminal may have two departure approaches; a reverse-facing platform
// is permitted only when the first recorded road genuinely overlaps.
function multiStopTerminalFit(raw,roads,reuse,start,a,b,ai,bi,sh,th,turn){
  const joint=a[ai],targetJoint=b[bi],bendAt=joint.end-1;
  if(!th.slice(targetJoint.start,targetJoint.end).every(h=>h===th[targetJoint.start])||
     mod(sh[bendAt]+turn,4)!==th[targetJoint.start])return null;
  const bendPoint=reuse.points[targetJoint.start],target=pathMetrics(reuse.points),src=pathMetrics(raw);
  for(const reverseFacing of reuse.continuousWestLoop?[false]:[false,true]){
    const initial=mod(th[0]+(reverseFacing?0:2)-sh[0],4),bend=mod(turn-initial,4);
    if(bend!==1&&bend!==3)continue;
    let pos={...start};const prefix=[pos];
    for(let i=0;i<=bendAt;i++){
      const length=Math.hypot(raw[i+1].x-raw[i].x,raw[i+1].y-raw[i].y);
      pos=advance(pos,mod(sh[i]+initial,4),i===bendAt?length*.5:length);
      prefix.push(pos);
    }
    const fit=fitOrthogonalSpan(prefix,start,bendPoint);
    if(fit.jog)continue;
    const shapes=roads.map(()=>[]),flags=roads.map(()=>[]);
    let valid=true,firstOverlap=0;
    // Split the approach at previously drawn edge boundaries. Flag only
    // verified same-road overlaps; never cover an unrelated road by name.
    function append(index,p,q){
      const ranges=[],cuts=[0,1];
      for(let j=0;j<reuse.edgeRoads.length;j++){
        const c=edgeCoverage(p,q,reuse.points[j],reuse.points[j+1]);
        if(!c||c.overlap<=1e-5)continue;
        const matching=reuse.edgeRoads[j]===roads[index]&&(
          index<a[0].end&&j<b[0].end||index>=joint.start&&index<joint.end&&j>=targetJoint.start&&j<targetJoint.end);
        if(!matching){valid=false;return}
        const lo=Math.max(0,c.lo/c.len),hi=Math.min(1,c.hi/c.len);
        ranges.push([lo,hi]);cuts.push(lo,hi);
        if(index<a[0].end)firstOverlap+=c.overlap;
      }
      cuts.sort((a,b)=>a-b);const ordered=cuts.filter((x,i)=>!i||x-cuts[i-1]>1e-8);
      if(!shapes[index].length)shapes[index].push(p);
      for(let i=1;i<ordered.length;i++){
        const t=ordered[i],mid=(ordered[i-1]+t)/2;
        shapes[index].push({x:p.x+(q.x-p.x)*t,y:p.y+(q.y-p.y)*t});
        flags[index].push(ranges.some(([lo,hi])=>mid>=lo-1e-8&&mid<=hi+1e-8));
      }
    }
    for(let i=0;i<fit.shapes.length&&valid;i++)for(let j=1;j<fit.shapes[i].length&&valid;j++)append(i,fit.shapes[i][j-1],fit.shapes[i][j]);
    if(!valid||reverseFacing&&firstOverlap<1e-5)continue;
    // The curve's second arm follows the already drawn junction road in
    // exact reverse geometry, using the existing labeled edge boundaries.
    const arm=target.slice(target.lengths[targetJoint.start],target.lengths[targetJoint.end]);
    shapes[bendAt].push(...arm.slice(1));flags[bendAt].push(...arm.slice(1).map(()=>true));
    for(let k=ai+1,j=bi+1;k<a.length;k++,j++){
      const u=a[k],v=b[j],from=src.lengths[u.start],span=src.lengths[u.end]-from;
      const map=i=>target.lengths[v.start]+(target.lengths[v.end]-target.lengths[v.start])*(src.lengths[i]-from)/span;
      for(let i=u.start;i<u.end;i++){
        shapes[i]=target.slice(map(i),map(i+1));flags[i]=shapes[i].slice(1).map(()=>true);
      }
    }
    if(shapes.some(s=>s.length<2))continue;
    return {vertices:[start,...shapes.map(s=>s.at(-1))],shapes,flags};
  }
  return null;
}
// Illustrative distances along an unpinned final road may be extended in
// advance, if that is sufficient for a verified curved terminal approach.
// No stop order, road name, or recorded turn is changed. Only applies to a
// same-service loop with real intervening stops and a matching common suffix.
function prepareTerminalLoop(chunk,opposite){
  if(chunk.stations.length<3||!opposite||opposite.stations.length<2)return chunk;
  const terminal=chunk.stations.at(-1),first=opposite.stations[0],second=opposite.stations[1];
  if(stationKey(terminal)!==stationKey(first))return chunk;
  const prior=chunk.stations.find(s=>stationKey(s)===stationKey(second));
  if(!prior||prior.index>=chunk.stations.at(-2).index)return chunk;
  const continuous=continuousWestLoopArrival(chunk,opposite);
  if(continuous)return continuous;
  const back=indexedPath(opposite),lo=back.stations.get(first.index),hi=back.stations.get(second.index);
  const last=chunk.segments.at(-1);
  if(!last||last.stationIndex!==terminal.index||last.edgeRoads.at(-1)!==terminal.road)return chunk;
  const p=last.points.at(-2),q=last.points.at(-1),length=Math.hypot(q.x-p.x,q.y-p.y);
  if(length<1e-6)return chunk;
  for(const extension of [0,48,96,152,216]){
    const end={x:q.x+(q.x-p.x)*extension/length,y:q.y+(q.y-p.y)*extension/length};
    if(extension&&chunk.stations.slice(0,-1).some(s=>pointSegmentDistance(s.point,q,end)<STATION_CLEARANCE))continue;
    const candidate=extension?{...chunk,stations:[...chunk.stations.slice(0,-1),{...terminal,point:end}],segments:[...chunk.segments.slice(0,-1),segmentShape(last,[...last.points.slice(0,-1),end])]}:chunk;
    const path=indexedPath(candidate),i=path.stations.get(terminal.index),j=path.stations.get(prior.index);
    const reuse={points:path.points.slice(j,i+1).reverse(),edgeRoads:path.edgeRoads.slice(j,i).reverse(),extraStops:chunk.stations.filter(s=>s.index>prior.index&&s.index<terminal.index).length};
    if(terminalLoopFit(back,lo,hi,reuse,end,prior.point))return candidate;
  }
  return chunk;
}
function alignChunk(chunk,anchors,placed,orthogonal=false,terminalSpans=new Map(),context=null){
  const path=indexedPath(chunk);if(!path.points.length)return chunk;
  const pins=[];
  for(const st of chunk.stations){
    const p=anchors.get(stationKey(st));if(p)pins.push({at:path.stations.get(st.index),point:p,key:stationKey(st)});
  }
  if(!pins.length)return chunk;
  let verifiedWestCurve=false;
  const mapped=path.points.map(p=>({...p})),pieces=new Map(),pieceRoads=new Map(),pieceSharedEdges=new Map(),shared=new Set();
  const first=pins[0],last=pins.at(-1);
  for(let i=0;i<=first.at;i++)mapped[i]=translated(path.points[i],path.points[first.at],first.point);
  for(let i=last.at;i<path.points.length;i++)mapped[i]=translated(path.points[i],path.points[last.at],last.point);
  for(let k=1;k<pins.length;k++){
    const a=pins[k-1],b=pins[k],lo=a.at,hi=b.at;
    if(lo===hi)continue;
    const source=path.points.slice(lo,hi+1),metric=pathMetrics(source);
    const terminalDeparture=lo===path.stations.get(chunk.stations[0]?.index)&&hi===path.stations.get(chunk.stations[1]?.index);
    const candidate=terminalSpans.get(JSON.stringify([a.key,b.key]))||sharedSpan(placed,a.key,b.key,spanSignature(path,lo,hi),context,terminalDeparture);
    const reuse=candidate?.terminalLoop?null:roadMatchedReuse(path,lo,hi,candidate);
    const noInner=!chunk.stations.some(s=>{const i=path.stations.get(s.index);return i>lo&&i<hi});
    const partial=noInner?(candidate?.terminalLoop?terminalLoopFit(path,lo,hi,candidate,a.point,b.point):reuse?.partial?partialStreetFit(path,lo,hi,reuse,a.point,b.point):!reuse?fitDifferentConnector(path,lo,hi,placed,context,a.point,b.point,a.key,b.key):null):null;
    if(partial){
      if(partial.verifiedWestCurve)verifiedWestCurve=true;
      for(let i=lo;i<=hi;i++)mapped[i]=partial.vertices[i-lo];
      for(const seg of path.segments)if(seg.start>=lo&&seg.end<=hi){
        const points=[mapped[seg.start]],roads=[],flags=[];
        for(let i=seg.start;i<seg.end;i++){
          points.push(...partial.shapes[i-lo].slice(1));roads.push(...partial.flags[i-lo].map(()=>path.edgeRoads[i]));flags.push(...partial.flags[i-lo]);
        }
        pieces.set(seg,points);pieceRoads.set(seg,roads);pieceSharedEdges.set(seg,flags);
      }
    }else if(reuse&&!reuse.partial){
      const target=pathMetrics(reuse.points);
      // Match actual road boundaries before interpolating station/step points.
      // A proportional fit across the entire span can otherwise slide a stop
      // and a road label across a corner onto the wrong road.
      const runAt=i=>Math.max(0,reuse.source.findIndex(r=>i-lo<=r.end));
      const base=i=>{
        const k=runAt(i),a=reuse.source[k],b=reuse.target[k],d=metric.lengths[a.end]-metric.lengths[a.start];
        const t=d?(metric.lengths[i-lo]-metric.lengths[a.start])/d:0;
        return target.lengths[b.start]+(target.lengths[b.end]-target.lengths[b.start])*t;
      };
      const boundary=new Map(reuse.source.slice(0,-1).map((r,i)=>[lo+r.end,target.lengths[reuse.target[i].end]]));
      // Different stop names may fall at the same illustrative midpoint when
      // directions have different extra stops. Keep them distinguishable by
      // sliding only unshared stops along the common path, in travel order.
      const inner=chunk.stations.map(s=>({s,i:path.stations.get(s.index)})).filter(({i})=>i>lo&&i<hi);
      const occupied=placed.flatMap(l=>l.chunk.stations).map(s=>({key:stationKey(s),point:s.point}));
      const controls=[{i:lo,d:0}],events=[...boundary].map(([i,d])=>({i,d,fixed:true}));
      for(const {s,i} of inner)events.push({i,d:base(i),s});
      events.sort((a,b)=>a.i-b.i||Number(b.fixed||false)-Number(a.fixed||false));
      for(let n=0;n<events.length;n++){
        const {s,i,d,fixed}=events[n],min=controls.at(-1).d,max=events[n+1]?.d??target.total;
        let selected=d;
        if(!fixed&&!boundary.has(i)){
          const free=(x,clearance=STATION_CLEARANCE)=>{const p=target.at(x);return occupied.every(o=>o.key===stationKey(s)||Math.hypot(o.point.x-p.x,o.point.y-p.y)>=clearance-1e-6)};
          if(!free(d)){
            for(const shift of [46,-46,64,-64,82,-82,100,-100,23,-23]){
              const c=d+shift;if(c>min+16&&c<max-16&&free(c)){selected=c;break}
            }
            // A direction-specific stop can be on the short approach just
            // beyond a shared corner. Keep it on its recorded road instead
            // of pushing it off the verified corridor to satisfy ideal spacing.
            if(!free(selected)){
              const margin=Math.min(8,(max-min)/4),low=min+margin,high=max-margin;
              if(high>=low){
                const nearest=Math.max(low,Math.min(high,d)),choices=[nearest,low,high];
                for(let shift=2;shift<=Math.min(high-low,120);shift+=2){
                  if(nearest-shift>=low)choices.push(nearest-shift);
                  if(nearest+shift<=high)choices.push(nearest+shift);
                }
                choices.sort((a,b)=>Math.abs(a-d)-Math.abs(b-d));
                const normal=choices.find(x=>free(x));
                const compact=normal??choices.find(x=>free(x,SHARED_STATION_CLEARANCE));
                if(compact!==undefined)selected=compact;
              }
            }
          }
        }
        if(controls.at(-1).i!==i)controls.push({i,d:selected});
        if(s)occupied.push({key:stationKey(s),point:target.at(selected)});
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
        const begin=distance(seg.start),end=distance(seg.end),points=target.slice(begin,end),roads=[];
        let d=begin;
        for(let j=1;j<points.length;j++){
          const len=Math.hypot(points[j].x-points[j-1].x,points[j].y-points[j-1].y),mid=d+len/2;
          const k=target.lengths.findIndex((v,i)=>i>0&&v>=mid-1e-7);
          roads.push(reuse.edgeRoads[Math.max(0,k-1)]||seg.segment.road);d+=len;
        }
        pieces.set(seg,points);pieceRoads.set(seg,roads);shared.add(seg);
      }
    }else if(orthogonal){
      const fit=fitOrthogonalSpan(source,a.point,b.point);
      for(let i=lo;i<=hi;i++)mapped[i]=fit.vertices[i-lo];
      for(const seg of path.segments)if(seg.start>=lo&&seg.end<=hi){
        const points=[mapped[seg.start]],roads=[];
        for(let i=seg.start;i<seg.end;i++)for(const p of fit.shapes[i-lo].slice(1)){
          points.push(p);roads.push(path.edgeRoads[i]);
        }
        pieces.set(seg,points);pieceRoads.set(seg,roads);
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
  return {...chunk,...(verifiedWestCurve?{verifiedWestCurve:true}:{}),stations:chunk.stations.map(st=>({...st,point:{...mapped[path.stations.get(st.index)]}})),segments:path.segments.map(s=>{
    const points=pieces.has(s)?pieces.get(s).map(p=>({...p})):mapped.slice(s.start,s.end+1).map(p=>({...p}));
    points[0]={...mapped[s.start]};points[points.length-1]={...mapped[s.end]};
    return {...segmentShape(s.segment,points,shared.has(s),pieceRoads.get(s)|| (points.length===s.segment.points.length?s.segment.edgeRoads:points.slice(1).map(()=>s.segment.road))),...(pieceSharedEdges.has(s)?{sharedEdges:pieceSharedEdges.get(s)}:{})};
  })};
}
// A drawing coordinate is never evidence of a common station or road. Keep
// different station identities a full marker diameter apart, even if alignment
// (or an extra stop on a common road) initially puts them at the same point.
const STATION_CLEARANCE=46;
// The overlay marker diameter including its border is 31 units.
// Prefer 46 for labels, but allow a compact 34 on validated shared roads.
const SHARED_STATION_CLEARANCE=34;
function separateStations(chunk,anchors,placed){
  const positions=new Map(anchors),path=indexedPath(chunk),controls=[];
  const earlier=placed.flatMap(l=>l.chunk.segments.flatMap(s=>s.points.slice(1).map((p,i)=>[s.points[i],p])));
  for(const st of chunk.stations){
    const key=stationKey(st),at=path.stations.get(st.index);
    if(!positions.has(key)){
      const p=st.point,shared=path.segments.some(s=>s.segment.sharedPath&&(s.start===at||s.end===at));
      const clearance=shared?SHARED_STATION_CLEARANCE:STATION_CLEARANCE;
      const free=q=>[...positions.values()].every(v=>Math.hypot(v.x-q.x,v.y-q.y)>=clearance-1e-6)&&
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
      return unchanged?segment:{...segmentShape(segment,points,false),sharedEdges:undefined};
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
function separateCorridors(chunk,placed,planned=[],verifiedRoads=[]){
  const prior=[],occupied=[];
  for(const l of placed){
    occupied.push(...l.chunk.stations.map(s=>s.point));
    for(const s of l.chunk.segments)for(let i=1;i<s.points.length;i++)prior.push({a:s.points[i-1],b:s.points[i],id:s.corridorIds?.[i-1],road:s.edgeRoads[i-1]});
  }
  const seen=[...prior],markers=occupied.concat(chunk.stations.map(s=>s.point));
  let serial=0;
  const newId=()=>placed.length+':'+serial++;
  const westTerminals=chunk.continuousWestLoop||chunk.verifiedWestCurve||chunk.verifiedWestApproach?chunk.stations.filter(s=>s.name==='外马路西'&&s.road==='外马路'):[];
  const ownWestMarker=(p,road)=>road==='外马路'&&westTerminals.some(st=>near(p,st.point));
  function free(a,b,road){
    if(near(a,b))return true;
    return !seen.some(e=>corridorsClash(a,b,e.a,e.b))&&
      !markers.some(p=>!ownWestMarker(p,road)&&!near(p,a)&&!near(p,b)&&pointSegmentDistance(p,a,b)<20)&&
      !planned.some(s=>s.road!==road&&!near(s.point,a)&&!near(s.point,b)&&pointSegmentDistance(s.point,a,b)<20);
  }
  // Choose a parallel offset with tapered joins. A segment may cross a
  // different path at an isolated point, but must not run down its centerline.
  // In the grid layout, score compact candidates instead of falling back
  // to a giant triangle when a vertex happens to be close to a station.
  // Coincident unverified centerlines remain a hard exclusion; a point
  // crossing is allowed because it does not create a shared road or stop.
  function compactDetour(a,b,road){
    if(free(a,b,road))return [a,b];
    const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
    if(len<1e-7)return [a,b];
    const ux=dx/len,uy=dy/len,obstacles=markers.filter(p=>!ownWestMarker(p,road)).concat(planned.filter(s=>s.road!==road).map(s=>s.point)),clean=points=>points.filter((p,i)=>!i||!near(p,points[i-1]));
    let best=null;
    function offer(input){
      const points=clean(input);let cost=0;
      for(let i=1;i<points.length;i++){
        const p=points[i-1],q=points[i],length=Math.hypot(q.x-p.x,q.y-p.y);cost+=length;
        if(Math.abs(q.x-p.x)>1e-6&&Math.abs(q.y-p.y)>1e-6)cost+=Math.max(0,length-70)*8;
        if(seen.some(e=>{const c=edgeCoverage(p,q,e.a,e.b);return c&&c.overlap>1e-5}))return;
        for(const e of seen)if(corridorsClash(p,q,e.a,e.b))cost+=130;
        for(const m of obstacles){
          if(near(p,m)||near(q,m))continue;
          const endDistance=Math.min(Math.hypot(p.x-m.x,p.y-m.y),Math.hypot(q.x-m.x,q.y-m.y));
          const d=pointSegmentDistance(m,p,q);
          // A pre-existing corner near a marker cannot be moved by detouring
          // its edge. Penalize approaches towards the marker, not endpoint
          // proximity that every candidate necessarily has.
          if(d<20&&d<endDistance-1e-5)cost+=(20-d)*28;
        }
      }
      cost+=(points.length-2)*16;
      if(!best||cost<best.cost)best={cost,points};
    }
    offer([a,b]);
    for(const offset of [26,40,54,70,92,116,146,180])for(const sign of [1,-1]){
      const n=offset*sign,vx=-uy*n,vy=ux*n,taper=Math.min(len*.4,offset);
      // Perpendicular jog, 45-degree taper, and asymmetric inset provide
      // alternatives when another route already occupies the initial turn.
      offer([a,{x:a.x+vx,y:a.y+vy},{x:b.x+vx,y:b.y+vy},b]);
      offer([a,{x:a.x+ux*taper+vx,y:a.y+uy*taper+vy},{x:b.x-ux*taper+vx,y:b.y-uy*taper+vy},b]);
      for(const t of len<220?[.25,.5,.75]:[]){
        const mid={x:a.x+dx*t+vx,y:a.y+dy*t+vy};
        offer([a,mid,b]);
      }
      if(best&&best.cost<=len+offset*2+32)break;
    }
    if(best)return best.points;
    // With a finite number of occupied edges, a compact non-collinear
    // crossing can always be found without fabricating a shared corridor.
    for(let k=1;;k++){
      const angle=k*2.399963229728653,rad=20+Math.floor(k/24)*12,mid={x:(a.x+b.x)/2+Math.cos(angle)*rad,y:(a.y+b.y)/2+Math.sin(angle)*rad};
      offer([a,mid,b]);if(best)return best.points;
    }
  }
  function detour(a,b,road){
    if(planned.length)return compactDetour(a,b,road);
    if(free(a,b,road))return [a,b];
    const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy),ux=dx/len,uy=dy/len;
    const taper=Math.min(28,len*.27);
    for(let offset=46;offset<=460;offset+=23)for(const sign of [1,-1]){
      const n=offset*sign,points=[a,{x:a.x+ux*taper-uy*n,y:a.y+uy*taper+ux*n},{x:b.x-ux*taper-uy*n,y:b.y-uy*taper+ux*n},b];
      if(points.slice(1).every((p,i)=>free(points[i],p,road)))return points;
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
  // Recognize only contiguous, collinear runs that actually meet a verified
  // adjacent-stop interval. A remote section with the same road name does
  // not qualify. No missing edge is created by this operation.
  const path=indexedPath(chunk),verified=new Map();
  for(const h of verifiedRoads){
    const matches=i=>path.edgeRoads[i]===h.road&&[path.points[i],path.points[i+1]].every(p=>Math.abs(p[h.axis]-h.line)<1e-6);
    const along=h.axis==='x'?'y':'x';
    for(let i=0;i<path.edgeRoads.length;){
      if(!matches(i)){i++;continue}
      let j=i+1;while(j<path.edgeRoads.length&&matches(j))j++;
      const values=path.points.slice(i,j+1).map(p=>p[along]);
      if(Math.min(...values)<=h.hi+1e-6&&Math.max(...values)>=h.lo-1e-6)for(let k=i;k<j;k++)verified.set(k,h);
      i=j;
    }
  }
  const starts=new Map(path.segments.map(s=>[s.segment,s.start]));
  return {...chunk,segments:chunk.segments.map(s=>{
    const points=[s.points[0]],corridorIds=[],edgeRoads=[];
    for(let i=1;i<s.points.length;i++){
      const a=s.points[i-1],b=s.points[i],road=s.edgeRoads[i-1];
      if(near(a,b))continue;
      const source=(s.sharedPath||s.sharedEdges?.[i-1])&&prior.find(e=>{
        const c=edgeCoverage(a,b,e.a,e.b);return e.id!=null&&e.road===road&&c&&c.overlap>=c.len-1e-5;
      });
      const hint=verified.get(starts.get(s)+i-1);
      const confirmed=hint&&!seen.some(e=>e.id!==hint.id&&corridorsClash(a,b,e.a,e.b))&&
        !planned.some(st=>st.road!==road&&!near(st.point,a)&&!near(st.point,b)&&pointSegmentDistance(st.point,a,b)<20);
      const shape=confirmed||source?[a,b]:detour(a,b,road);
      for(let j=1;j<shape.length;j++){
        const id=confirmed?hint.id:source?source.id:newId(),p=shape[j-1],q=shape[j];
        points.push(q);corridorIds.push(id);edgeRoads.push(road);seen.push({a:p,b:q,id,road});
      }
    }
    // Degenerate source edges are retained only if no drawable edge exists.
    if(points.length===1){points.push(s.points.at(-1));corridorIds.push(newId());edgeRoads.push(s.road)}
    const result=segmentShape(s,points,s.sharedPath&&corridorIds.every(id=>prior.some(e=>e.id===id)),edgeRoads);
    return {...result,corridorIds,sharedEdges:undefined};
  })};
}
// Xidi turning circuit, only for the exact two independently recorded legs.
// A generic fit between the two platforms can skew the return leg and draw
// a second Shangping/Waima road. Instead use one shared corner and centerline
// for those streets, while retaining the distinct Haibin/Zhiping approaches.
function xidiLoopLeg(chunk,direction){
  if(!chunk||chunk.stations.length<2)return null;
  const arriving=direction==='outbound',pair=arriving?chunk.stations.slice(-2):chunk.stations.slice(0,2);
  const names=pair.map(s=>s.name+'|'+s.road).join(';');
  if(names!==(arriving?'外马路西|外马路;西堤|至平路':'西堤|至平路;外马路西|外马路'))return null;
  const segments=chunk.segments.filter(s=>s.stationIndex===pair[1].index);
  const signature=segments.map(s=>s.from+'|'+s.road+'|'+s.delta).join(';');
  const expected=arriving?'外马路|商平路|1;商平路|至平路|-1;至平路|至平路|1;至平路|至平路|-1':'至平路|海滨路|-1;海滨路|至平路|-1;至平路|商平路|1;商平路|外马路|-1';
  return signature===expected?{pair,segments}:null;
}
function syncXidiProfileLayers(layers){
  const replacements=new Map();
  for(const out of layers.filter(l=>l.direction==='outbound')){
    const a=xidiLoopLeg(out.chunk,'outbound');if(!a)continue;
    const inbound=layers.find(l=>l.routeId===out.routeId&&l.direction==='inbound'&&xidiLoopLeg(l.chunk,'inbound'));
    const b=xidiLoopLeg(inbound?.chunk,'inbound');if(!b)continue;
    const wai=a.pair[0].point,xidi=a.pair[1].point;
    if(!near(wai,b.pair[1].point)||!near(xidi,b.pair[0].point))continue;
    // Select the right-angle orientation supported by the two existing
    // station anchors. Never move them or any adjacent stop to fit this loop.
    const dx=xidi.x-wai.x,dy=xidi.y-wai.y;
    let axes=null;
    for(let h=0;h<4;h++){
      const u=dirs[h],v=dirs[mod(h+1,4)],x=dx*u[0]+dy*u[1],y=dx*v[0]+dy*v[1];
      if(x>=40&&y>=40){axes={u,v,x,y};break}
    }
    if(!axes)continue;
    const {u,v,x,y}=axes;
    // The neighboring leg still enters/leaves Wai Ma in the recorded
    // direction. Do not install a template that would create a U-turn.
    const arrives=out.chunk.segments.filter(s=>s.stationIndex===a.pair[0].index).at(-1),
      leaves=inbound.chunk.segments.find(s=>s.stationIndex>b.pair[1].index);
    const along=(p,q)=>{const dx=q.x-p.x,dy=q.y-p.y;return dx*u[0]+dy*u[1]};
    if(arrives&&along(arrives.points.at(-2),wai)<=0||leaves&&along(wai,leaves.points[1])>=0)continue;
    const at=(t,w)=>({x:wai.x+u[0]*x*t+v[0]*y*w,y:wai.y+u[1]*x*t+v[1]*y*w});
    const first=at(.12,0),second=at(.12,.5),third=at(.62,.5),fourth=at(.62,1),
      fifth=at(1.12,1),sixth=at(1.12,.5);
    const shang=at(.12,.38),zhi=at(.5,.5),zhiTurn=at(.62,.88),hai=at(1.12,.62);
    // IDs are local to these exact station anchors and physical road arms.
    // Splitting a shared arm at different intermediate waypoints still gives
    // both directions (and both services) the same network centerline.
    const id='xidi-circuit:'+pointKey(wai)+':'+pointKey(xidi)+':';
    const shared=new Set(['wai','shang','zhi-a']);
    function patch(layer,leg,shapes){
      const bySegment=new Map(leg.segments.map((s,i)=>{
        const [points,roads,arms]=shapes[i];
        return [s,{...segmentShape(s,points,arms.every(a=>shared.has(a)),roads),
          corridorIds:arms.map(a=>id+a),sharedEdges:undefined}];
      }));
      replacements.set(layer,{...layer,chunk:{...layer.chunk,verifiedXidiLoop:true,segments:layer.chunk.segments.map(s=>bySegment.get(s)||s)}});
    }
    patch(out,a,[
      [[wai,first,shang],['外马路','商平路'],['wai','shang']],
      [[shang,second,zhi],['商平路','至平路'],['shang','zhi-a']],
      [[zhi,third,zhiTurn],['至平路','至平路'],['zhi-a','zhi-b']],
      [[zhiTurn,fourth,xidi],['至平路','至平路'],['zhi-b','zhi-c']]
    ]);
    patch(inbound,b,[
      [[xidi,fifth,hai],['至平路','海滨路'],['zhi-d','hai']],
      [[hai,sixth,third,zhi],['海滨路','至平路','至平路'],['hai','zhi-e','zhi-a']],
      [[zhi,second,shang],['至平路','商平路'],['zhi-a','shang']],
      [[shang,first,wai],['商平路','外马路'],['shang','wai']]
    ]);
  }
  return layers.map(l=>replacements.get(l)||l);
}
// Match the actual consecutive station identities AND every recorded turn.
// These profiles are schematic fixes, not inferential edits to route records.
const wuqiaoOut=[
  ['光华路西','光华路'],
  ['乌桥头','同济直路',[['光华桥',-1],['同济直路',0]]],
  ['福平路','福平路',[['同济桥',0],['同平路',0],['韩堤路',-1],['福平路',1]]],
  ['金凤坛(民族路)','民族路',[['镇平路',-1],['民族路',1]]],
  ['外马路西','外马路',[['升平路',-1],['外马路',1]]]
],wuqiaoBack=[
  ['外马路西','外马路'],
  ['金凤坛(环岛西北侧)','镇平路',[['升平路',-1],['民族路',1],['镇平路',-1]]],
  ['乌桥头','同平路',[['同平路',1]]],
  ['光华路西','光华路',[['同济桥',0],['同济直路',0],['光华桥',0],['光华路',1]]]
],queshiOut=[
  ['汽车渡口','南滨路'],
  ['市三医院','礐石海旁路',[['礐石海旁路',1],['礐石海旁路',-1]]],
  ['礐石风景区','礐石海旁路',[['礐石海旁路',0]]],
  ['轮渡码头','南滨路',[['礐石渡口路',-1],['南滨路',1]]],
  ['礐石中专','南滨路',[['南滨路',0]]]
],queshiBack=[
  ['礐石中专','南滨路'],
  ['礐石风景区','礐石海旁路',[['礐石海旁路',-1],['礐石海旁路',1]]],
  ['轮渡码头','南滨路',[['礐石渡口路',1],['南滨路',-1]]],
  ['汽车渡口','南滨路',[['南滨路',0]]]
];
const bridge11Out=[
  ['西堤','至平路'],
  ['上人家','南滨路',[['海墘内街',-1],['镇邦路',-1],['西堤路',1],['永泰路',-1],['礐石大桥',0],['南滨路',-1]]]
],bridge11Back=[
  ['上人家','南滨路'],
  ['西堤','至平路',[['礐石大桥',1],['安平路',0],['西堤路',1],['镇邦路',-1],['海墘内街',1],['至平路',1]]]
];
// Confirmed terminal circuit: the return enters Yuejin Road from Li'an
// Road; the common Yuejin arm is straight, not a rotated diagonal.
const yuejinOut=[
  ['工人文化宫','跃进路'],
  ['跃进路','跃进路',[['跃进路',0]]],
  ['总工会','南海路',[['南海路',1]]]
],yuejinBack=[
  ['总工会','南海路'],
  ['新华','外马路',[['外马路',1]]],
  ['利安路','利安路',[['利安路',1]]],
  ['工人文化宫','跃进路',[['跃进路',-1]]]
];
function recordedSpan(chunk,profile){
  if(!chunk)return null;
  for(let i=0;i+profile.length<=chunk.stations.length;i++){
    const stations=chunk.stations.slice(i,i+profile.length),legs=[];
    if(!stations.every((st,j)=>st.name===profile[j][0]&&st.road===profile[j][1]&&(!j||st.index===stations[j-1].index+1)))continue;
    let ok=true;
    for(let j=1;j<stations.length;j++){
      const steps=chunk.segments.filter(s=>s.stationIndex===stations[j].index),expect=profile[j][2];
      if(steps.length!==expect.length||!steps.every((s,k)=>s.road===expect[k][0]&&s.delta===expect[k][1]&&s.from===(k?expect[k-1][0]:stations[j-1].road))){ok=false;break}
      legs.push(steps);
    }
    if(ok)return {stations,legs};
  }
  return null;
}
function collectRoadRefs(legs){
  const refs=[];
  for(const s of legs.flat())for(let i=1;i<s.points.length;i++){
    const p=s.points[i-1],q=s.points[i],road=s.edgeRoads[i-1],id=s.corridorIds?.[i-1];if(near(p,q))continue;
    const old=refs.at(-1);
    if(old?.road===road&&near(old.points.at(-1),p)){old.points.push(q);old.ids.push(id)}
    else refs.push({road,points:[p,q],ids:[id]});
  }
  return refs;
}
const reverseRoadRef=r=>({...r,points:r.points.slice().reverse(),ids:r.ids.slice().reverse()});
function roadRefSlice(ref,from,to){
  const metric=pathMetrics(ref.points),a=from*metric.total,b=to*metric.total,points=metric.slice(a,b),ids=[];
  let d=a;for(let i=1;i<points.length;i++){
    const len=Math.hypot(points[i].x-points[i-1].x,points[i].y-points[i-1].y);
    const k=metric.lengths.findIndex((v,j)=>j>0&&v>=d+len/2-1e-7);ids.push(ref.ids[Math.max(0,k-1)]);d+=len;
  }
  return {...ref,points,ids};
}
function joinRoadRef(a,b){
  return {road:a.road,points:[...a.points,...b.points.slice(1)],ids:[...a.ids,...b.ids]};
}
function shapeRoadRefs(s,refs){
  const points=[refs[0].points[0]],roads=[],ids=[];
  for(const r of refs){points.push(...r.points.slice(1));roads.push(...r.ids.map(()=>r.road));ids.push(...r.ids)}
  return {...segmentShape(s,points,false,roads),corridorIds:ids,sharedEdges:undefined};
}
function refLeg(steps,refs){
  if(steps.length!==refs.length-1)return null;
  return steps.map((s,i)=>shapeRoadRefs(s,[
    roadRefSlice(refs[i],i?.76:0,1),
    roadRefSlice(refs[i+1],0,i===steps.length-1?1:.76)
  ]));
}
function rewriteLocal(chunk,span,legs,positions){
  const patches=new Map();span.legs.forEach((ss,i)=>ss.forEach((s,j)=>patches.set(s,legs[i][j])));
  return {...chunk,verifiedRoute11:true,segments:chunk.segments.map(s=>patches.get(s)||s),
    stations:chunk.stations.map(st=>positions.has(st.index)?{...st,point:positions.get(st.index)}:st)};
}
function syncYuejinLayers(layers){
  const result=layers.slice(),eps=1e-6;
  for(let i=0;i<result.length;i++){
    const out=result[i];if(out.direction!=='outbound')continue;
    const a=recordedSpan(out.chunk,yuejinOut);if(!a)continue;
    const j=result.findIndex(l=>l.direction==='inbound'&&l.routeId===out.routeId&&recordedSpan(l.chunk,yuejinBack));
    if(j<0)continue;
    const back=result[j],b=recordedSpan(back.chunk,yuejinBack),P=a.stations[0].point,H=a.stations[1].point,T=a.stations[2].point;
    if(!near(P,b.stations[3].point)||!near(T,b.stations[0].point))continue;
    const refs=collectRoadRefs(a.legs);
    if(refs.map(r=>r.road).join('|')!=='跃进路|南海路')continue;
    const J=refs[0].points.at(-1),dx=J.x-P.x,dy=J.y-P.y,L=Math.hypot(dx,dy);
    if(L<60||Math.abs(dx)>eps&&Math.abs(dy)>eps)continue;
    const u={x:dx/L,y:dy/L},v={x:-u.y,y:u.x};
    const at=(t,w)=>({x:P.x+u.x*t+v.x*w,y:P.y+u.y*t+v.y*w});
    const local=p=>({t:(p.x-P.x)*u.x+(p.y-P.y)*u.y,w:(p.x-P.x)*v.x+(p.y-P.y)*v.y});
    const h=local(H),end=local(T);
    // Do not alter a curved/detoured outbound span or its fixed station
    // positions. Only fit onto its existing straight, recorded road arms.
    const monotone=(ref,axis,constant)=>ref.points.every((p,k)=>{
      const q=local(p),prev=k&&local(ref.points[k-1]),other=axis==='t'?'w':'t';
      return Math.abs(q[other]-constant)<eps&&(!k||q[axis]>=prev[axis]-eps);
    });
    if(h.t<=eps||h.t>=L-eps||end.w<40||Math.abs(end.t-L)>eps||
       !monotone(refs[0],'t',0)||!monotone(refs[1],'w',L))continue;
    const x=b.stations[1],li=b.stations[2];
    // Preserve a shared station's already established network coordinate;
    // move only the two unshared intermediate return stops when necessary.
    const fixed=st=>result.some((l,k)=>k!==j&&l.chunk.stations.some(t=>stationKey(t)===stationKey(st)))||
      back.chunk.stations.some(t=>t.index!==st.index&&stationKey(t)===stationKey(st));
    const xFixed=fixed(x),liFixed=fixed(li),oldX=local(x.point),oldLi=local(li.point);
    const lT=liFixed?oldLi.t:Math.min(h.t*.5,xFixed?oldX.t*.5:L*.4),
      xT=xFixed?oldX.t:(lT+L)*.5,
      xW=xFixed?oldX.w:Math.max(end.w+64,liFixed?oldLi.w+48:0),
      lW=liFixed?oldLi.w:xW*.5;
    // If the fixed network anchors cannot express the recorded turns,
    // leave the existing global layout alone rather than move shared stops.
    if(!(lT>eps&&xT>lT+eps&&L>xT+eps&&xW>end.w+eps&&lW>eps&&xW>lW+eps))continue;
    const X=xFixed?x.point:at(xT,xW),Li=liFixed?li.point:at(lT,lW),A=at(L,xW),B=at(lT,xW),C=at(lT,0);
    const collision=(p,st)=>result.some(l=>l.chunk.stations.some(t=>stationKey(t)!==stationKey(st)&&
      stationKey(t)!==stationKey(x)&&stationKey(t)!==stationKey(li)&&Math.hypot(t.point.x-p.x,t.point.y-p.y)<STATION_CLEARANCE-1e-6));
    if(!xFixed&&collision(X,x)||!liFixed&&collision(Li,li)||Math.hypot(X.x-Li.x,X.y-Li.y)<STATION_CLEARANCE-1e-6)continue;
    // The return really shares only the existing Yuejin arm from Li'an
    // junction to Gongren Wenhuagong, not the whole outgoing circuit.
    const id='yuejin-loop:'+pointKey(P)+':'+pointKey(T)+':';
    const road=(name,p,q)=>({road:name,points:[p,q],ids:[id+name]});
    const shared=reverseRoadRef(roadRefSlice(refs[0],0,lT/L));
    const r1=shapeRoadRefs(b.legs[0][0],[road('南海路',T,A),road('外马路',A,X)]),
      r2=shapeRoadRefs(b.legs[1][0],[road('外马路',X,B),road('利安路',B,Li)]),
      r3=shapeRoadRefs(b.legs[2][0],[road('利安路',Li,C),shared]);
    const patches=new Map([[b.legs[0][0],r1],[b.legs[1][0],r2],[b.legs[2][0],r3]]),
      positions=new Map([[x.index,X],[li.index,Li]]);
    result[i]={...out,chunk:{...out.chunk,verifiedYuejinLoop:true}};
    result[j]={...back,chunk:{...back.chunk,verifiedYuejinLoop:true,segments:back.chunk.segments.map(s=>patches.get(s)||s),
      stations:back.chunk.stations.map(st=>positions.has(st.index)?{...st,point:positions.get(st.index)}:st)}};
  }
  return result;
}
function route11City(out,back,a,b){
  // Reuse the ACTUAL placed outbound geometry, including all of its existing
  // station anchors. Only extend the two streets to their recorded junction.
  const refs=collectRoadRefs(a.legs);
  if(refs.map(r=>r.road).join('|')!=='光华路|光华桥|同济直路|同济桥|同平路|韩堤路|福平路|镇平路|民族路|升平路|外马路')return null;
  const h=refs[4].points.at(-1),h0=refs[4].points.at(-2),z=refs[7].points[0],z1=refs[7].points[1];
  const d={x:h.x-h0.x,y:h.y-h0.y},e={x:z.x-z1.x,y:z.y-z1.y};
  const det=d.x*e.y-d.y*e.x;if(Math.abs(det)<1e-7)return null;
  const diff={x:z.x-h.x,y:z.y-h.y},t=(diff.x*e.y-diff.y*e.x)/det,v=(diff.x*d.y-diff.y*d.x)/det;
  if(t*Math.hypot(d.x,d.y)<60||v*Math.hypot(e.x,e.y)<60||Math.abs(d.x*e.x+d.y*e.y)>1e-6*Math.hypot(d.x,d.y)*Math.hypot(e.x,e.y))return null;
  const p={x:h.x+t*d.x,y:h.y+t*d.y};
  const id='wuqiao:'+pointKey(h)+':'+pointKey(z)+':';
  const zExt={road:'镇平路',points:[z,p],ids:[id+'zhen']},tExt={road:'同平路',points:[p,h],ids:[id+'tong']};
  const g=roadRefSlice(zExt,0,.5),zTail=roadRefSlice(zExt,.5,1);
  const tong=reverseRoadRef(refs[4]),u=roadRefSlice(tong,0,.55),uTail=roadRefSlice(tong,.55,1);
  const leg1=refLeg(b.legs[0],[reverseRoadRef(refs[10]),reverseRoadRef(refs[9]),reverseRoadRef(refs[8]),joinRoadRef(reverseRoadRef(refs[7]),g)]);
  const leg2=refLeg(b.legs[1],[zTail,joinRoadRef(tExt,u)]);
  const leg3=refLeg(b.legs[2],[uTail,reverseRoadRef(refs[3]),reverseRoadRef(refs[2]),reverseRoadRef(refs[1]),reverseRoadRef(refs[0])]);
  return rewriteLocal(back,b,[leg1,leg2,leg3],new Map([[b.stations[1].index,g.points.at(-1)],[b.stations[2].index,u.points.at(-1)]]));
}
function route11Beach(out,back,a,b){
  const A=a.stations[0].point,C=a.stations[4].point;
  const dx=C.x-A.x,dy=C.y-A.y,L=Math.hypot(dx,dy);
  if(L<280||Math.abs(dx)>1e-6&&Math.abs(dy)>1e-6)return null;
  const u={x:dx/L,y:dy/L},v={x:-u.y,y:u.x},at=(t,w)=>({x:A.x+u.x*t+v.x*w,y:A.y+u.y*t+v.y*w});
  const along=p=>(p.x-A.x)*u.x+(p.y-A.y)*u.y,across=p=>(p.x-A.x)*v.x+(p.y-A.y)*v.y;
  const H=a.stations[1].point,S=a.stations[2].point,F=a.stations[3].point;
  const W=across(S),h=along(H),s=along(S),f=along(F);
  if(W<40||Math.abs(across(H)-W)>1e-5||Math.abs(across(F))>1e-5||h<40||s-h<40||f-s<40||L-f<60)return null;
  const t1=along(a.legs[0][0].points[1]),t=(f+L)/2;
  if(t1<=0||t1>=h)return null;
  // One common junction on each road, with the two directional platforms
  // before/after the junction as confirmed by the user. Distances are
  // illustrative: no road offsets and no simulated U-turn.
  const j=s+Math.min(48,(f-s)*.35),sb=j+Math.min(48,(t-j)*.25),fb=j-Math.min(152,(j-t1)*.4);
  const P=at(t1,0),Q=at(t1,W),K=at(j,W),J=at(j,0),T=at(t,0),V=at(t,W),
    SB=at(sb,W),FB=at(fb,0),M=at(j,W*.25),M1=at(t1,W*.76),M2=at(t,W*.76);
  const id='queshi:'+pointKey(A)+':'+pointKey(C)+':',N='南滨路',B='礐石海旁路',Ferry='礐石渡口路';
  const seg=(st,points,roads,arms)=>({...segmentShape(st,points,false,roads),corridorIds:arms.map(arm=>id+arm),sharedEdges:undefined});
  const ferryLeg=(ss,scenic,ferry)=>[
    seg(ss[0],[scenic,K,M],[B,Ferry],['shore','ferry']),
    seg(ss[1],[M,J,ferry],[Ferry,N],['ferry','nan'])
  ];
  const ol=[
    [seg(a.legs[0][0],[A,P,M1],[N,B],['nan','approach-a']),seg(a.legs[0][1],[M1,Q,H],[B,B],['approach-a','shore'])],
    [seg(a.legs[1][0],[H,S],[B],['shore'])],
    ferryLeg(a.legs[2],S,F),
    [seg(a.legs[3][0],[F,T,C],[N,N],['nan','nan'])]
  ],bl=[
    [seg(b.legs[0][0],[C,T,M2],[N,B],['nan','approach-b']),seg(b.legs[0][1],[M2,V,SB],[B,B],['approach-b','shore'])],
    ferryLeg(b.legs[1],SB,FB),
    [seg(b.legs[2][0],[FB,P,A],[N,N],['nan','nan'])]
  ];
  const platforms=(chunk,indexes)=>({...chunk,stations:chunk.stations.map(st=>indexes.includes(st.index)?{...st,separatePlatform:true}:st)});
  return [
    platforms(rewriteLocal(out,a,ol,new Map()),[a.stations[2].index,a.stations[3].index]),
    platforms(rewriteLocal(back,b,bl,new Map([[b.stations[1].index,SB],[b.stations[2].index,FB]])),[b.stations[1].index,b.stations[2].index])
  ];
}
function route11Bridge(back,a,b){
  const refs=collectRoadRefs(a.legs);
  if(refs.map(r=>r.road).join('|')!=='至平路|海墘内街|镇邦路|西堤路|永泰路|礐石大桥|南滨路')return null;
  const old=reverseRoadRef(refs[4]),start=old.points[0],end=old.points.at(-1),
    dx=end.x-start.x,dy=end.y-start.y,len=Math.hypot(dx,dy);
  if(len<105||Math.abs(dx)>1e-6&&Math.abs(dy)>1e-6)return null;
  // The two recorded street names differ. Never silently merge them.
  // Offset only this schematic arm on the outside of the following turn;
  // the short joins express uncertainty about actual junction positions.
  const ux=dx/len,uy=dy/len,offset=Math.min(48,len*.24),taper=Math.min(32,len*.24);
  const points=[start,{x:start.x+ux*taper+uy*offset,y:start.y+uy*taper-ux*offset},
    {x:end.x-ux*taper+uy*offset,y:end.y-uy*taper-ux*offset},end];
  const anping={road:'安平路',points,ids:points.slice(1).map(()=> 'anping11:'+pointKey(start)+':'+pointKey(end))};
  const leg=refLeg(b.legs[0],[reverseRoadRef(refs[6]),reverseRoadRef(refs[5]),anping,reverseRoadRef(refs[3]),reverseRoadRef(refs[2]),reverseRoadRef(refs[1]),reverseRoadRef(refs[0])]);
  return rewriteLocal(back,b,[leg],new Map());
}
function syncRoute11Layers(layers){
  const result=layers.slice();
  for(let i=0;i<result.length;i++){
    let out=result[i];if(out.direction!=='outbound')continue;
    const j=result.findIndex(l=>l.direction==='inbound'&&l.routeId===out.routeId&&(
      recordedSpan(out.chunk,wuqiaoOut)&&recordedSpan(l.chunk,wuqiaoBack)||recordedSpan(out.chunk,queshiOut)&&recordedSpan(l.chunk,queshiBack)||recordedSpan(out.chunk,bridge11Out)&&recordedSpan(l.chunk,bridge11Back)));
    if(j===-1)continue;let back=result[j];
    const free=stations=>stations.every(st=>!result.some((l,k)=>k!==i&&k!==j&&l.chunk.stations.some(t=>stationKey(t)===stationKey(st))));
    const a=recordedSpan(out.chunk,wuqiaoOut),b=recordedSpan(back.chunk,wuqiaoBack);
    if(a&&b&&free(b.stations.slice(1,3))&&near(a.stations[0].point,b.stations.at(-1).point)&&near(a.stations.at(-1).point,b.stations[0].point)){
      const fixed=route11City(out.chunk,back.chunk,a,b);if(fixed)back={...back,chunk:fixed};
    }
    const c=recordedSpan(out.chunk,queshiOut),d=recordedSpan(back.chunk,queshiBack);
    if(c&&d&&free(c.stations.slice(1,4))&&near(c.stations[0].point,d.stations.at(-1).point)&&near(c.stations.at(-1).point,d.stations[0].point)){
      const fixed=route11Beach(out.chunk,back.chunk,c,d);if(fixed){out={...out,chunk:fixed[0]};back={...back,chunk:fixed[1]}}
    }
    const e=recordedSpan(out.chunk,bridge11Out),f=recordedSpan(back.chunk,bridge11Back);
    if(e&&f&&near(e.stations[0].point,f.stations[1].point)&&near(e.stations[1].point,f.stations[0].point)){
      const fixed=route11Bridge(back.chunk,e,f);if(fixed)back={...back,chunk:fixed};
    }
    result[i]=out;result[j]=back;
  }
  return result;
}
function route11Markers(markers,layers){
  const moved=new Map(),platforms=new Map();
  const refKey=(routeId,direction,index)=>JSON.stringify([routeId,direction,index]);
  for(const l of layers.filter(l=>l.chunk.verifiedRoute11||l.chunk.verifiedYuejinLoop))for(const st of l.chunk.stations){
    moved.set(stationKey(st),st.point);
    if(st.separatePlatform)platforms.set(refKey(l.routeId,l.direction,st.index),st.point);
  }
  return markers.flatMap(st=>{
    if(!st.refs.some(r=>platforms.has(refKey(r.routeId,r.direction,r.index))))return [moved.has(st.id)?{...st,point:moved.get(st.id)}:st];
    const groups=new Map();
    for(const ref of st.refs){
      const p=platforms.get(refKey(ref.routeId,ref.direction,ref.index))||st.point;
      const k=pointKey(p);
      if(!groups.has(k))groups.set(k,{...st,id:st.id+':'+k,point:p,refs:[]});
      groups.get(k).refs.push(ref);
    }
    return [...groups.values()];
  });
}
function finishChunk(chunk,anchors,placed){
  return separateCorridors(separateStations(chunk,anchors,placed),placed);
}
function buildSingleRoute(direction,route=null,key=null){
  if(route?._diagramVariant&&(key==='outbound'||key==='inbound')){
    const overlay=buildOverlay(route);
    return {...overlay[key],chunks:overlay.layers.filter(l=>l.direction===key).map(l=>l.chunk)};
  }
  const model=buildRoute(direction);
  // Use the same verified terminal-circuit geometry in all display modes,
  // rather than showing an unrelated bend when switching to one direction.
  if(route&&(key==='outbound'||key==='inbound')){
    const out=key==='outbound'?model:buildRoute(route.outbound),back=key==='inbound'?model:buildRoute(route.inbound);
    if(out.chunks.some(c=>continuousWestLoopArrival(c,back.chunks.find(b=>stationKey(b.stations[0]||{})===stationKey(c.stations.at(-1)||{}))))||
       out.chunks.some(c=>xidiLoopLeg(c,'outbound'))&&back.chunks.some(c=>xidiLoopLeg(c,'inbound'))||
       out.chunks.some(c=>recordedSpan(c,wuqiaoOut))&&back.chunks.some(c=>recordedSpan(c,wuqiaoBack))||
       out.chunks.some(c=>recordedSpan(c,queshiOut))&&back.chunks.some(c=>recordedSpan(c,queshiBack))||
       out.chunks.some(c=>recordedSpan(c,bridge11Out))&&back.chunks.some(c=>recordedSpan(c,bridge11Back))||
       out.chunks.some(c=>recordedSpan(c,yuejinOut))&&back.chunks.some(c=>recordedSpan(c,yuejinBack))){
      return {...model,chunks:buildOverlay(route).layers.filter(l=>l.direction===key).map(l=>l.chunk)};
    }
  }
  return {...model,chunks:model.chunks.map(raw=>{
    const chunk=applyWestProfile(raw);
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
// Optional diagram itineraries. These are derived, never saved over the
// recorded historical route. Retain a source-row index for announcement
// and virtual-stop references after clipping the route.
const jinfengEast=s=>s&&txt(s.road)==='中山路'&&['金凤坛','金凤坛东','金凤坛(东侧)','金凤坛（东侧）'].includes(txt(s.station));
const queshiScenic=s=>s&&txt(s.station)==='礐石风景区';
function variantSpec(r){
  const out=r.outbound?.stops||[],back=r.inbound?.stops||[];
  const o=out.findIndex(jinfengEast),b=back.findIndex(jinfengEast),options=[];
  if(txt(r.number)==='11'){
    const a=out.findIndex(queshiScenic),z=back.findIndex(queshiScenic);
    if(a>=0&&z>=0)options.push({id:'queshi-short',label:'礐石风景区短线（轮渡回程）',arrival:'outbound',arrive:a,depart:z});
  }
  if(o>=0&&b>=0){
    const east=s=>!!(s&&(/^(公园头|花园里|春梅里)(\(|（|$)/.test(txt(s.station))||s.road==='中山中路')),
      west=s=>!!(s&&/^(小公园|总工会|外马路西|新华书店|中山西路|瑞平市场|福平路)(\(|（|$)/.test(txt(s.station)));
    const score=(a,i,z,j)=>{
      if(i<=0||j>=z.length-1)return -Infinity;
      const before=a[i-1],after=z[j+1];
      // Don't offer an east-side return for the known western branch.
      if(west(before)&&west(after))return -Infinity;
      return 8*Number(east(before))+8*Number(east(after))+4*Number(west(a[i+1]))+4*Number(west(z[j-1]))-8*Number(west(before))-8*Number(west(after));
    };
    const so=score(out,o,back,b),si=score(back,b,out,o);
    if(Math.max(so,si)>=0)options.push({id:'jinfeng-east',label:'金凤坛东区间折返（环岛掉头）',arrival:so>=si?'outbound':'inbound',arrive:so>=si?o:b,depart:so>=si?b:o});
  }
  return options;
}
function routeVariantOptions(r){return [{id:'original',label:'原线路走向'},...variantSpec(r).map(({id,label})=>({id,label}))]}
function applyRouteVariant(r,id){
  const spec=variantSpec(r).find(o=>o.id===id);if(!spec)return r;
  const arrival=spec.arrival,departure=arrival==='outbound'?'inbound':'outbound';
  const dest=spec.id==='queshi-short'?'礐石风景区':'金凤坛东';
  const rowMaps={},v={...r};
  for(const direction of ['outbound','inbound']){
    const all=r[direction].stops,from=direction===arrival?0:spec.depart,to=direction===arrival?spec.arrive+1:all.length;
    let stops=all.slice(from,to).map(s=>({...s,...(Array.isArray(s.via)?{via:s.via.map(x=>({...x}))}:{})}));
    if(direction===arrival&&stops.length){const last=stops.at(-1);delete last.isStart;last.isEnd=true}
    if(direction===departure&&stops.length){
      stops[0]={...stops[0],movement:''};delete stops[0].via;delete stops[0].gapBefore;delete stops[0].isEnd;stops[0].isStart=true;
      if(spec.id==='queshi-short'&&stops[1]&&/轮渡/.test(txt(stops[1].station))){
        // The user confirmed the short-line return uses two left turns.
        // Keep the archived project road and stop names (not a modern rename).
        const next=C.withStopSteps(stops[1],[{road:'礐石渡口路',movement:'左转'},{road:'南滨路',movement:'左转'}]);
        delete next.gapBefore;stops[1]=next;
      }
    }
    v[direction]={...r[direction],stops};rowMaps[direction]=Array.from({length:stops.length},(_,i)=>i+from+1);
  }
  if(arrival==='outbound')v.end=dest;else v.start=dest;
  v._diagramVariant={id:spec.id,label:spec.label,arrival,arrivalIndex:v[arrival].stops.length,departure,rowMaps,roundabout:spec.id==='jinfeng-east'};
  return v;
}
function variantSourceIndex(r,key,index){return r?._diagramVariant?.rowMaps?.[key]?.[index-1]??index}
function appendJinfengTurnback(route,layers){
  const v=route._diagramVariant;
  if(!v?.roundabout)return layers;
  const li=layers.findIndex(l=>l.direction===v.arrival&&l.chunk.stations.some(s=>s.index===v.arrivalIndex&&jinfengEast({station:s.name,road:s.road})));
  if(li<0)return layers;
  const l=layers[li],chunk=l.chunk,s=chunk.stations.find(st=>st.index===v.arrivalIndex),p=s.point;
  const last=chunk.segments.filter(seg=>seg.stationIndex===s.index).at(-1),a=last?.points.at(-2),b=last?.points.at(-1);
  const dx=a&&b?b.x-a.x:1,dy=a&&b?b.y-a.y:0,len=Math.hypot(dx,dy)||1,u={x:dx/len,y:dy/len},w={x:-u.y,y:u.x};
  // A complete counter-clockwise turn around the island, approached from
  // the existing station's travel direction. This is a schematic loop, not
  // a new stop or a survey of the island diameter.
  const at=(x,y)=>({x:p.x+u.x*x+w.x*y,y:p.y+u.y*x+w.y*y}),radius=48,center=105,angle=Math.PI/8;
  const points=[{...p},at(28,15)];
  for(let i=0;i<=24;i++){const t=Math.PI-angle-(2*Math.PI-2*angle)*i/24;points.push(at(center+radius*Math.cos(t),radius*Math.sin(t)))}
  points.push(at(28,-15),{...p});
  const ring={from:'中山路',road:'金凤坛环岛',movement:'环岛掉头',delta:2,points,edgeRoads:points.slice(1).map(()=> '金凤坛环岛'),label:at(center,0),heading:mod(Math.round(Math.atan2(-u.y,-u.x)/(Math.PI/2)),4),stationIndex:s.index+1,stepIndex:1,intermediate:false,roundaboutTurnback:true,corridorIds:points.slice(1).map((_,i)=>'jinfeng-turnback:'+i)};
  return layers.map((item,i)=>i===li?{...item,chunk:{...chunk,segments:[...chunk.segments,ring],roundaboutTurnback:true}}:item);
}

function buildOverlay(route){
  const outbound=buildRoute(route.outbound),inbound=buildRoute(route.inbound),layers=[],placed=[],anchors=new Map(),headings=new Map();
  let bottom=-300,exactReverse=false,anchored=0,unanchored=0;
  function remember(chunk,direction,aligned){
    layers.push({direction,chunk,aligned});placed.push({chunk,path:indexedPath(chunk),routeId:route.id||'overlay-draft',direction});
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
    const sibling=layers.find(l=>l.direction!==direction&&l.chunk.stations.some(s=>matches.some(m=>stationKey(m)===stationKey(s))));
    const terminalSpans=terminalApproaches(moved,sibling?.chunk,anchors,pins,[]);
    moved=alignChunk(moved,pins,placed,false,terminalSpans,{routeId:route.id||'overlay-draft',direction});
    remember(finishChunk(moved,anchors,placed),direction,!!matches.length);
    return !!matches.length;
  }
  outbound.chunks.forEach(c=>place(applyWestProfile(prepareTerminalLoop(c,inbound.chunks.find(b=>stationKey(b.stations[0]||{})===stationKey(c.stations.at(-1)||{})))),'outbound'));
  for(const raw of inbound.chunks){
    const c=applyWestProfile(raw);
    const reverse=outbound.chunks.length===1&&inbound.chunks.length===1?reverseGeometry(layers[0].chunk,c):null;
    if(reverse){remember(reverse,'inbound',true);exactReverse=true;anchored++;continue}
    if(place(c,'inbound'))anchored++;else unanchored++;
  }
  return {outbound,inbound,layers:appendJinfengTurnback(route,syncYuejinLayers(syncRoute11Layers(syncXidiProfileLayers(layers)))),exactReverse:exactReverse&&!route._diagramVariant?.roundabout,anchored,unanchored};
}
// Apply confirmed arm identities to actual recorded road edges. Matching
// requires the adjoining station if one is specified; ambiguous candidates
// are not guessed. A through service can add a junction guide between its
// two explicitly identified stops without inventing a stop.
function annotateJunctions(layers,route,topology){
  const automatic=topology?.automatic||[],bySource=new Map(),localEvents=C.junctionOccurrences([route]),byStep=new Map(),throughPairs=new Map(),pickLocations=new Map(C.junctionPickLocations(route).map(l=>[l.key,l]));
  const pairKey=(road,a,b)=>JSON.stringify([road,...[C.stationIdentity(a,road),C.stationIdentity(b,road)].sort()]);
  const confirmedThrough=new Map();
  for(const v of topology?.through||[])if(v.period===C.periodKey(route)){
    const key=pairKey(v.road,v.from,v.to);if(!confirmedThrough.has(key))confirmedThrough.set(key,[]);
    confirmedThrough.get(key).push(v);
  }

  for(const j of automatic)if(j.period===C.periodKey(route)&&j.align&&!j.manualId)for(let i=0;i<j.arms.length;i++)for(let k=0;k<i;k++){
    const a=j.arms[i],b=j.arms[k];if(a.road!==b.road||a.angle===null||b.angle===null||mod(a.angle-b.angle,360)!==180)continue;
    for(const x of a.stations)for(const y of b.stations){
      const key=pairKey(a.road,x,y);if(!throughPairs.has(key))throughPairs.set(key,new Map());throughPairs.get(key).set(j.id,j);
    }
  }
  for(const j of automatic)for(const ref of j.refs)if(ref.routeId===(route.id||'')&&ref.period===C.periodKey(route))bySource.set(ref.sourceKey,{j,ref});
  const junctions=(topology?.junctions||[]).filter(j=>j.period===C.periodKey(route));
  for(const local of localEvents){
    const hit=bySource.get(local.sourceKey),match=hit?.ref?.manualMatch||C.matchJunctionEvent(junctions,local).match;
    if(hit||match)byStep.set(local.direction+':'+local.stationIndex+':'+local.stepIndex,{j:hit?.j,ref:local,match});
  }
  if(!junctions.length&&!byStep.size&&!throughPairs.size)return layers;
  return layers.map(l=>{
    let changed=false;
    const segments=l.chunk.segments.map(s=>{
      const prior=l.chunk.stations.filter(t=>t.index<s.stationIndex).at(-1),next=l.chunk.stations.find(t=>t.index===s.stationIndex);
      const armMatch=(a,road,station)=>a.road===road&&(!a.station||station&&C.stationIdentity(a.station,road)===C.stationIdentity(station.name,station.road)&&station.road===road);
      let points=s.points,edgeRoads=s.edgeRoads,corridorIds=s.corridorIds,marks=[];
      const loc=pickLocations.get(l.direction+':'+s.stationIndex+':'+s.stepIndex),passages=[];
      if(loc)for(const j of junctions)for(const placement of j.locations||[]){
        if(!placement.passageRoad||!edgeRoads.includes(placement.passageRoad))continue;
        const hit=C.locationMatch(placement,loc);if(!hit)continue;
        const road=placement.passageRoad,pairs=[];
        for(const a of j.arms)for(const b of j.arms)if(a.road===road&&b.road===road&&mod(a.angle-b.angle,360)===180){
          const am=a.station&&prior?.road===road&&C.stationIdentity(a.station,road)===C.stationIdentity(prior.name,road),bm=b.station&&next?.road===road&&C.stationIdentity(b.station,road)===C.stationIdentity(next.name,road);
          pairs.push({a,b,score:Number(!!am)+Number(!!bm)});
        }
        pairs.sort((a,b)=>b.score-a.score);
        if(pairs.length===2&&pairs[0].score===pairs[1].score&&hit.reverse)pairs.reverse();
        if(!pairs.length||pairs.length>2&&pairs[0].score===pairs[1].score)continue;
        passages.push({id:j.id,road,fraction:hit.fraction,fromSlot:pairs[0].a.slot,toSlot:pairs[0].b.slot});
      }
      if(s.from===s.road){
        const through=[];
        for(const j of junctions){
          if(passages.some(p=>p.id===j.id))continue;
          const candidates=[];
          for(let k=1;k<points.length-1;k++){
            const a=j.arms.filter(a=>armMatch(a,edgeRoads[k-1],prior)),b=j.arms.filter(a=>armMatch(a,edgeRoads[k],next));
            for(const x of a)for(const y of b)if(x.slot!==y.slot)candidates.push({vertex:k,fromSlot:x.slot,toSlot:y.slot});
          }
          if(!candidates.length&&points.length===2&&prior&&next&&s.delta===0){
            const a=j.arms.filter(a=>a.station&&armMatch(a,edgeRoads[0],prior)),b=j.arms.filter(a=>a.station&&armMatch(a,edgeRoads[0],next));
            if(a.length===1&&b.length===1&&a[0].slot!==b[0].slot)candidates.push({vertex:1,fromSlot:a[0].slot,toSlot:b[0].slot,insert:true});
          }
          if(candidates.length===1){
            const placement=loc&&j.locations?.filter(p=>!p.passageRoad).map(p=>C.locationMatch(p,loc)).find(Boolean);
            through.push({...candidates[0],id:j.id,...(placement?{fraction:placement.fraction,explicit:true}:{})});
          }
        }
        if(points.length===2&&s.delta===0&&prior?.road===s.road&&next?.road===s.road){
          for(const v of confirmedThrough.get(pairKey(s.road,prior.name,next.name))||[]){
            if(through.some(x=>x.id===v.id)||passages.some(p=>p.id===v.id))continue;
            const forward=C.stationIdentity(prior.name,s.road)===C.stationIdentity(v.from,s.road);
            through.push({id:v.id,vertex:1,fromSlot:forward?v.fromSlot:v.toSlot,toSlot:forward?v.toSlot:v.fromSlot,insert:true});
          }
        }
        const explicit=through.filter(m=>m.explicit);
        const chosen=through.length===1?through:explicit.length===1?explicit:explicit.length>1&&explicit.every(m=>m.insert)&&explicit.every((m,i)=>explicit.every((n,k)=>i===k||Math.abs(m.fraction-n.fraction)>.03))?explicit:[];
        if(chosen.length&&chosen.every(m=>m.insert)){
          const p=points[0],q=points[1],ordered=chosen.slice().sort((a,b)=>(a.fraction??.5)-(b.fraction??.5));
          points=[p,...ordered.map(m=>{const f=m.fraction??.5;return {x:p.x+(q.x-p.x)*f,y:p.y+(q.y-p.y)*f}}),q];
          edgeRoads=points.slice(1).map(()=>edgeRoads[0]);if(corridorIds)corridorIds=points.slice(1).map(()=>corridorIds[0]);
          ordered.forEach(({insert,explicit,fraction,...mark},i)=>marks.push({...mark,vertex:i+1}));changed=true;
        }else if(chosen.length===1){
          const {insert,explicit,fraction,...mark}=chosen[0];marks.push(mark);changed=true;
        }
      }
      const hit=byStep.get(l.direction+':'+s.stationIndex+':'+s.stepIndex),autoMarks=[];
      if(hit&&s.from===hit.ref.from&&s.road===hit.ref.to&&hit.ref.delta!==null&&s.delta===hit.ref.delta){
        const {j,ref,match}=hit,vertices=[];
        for(let k=1;k<points.length-1;k++)if(edgeRoads[k-1]===ref.from&&edgeRoads[k]===ref.to)vertices.push(k);
        if(vertices.length===1){
          const vertex=vertices[0];
          if(match&&!marks.some(m=>m.vertex===vertex))marks.push({id:match.id,vertex,fromSlot:match.fromSlot,toSlot:match.toSlot,...(match.turnConflict?{turnConflict:true}:{})});
          if(j)autoMarks.push({id:j.id,vertex,align:j.align,manualId:match?.id||j.manualId,sourceKey:ref.sourceKey});
        }
      }
      if(!autoMarks.length&&!marks.length&&points.length===2&&s.from===s.road&&s.delta===0&&prior?.road===s.road&&next?.road===s.road){
        const candidates=throughPairs.get(pairKey(s.road,prior.name,next.name));
        if(candidates?.size===1){
          const j=[...candidates.values()][0],p=points[0],q=points[1];
          points=[p,{x:(p.x+q.x)/2,y:(p.y+q.y)/2},q];edgeRoads=[s.road,s.road];if(corridorIds)corridorIds=[corridorIds[0],corridorIds[0]];
          autoMarks.push({id:j.id,vertex:1,align:true,through:true});
        }
      }
      // Explicit point on an existing road edge may be a junction a
      // through-service passes without stopping or changing road names.
      // Insert the point into that edge; never connect different road pieces
      // or overwrite the originally recorded turn.
      if(passages.length){
        const additions=new Map();
        for(const m of passages){
          if(marks.some(x=>x.id===m.id))continue;
          const eligible=edgeRoads.map((r,i)=>({i,length:r===m.road?Math.hypot(points[i+1].x-points[i].x,points[i+1].y-points[i].y):0})).filter(x=>x.length>1e-7);
          let distance=eligible.reduce((n,x)=>n+x.length,0)*m.fraction;
          for(const x of eligible){if(distance>x.length+1e-7){distance-=x.length;continue}
            const f=Math.max(0,Math.min(1,distance/x.length));if(!additions.has(x.i))additions.set(x.i,[]);
            additions.get(x.i).push({...m,f});break;
          }
        }
        if(additions.size){
          const newPoints=[points[0]],newRoads=[],newCorridors=[],indexMap=new Map([[0,0]]),newMarks=[];
          for(let i=0;i<edgeRoads.length;i++){
            const a=points[i],b=points[i+1],items=(additions.get(i)||[]).sort((x,y)=>x.f-y.f);
            for(const m of items){
              const p={x:a.x+(b.x-a.x)*m.f,y:a.y+(b.y-a.y)*m.f};
              if(!near(newPoints.at(-1),p)){newPoints.push(p);newRoads.push(edgeRoads[i]);if(corridorIds)newCorridors.push(corridorIds[i])}
              newMarks.push({id:m.id,vertex:newPoints.length-1,fromSlot:m.fromSlot,toSlot:m.toSlot});
            }
            if(!near(newPoints.at(-1),b)){newPoints.push(b);newRoads.push(edgeRoads[i]);if(corridorIds)newCorridors.push(corridorIds[i])}indexMap.set(i+1,newPoints.length-1);
          }
          marks=marks.map(m=>({...m,vertex:indexMap.get(m.vertex)})).concat(newMarks);
          for(const m of autoMarks)m.vertex=indexMap.get(m.vertex);
          points=newPoints;edgeRoads=newRoads;if(corridorIds)corridorIds=newCorridors;changed=true;
        }
      }
      if(autoMarks.length||marks.length){changed=true;return {...s,points,edgeRoads,corridorIds,...(marks.length?{confirmedJunctions:marks}:{}),...(autoMarks.length?{autoJunctions:autoMarks}:{})}}
      return s;
    });
    return changed?{...l,chunk:{...l.chunk,segments}}:l;
  });
}
// Confirmed Y/skew/bend arm angles are drawn near the junction itself. The
// approach outside that short shaped section and all station positions remain
// unchanged. A regular intersection already matching the source is untouched.
function shapeConfirmedJunctions(layers,topology){
  const defs=new Map((topology?.junctions||[]).map(j=>[j.id,j])),groups=new Map();
  const key=(id,p)=>id+':'+Math.round(p.x*1e5)+','+Math.round(p.y*1e5);
  const deg=(p,q)=>mod(Math.atan2(q.x-p.x,p.y-q.y)*180/Math.PI,360),diff=(a,b)=>Math.abs(mod(a-b+180,360)-180);
  for(const l of layers)for(const s of l.chunk.segments)for(const m of s.confirmedJunctions||[]){
    const j=defs.get(m.id),p=s.points[m.vertex];if(!j||!p)continue;
    const a=j.arms.find(a=>a.slot===m.fromSlot),b=j.arms.find(a=>a.slot===m.toSlot);if(!a||!b)continue;
    const k=key(m.id,p);if(!groups.has(k))groups.set(k,[]);
    if(s.points[m.vertex-1])groups.get(k).push([a.angle,deg(p,s.points[m.vertex-1])]);if(s.points[m.vertex+1])groups.get(k).push([b.angle,deg(p,s.points[m.vertex+1])]);
  }
  const rotations=new Map();
  for(const [k,obs] of groups){
    const options=obs.map(([a,b])=>mod(b-a,360));
    options.sort((x,y)=>obs.reduce((n,[a,b])=>n+diff(a+x,b),0)-obs.reduce((n,[a,b])=>n+diff(a+y,b),0));
    rotations.set(k,options[0]);
  }
  let shapeConflicts=0;const result=layers.map(l=>({...l,chunk:{...l.chunk,segments:l.chunk.segments.map(s=>{
    if(!s.confirmedJunctions?.length)return s;
    const dirs=new Map();
    for(const m of s.confirmedJunctions){
      const j=defs.get(m.id),p=s.points[m.vertex],r=rotations.get(key(m.id,p));if(!j||r==null)continue;
      dirs.set(m.vertex,{before:mod(j.arms.find(a=>a.slot===m.fromSlot).angle+r,360),after:mod(j.arms.find(a=>a.slot===m.toSlot).angle+r,360)});
    }
    const points=[s.points[0]],edgeRoads=[],corridorIds=[],indexMap=new Map([[0,0]]);
    function add(p,i){if(near(points.at(-1),p))return;points.push(p);edgeRoads.push(s.edgeRoads[i]);if(s.corridorIds)corridorIds.push(s.corridorIds[i])}
    function inner(p,q,angle,i){
      if(angle==null)return;const actual=deg(p,q),difference=diff(actual,angle),length=Math.hypot(p.x-q.x,p.y-q.y);
      if(difference<.5)return;
      if(difference>95||length<18){shapeConflicts++;return}
      const n=Math.min(48,length*.34),rad=angle*Math.PI/180;
      add({x:p.x+n*Math.sin(rad),y:p.y-n*Math.cos(rad)},i);
    }
    for(let i=0;i<s.points.length-1;i++){
      const a=s.points[i],b=s.points[i+1];inner(a,b,dirs.get(i)?.after,i);inner(b,a,dirs.get(i+1)?.before,i);add(b,i);indexMap.set(i+1,points.length-1);
    }
    if(points.length===s.points.length)return s;
    return {...segmentShape(s,points,s.sharedPath,edgeRoads),...(s.corridorIds?{corridorIds}:{}),confirmedJunctions:s.confirmedJunctions.map(m=>({...m,vertex:indexMap.get(m.vertex)})),...(s.autoJunctions?{autoJunctions:s.autoJunctions.map(m=>({...m,vertex:indexMap.get(m.vertex)}))}:{})};
  })}}));
  return {layers:result,shapeConflicts,matched:[...new Set([...groups.keys()].map(k=>k.slice(0,k.lastIndexOf(':'))))].length};
}
function buildOverlayWithTopology(route,topology){
  topology=topology?.automatic?topology:C.deriveTopology([route],topology||C.defaultTopology([route]));
  const model=buildOverlay(route),layers=annotateJunctions(model.layers,route,topology);
  if(!layers.some(l=>l.chunk.segments.some(s=>s.confirmedJunctions?.length)))return {...model,layers};
  const shaped=shapeConfirmedJunctions(layers,topology);return {...model,layers:shaped.layers,shapeConflicts:shaped.shapeConflicts};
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
function placeNetworkChunk(item,anchors,headings,placed,layers){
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
  const sibling=layers.find(l=>l.routeId===item.routeId&&l.direction!==item.direction&&l.chunk.stations.some(s=>matches.some(m=>stationKey(m)===stationKey(s))));
  const terminalSpans=terminalApproaches(moved,sibling?.chunk,anchors,pins,[]);
  return finishChunk(alignChunk(moved,pins,placed,false,terminalSpans,item),anchors,placed);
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
    const u={x:ux,y:uy},d=-uy*a.x+ux*a.y,key=JSON.stringify([s.corridorIds?.[i-1]??("unverified:"+serial),s.edgeRoads[i-1],round(ux),round(uy),round(d)]);
    if(!groups.has(key))groups.set(key,{u,d,road:s.edgeRoads[i-1],events:new Map()});
    const g=groups.get(key),ta=project(a,g.u),tb=project(b,g.u),forward=ta<tb,lo=round(Math.min(ta,tb)),hi=round(Math.max(ta,tb));
    if(hi-lo<1e-7)continue;
    const ref={routeId:l.routeId,direction:l.direction,travel:forward?1:-1,road:s.edgeRoads[i-1],from:s.from,stepRoad:s.road,stationIndex:s.stationIndex,stepIndex:s.stepIndex},id=serial++;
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
      edges.push({a:{...e.p},b:{...next.p},road:g.road,lanes:[...lanes.values()].map(l=>({...l,directions:[1,-1].filter(d=>l.directions.has(d))}))});
    }
  }
  return edges;
}
// A label belongs to one connected section of a physically annotated road.
// Spanning geometry may contain a previous-road approach, a turn, reversed
// edges, and added detour vertices: never infer its road from a whole step.
function aotouCrossings(edges,routeIds){
  const allowed=new Set(routeIds),local=e=>e.lanes.length===1&&allowed.has(e.lanes[0].routeId),
    lower=edges.filter(e=>local(e)&&['泰山南路','G15'].includes(e.road)),
    upper=edges.filter(e=>local(e)&&['澳头路','X053','北山湾路'].includes(e.road)),result=[];
  for(const a of lower)for(const b of upper){
    const routeId=a.lanes[0].routeId;if(routeId!==b.lanes[0].routeId)continue;
    const dx=a.b.x-a.a.x,dy=a.b.y-a.a.y,ex=b.b.x-b.a.x,ey=b.b.y-b.a.y,
      den=dx*ey-dy*ex,len=Math.hypot(dx,dy),other=Math.hypot(ex,ey);
    if(Math.abs(den)<len*other*.3)continue;
    const x=b.a.x-a.a.x,y=b.a.y-a.a.y,t=(x*ey-y*ex)/den,u=(x*dy-y*dx)/den;
    // Do not cover a station, a road transition or an actual turn at an end.
    if(Math.min(t,1-t)*len<20||Math.min(u,1-u)*other<20)continue;
    const point={x:a.a.x+dx*t,y:a.a.y+dy*t};
    if(result.some(r=>near(r.point,point)&&r.routeId===routeId))continue;
    result.push({point,unit:{x:ex/other,y:ey/other},under:a.road,over:b.road,routeId});
  }
  return result;
}
// A click identifies the displayed geometric intersection, not the projection
// of the raw finger coordinate onto one arbitrarily topmost route.
function snapNetworkCrossing(edges,point,radius,accept=()=>true){
  const distance=(e,p)=>{
    const dx=e.b.x-e.a.x,dy=e.b.y-e.a.y,s=dx*dx+dy*dy;
    const t=s?Math.max(0,Math.min(1,((p.x-e.a.x)*dx+(p.y-e.a.y)*dy)/s)):0;
    return Math.hypot(p.x-e.a.x-t*dx,p.y-e.a.y-t*dy);
  };
  const local=edges.filter(e=>e.road&&distance(e,point)<=radius+1e-6);
  let best=null;
  for(let i=0;i<local.length;i++)for(let k=0;k<i;k++){
    const a=local[i],b=local[k];if(a.road===b.road||!accept(a,b))continue;
    const dx=a.b.x-a.a.x,dy=a.b.y-a.a.y,ex=b.b.x-b.a.x,ey=b.b.y-b.a.y,den=dx*ey-dy*ex;
    if(Math.abs(den)<=Math.hypot(dx,dy)*Math.hypot(ex,ey)*1e-7)continue;
    const x=b.a.x-a.a.x,y=b.a.y-a.a.y,t=(x*ey-y*ex)/den,u=(x*dy-y*dx)/den;
    if(t< -1e-8||t>1+1e-8||u< -1e-8||u>1+1e-8)continue;
    const q={x:a.a.x+dx*Math.max(0,Math.min(1,t)),y:a.a.y+dy*Math.max(0,Math.min(1,t))},d=Math.hypot(q.x-point.x,q.y-point.y);
    if(d>radius+1e-6||best&&d>=best.distance-1e-8)continue;
    best={point:q,distance:d,pair:[a,b]};
  }
  if(!best)return null;
  // Never treat a parallel road or a nearby, offset junction as part of this
  // point. Only edges which really contain the same coordinates match.
  return {...best,edges:local.filter(e=>distance(e,best.point)<1e-4)};
}
function roadLabels(edges,stations=[]){
  const groups=new Map(),owners=new Map(),parents=edges.map((_,i)=>i);
  const pointId=p=>Math.round(p.x*1e5)+','+Math.round(p.y*1e5);
  const key=(road,p)=>JSON.stringify([road,pointId(p)]);
  function root(i){while(parents[i]!==i){parents[i]=parents[parents[i]];i=parents[i]}return i}
  edges.forEach((e,i)=>{
    if(!e.road||near(e.a,e.b))return;
    for(const p of [e.a,e.b]){
      const k=key(e.road,p);if(owners.has(k))parents[root(i)]=root(owners.get(k));else owners.set(k,i);
    }
  });
  edges.forEach((e,i)=>{if(!e.road||near(e.a,e.b))return;const r=root(i);if(!groups.has(r))groups.set(r,[]);groups.get(r).push(e)});
  const labels=[],len=e=>Math.hypot(e.b.x-e.a.x,e.b.y-e.a.y),mid=e=>({x:(e.a.x+e.b.x)/2,y:(e.a.y+e.b.y)/2}),distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y);
  const anchor=(e,t=.5)=>({a:e.a,b:e.b,point:{x:e.a.x+(e.b.x-e.a.x)*t,y:e.a.y+(e.b.y-e.a.y)*t}});
  for(const group of groups.values()){
    const sorted=[...group].sort((a,b)=>len(b)-len(a)),used=[];
    for(const edge of sorted){
      const point=mid(edge);
      if(used.some(p=>distance(p,point)<440))continue;
      const alternatives=sorted.filter(e=>distance(mid(e),point)<=235).slice(0,10);
      const candidates=alternatives.flatMap(e=>[anchor(e),anchor(e,.31),anchor(e,.69)]);
      labels.push({road:edge.road,...anchor(edge),heading:mod(Math.round(Math.atan2(edge.b.y-edge.a.y,edge.b.x-edge.a.x)/(Math.PI/2)),4),candidates,required:!used.length});
      used.push(point);
    }
  }
  // A station isolated by missing data still has a recorded road name, but
  // it is attached to the station rather than invented line geometry.
  const isolated=new Set();
  for(const s of stations){
    const k=key(s.road,s.point);if(!s.road||owners.has(k)||isolated.has(k))continue;
    // A skipping route can put the station inside a longer shared edge.
    if(edges.some(e=>e.road===s.road&&pointSegmentDistance(s.point,e.a,e.b)<1e-6))continue;
    isolated.add(k);labels.push({road:s.road,point:s.point,heading:0,candidates:[{point:s.point}],required:true,isolated:true});
  }
  return labels;
}
// For a multiply-connected network, solve all shared stops together before
// drawing any routes. The old incremental layout made the first route's
// illustrative distances immutable, forcing later routes to twist around
// incompatible anchor positions. Grid constraints keep straight road runs
// straight and prefer the directions from the recorded turns.
// A route may use different terminal platforms in the two directions.
// With an identical recorded reverse road sequence from the last common
// stop, reuse the approach. The distinct terminal marker stays on its own
// position on the terminal road; it never becomes the other stop's identity.
function terminalApproaches(raw,sibling,anchors,pins,planned){
  const result=new Map();if(!sibling||raw.stations.length<2||sibling.stations.length<2)return result;
  const path=indexedPath(raw),other=indexedPath(sibling);
  for(const side of ['first','last']){
    const first=side==='first',st=first?raw.stations[0]:raw.stations.at(-1),adj=first?raw.stations[1]:raw.stations.at(-2),key=stationKey(st),anchor=stationKey(adj);
    if(anchors.has(key)||!anchors.has(anchor))continue;
    const terminal=first?sibling.stations.at(-1):sibling.stations[0],adjacent=sibling.stations.find(s=>stationKey(s)===anchor);
    if(!adjacent||stationKey(terminal)===key||terminal.road!==st.road)continue;
    const i=path.stations.get(first?st.index:adj.index),j=path.stations.get(first?adj.index:st.index);
    const u=other.stations.get(terminal.index),v=other.stations.get(adjacent.index);
    if(i===j||u===v||spanSignature(path,i,j)!==spanSignature(other,first?u:v,first?v:u))continue;
    // Orient the known path away from the old platform, independently of
    // the direction in which the sibling travels.
    let points=u<v?other.points.slice(u,v+1):other.points.slice(v,u+1).reverse();
    let roads=u<v?other.edgeRoads.slice(u,v):other.edgeRoads.slice(v,u).reverse();
    if(!roads.length||roads[0]!==st.road||new Set(roads).size<2)continue;
    const metric=pathMetrics(points),run=roadRuns(roads)[0],limit=metric.lengths[run.end],obstacles=[...anchors].filter(([k])=>k!==key).map(([,p])=>p);
    obstacles.push(...planned.filter(s=>s.key!==key).map(s=>s.point));
    const free=p=>obstacles.every(q=>Math.hypot(p.x-q.x,p.y-q.y)>=STATION_CLEARANCE-1e-6);
    let chosen=null;
    // Prefer the same terminal road's existing line, with a separated stop.
    for(const d of [54,72,90,108,126,144,180,216])if(d<limit-18&&free(metric.at(d))){
      const p=metric.at(d),next=metric.lengths.findIndex((v,i)=>i>0&&v>d+1e-6);
      if(next<1)continue;
      points=[p,...points.slice(next)];roads=roads.slice(next-1);chosen=p;break;
    }
    if(!chosen){
      // Platforms may be beyond one another along the same road. Extend
      // only that road, preserving every verified approach and corner.
      const a=points[0],b=points[1],length=Math.hypot(b.x-a.x,b.y-a.y)||1,dx=(a.x-b.x)/length,dy=(a.y-b.y)/length;
      for(const d of [54,72,90,108,126,144,180,216,270]){
        const p={x:a.x+dx*d,y:a.y+dy*d};if(!free(p))continue;
        points=[p,...points];roads=[st.road,...roads];chosen=p;break;
      }
    }
    if(!chosen)continue;
    // Pin the new platform independently. Match only this sibling's proven
    // span, not arbitrary sections carrying a similar road name.
    const reuse=first?{points,edgeRoads:roads}:{points:points.slice().reverse(),edgeRoads:roads.slice().reverse()};
    if(!roadMatchedReuse(path,i,j,reuse))continue;
    pins.set(key,chosen);const slot=planned.find(s=>s.key===key);if(slot)slot.point=chosen;
    result.set(JSON.stringify(first?[key,anchor]:[anchor,key]),reuse);
  }
  return result;
}
function gridNetwork(group,initialLayers,initialAnchors,roadHints=[]){
  const ids=[...initialAnchors.keys()],index=new Map(ids.map((k,i)=>[k,i])),n=ids.length;
  const rawByOrder=new Map(group.map(l=>[l.order,l.chunk])),oriented=[],relations=[],usage=new Map(),axes=new Map();
  for(const l of initialLayers){
    const raw=rawByOrder.get(l.order),actual=new Map(l.chunk.stations.map(s=>[s.index,s.point]));
    let best={score:-Infinity,chunk:raw};
    for(let turns=0;turns<4;turns++){
      const candidate=rotateRouteChunk(raw,turns),st=candidate.stations;let score=0;
      for(let i=1;i<st.length;i++){
        const a=st[i-1],b=st[i],p=actual.get(a.index),q=actual.get(b.index),dx=b.point.x-a.point.x,dy=b.point.y-a.point.y,ex=q.x-p.x,ey=q.y-p.y;
        const len=Math.hypot(dx,dy)*Math.hypot(ex,ey);
        if(len)score+=(dx*ex+dy*ey)/len*(a.road===b.road?3:1);
      }
      if(score>best.score)best={score,chunk:candidate};
    }
    const chunk=best.chunk,path=indexedPath(chunk);
    oriented.push({...l,chunk});
    for(const st of chunk.stations){
      const k=stationKey(st),at=path.stations.get(st.index);usage.set(k,(usage.get(k)||0)+1);
      if(!axes.has(k))axes.set(k,new Set());
      for(const i of [at-1,at]){
        if(path.edgeRoads[i]!==st.road)continue;
        const a=path.points[i],b=path.points[i+1];
        if(a&&b&&!near(a,b))axes.get(k).add(Math.abs(a.x-b.x)<1e-6?'x':'y');
      }
    }
    for(let i=1;i<chunk.stations.length;i++){
      const a=chunk.stations[i-1],b=chunk.stations[i],u=index.get(stationKey(a)),v=index.get(stationKey(b));
      if(u===v)continue;
      const lo=path.stations.get(a.index),hi=path.stations.get(b.index),points=path.points.slice(lo,hi+1),xs=new Set(),ys=new Set();
      for(let k=1;k<points.length;k++){
        const dx=points[k].x-points[k-1].x,dy=points[k].y-points[k-1].y;
        if(Math.abs(dx)>1e-6)xs.add(Math.sign(dx));if(Math.abs(dy)>1e-6)ys.add(Math.sign(dy));
      }
      const straight=xs.size+ys.size===1;
      relations.push({u,v,dx:b.point.x-a.point.x,dy:b.point.y-a.point.y,xs,ys,straight,weight:straight?8:points.length<=4?3:1,priority:straight?(a.road===b.road?4:3):points.length<=4?2:1});
    }
  }
  // Weld perpendicular coordinates for a confirmed straight connection,
  // except when it would collapse two differently named/located stops.
  const parents={x:ids.map((_,i)=>i),y:ids.map((_,i)=>i)};
  function root(axis,i){const p=parents[axis];while(p[i]!==i){p[i]=p[p[i]];i=p[i]}return i}
  function weld(axis,u,v){
    const a=root(axis,u),b=root(axis,v),other=axis==='x'?'y':'x';if(a===b)return;
    const used=new Set();
    for(let i=0;i<n;i++)if(root(axis,i)===a)used.add(root(other,i));
    for(let i=0;i<n;i++)if(root(axis,i)===b&&used.has(root(other,i)))return;
    parents[axis][b]=a;
  }
  const order=[...relations].sort((a,b)=>b.priority-a.priority);
  for(const r of order)if(r.straight){if(!r.xs.size)weld('x',r.u,r.v);if(!r.ys.size)weld('y',r.u,r.v)}
  // A missing movement is not a drawable connection. Repeated adjacent
  // same-road stops can nevertheless align existing local street axes,
  // provided both approaches independently agree and no explicit bend exists.
  const alignedHints=[];
  for(const hint of roadHints){
    const u=index.get(hint.a),v=index.get(hint.b),a=axes.get(hint.a),b=axes.get(hint.b);
    if(u==null||v==null||a?.size!==1||b?.size!==1)continue;
    const axis=[...a][0];if(!b.has(axis))continue;
    weld(axis,u,v);
    if(root(axis,u)===root(axis,v))alignedHints.push({...hint,axis});
  }
  function solve(axis){
    const dim=axis==='x'?'dx':'dy',signs=axis==='x'?'xs':'ys',nodes=new Map(),constraints=[];
    for(let i=0;i<n;i++){
      const k=root(axis,i),seed=initialAnchors.get(ids[i])[axis];
      if(!nodes.has(k))nodes.set(k,{seed:0,count:0,edges:[],out:new Map(),degree:0,value:0});
      const node=nodes.get(k);node.seed+=seed;node.count++;
    }
    for(const node of nodes.values()){node.seed/=node.count;node.value=node.seed}
    for(const r of relations){
      const a=root(axis,r.u),b=root(axis,r.v);if(a===b)continue;
      nodes.get(a).edges.push({to:b,delta:-r[dim],w:r.weight});
      nodes.get(b).edges.push({to:a,delta:r[dim],w:r.weight});
    }
    // Least-squares preferred distances, with a weak tie to the existing
    // orientation. Positions are determined by all recorded routes.
    for(let k=0;k<350;k++)for(const node of nodes.values()){
      let sum=node.seed*.08,weight=.08;
      for(const e of node.edges){sum+=(nodes.get(e.to).value+e.delta)*e.w;weight+=e.w}
      node.value=sum/weight;
    }
    // Direction constraints are admitted in order of evidence. A directed
    // cycle is inconsistent; don't silently reverse an entire street for it.
    function reaches(from,to){
      const stack=[from],seen=new Set();
      while(stack.length){const k=stack.pop();if(k===to)return true;if(seen.has(k))continue;seen.add(k);stack.push(...nodes.get(k).out.keys())}
      return false;
    }
    for(const r of order){
      if(r[signs].size!==1)continue;
      let a=root(axis,r.u),b=root(axis,r.v);if(a===b)continue;
      if([...r[signs]][0]<0)[a,b]=[b,a];
      const gap=r.straight?90:Math.min(90,Math.max(40,Math.abs(r[dim])*.35));
      const prev=nodes.get(a).out.get(b);
      if(prev!=null){nodes.get(a).out.set(b,Math.max(prev,gap));continue}
      if(reaches(b,a))continue;
      nodes.get(a).out.set(b,gap);nodes.get(b).degree++;
    }
    for(const [a,node] of nodes)for(const [b,gap] of node.out)constraints.push({a,b,gap});
    for(let k=0;k<180;k++)for(const {a,b,gap} of constraints){
      const p=nodes.get(a),q=nodes.get(b),d=gap-(q.value-p.value);
      if(d>0){p.value-=d*.5;q.value+=d*.5}
    }
    const queue=[...nodes].filter(([,node])=>!node.degree).map(([k])=>k);
    for(let i=0;i<queue.length;i++){
      const p=nodes.get(queue[i]);for(const [b,gap] of p.out){const q=nodes.get(b);q.value=Math.max(q.value,p.value+gap);if(!--q.degree)queue.push(b)}
    }
    // Reserve a station-sized gap between independent grid lines. Every
    // different station remains distinct without a late diagonal displacement.
    const sorted=[...nodes.values()].sort((a,b)=>a.value-b.value);
    const center=sorted.reduce((n,p)=>n+p.value,0)/Math.max(1,sorted.length);
    for(let i=1;i<sorted.length;i++)sorted[i].value=Math.max(sorted[i].value,sorted[i-1].value+54);
    const shift=sorted.reduce((n,p)=>n+p.value,0)/Math.max(1,sorted.length)-center;
    for(const p of sorted)p.value=Math.round(p.value-shift);
    return i=>nodes.get(root(axis,i)).value;
  }
  const x=solve('x'),y=solve('y'),plan=new Map(ids.map((k,i)=>[k,{x:x(i),y:y(i)}]));
  const verifiedRoads=alignedHints.map(h=>{
    const a=plan.get(h.a),b=plan.get(h.b),along=h.axis==='x'?'y':'x',line=a[h.axis];
    return {...h,line,lo:Math.min(a[along],b[along]),hi:Math.max(a[along],b[along]),id:'aligned:'+JSON.stringify([h.road,h.axis,line])};
  });
  const planned=ids.map(k=>({key:k,road:JSON.parse(k)[1],point:plan.get(k)})),anchors=new Map(),placed=[],layers=[],stations=new Map();
  const routeUsage=new Map();
  for(const l of oriented)for(const st of l.chunk.stations){const k=stationKey(st);if(!routeUsage.has(k))routeUsage.set(k,new Set());routeUsage.get(k).add(l.routeId)}
  const priority=l=>[l.chunk.stations[0],l.chunk.stations.at(-1)].filter(s=>s&&routeUsage.get(stationKey(s))?.size>1).length;
  for(let i=0;i<oriented.length;i++){
    const a=oriented[i],j=oriented.findIndex((b,k)=>k>i&&b.routeId===a.routeId&&b.direction!==a.direction&&priority(b)>priority(a));
    if(j>=0)[oriented[i],oriented[j]]=[oriented[j],oriented[i]];
  }
  for(const item of oriented){
    const raw=item.chunk,pins=new Map(planned.map(s=>[s.key,s.point])),path=indexedPath(raw);
    // A new intermediate stop can still ride on a proven shared corridor:
    // use the already drawn physical span instead of inventing a parallel.
    const common=raw.stations.filter(s=>anchors.has(stationKey(s)));
    for(let i=1;i<common.length;i++){
      const a=common[i-1],b=common[i],lo=path.stations.get(a.index),hi=path.stations.get(b.index);
      const reuse=roadMatchedReuse(path,lo,hi,sharedSpan(placed,stationKey(a),stationKey(b),spanSignature(path,lo,hi),item));
      if(!reuse||reuse.partial)continue;
      for(const st of raw.stations)if(st.index>a.index&&st.index<b.index&&!anchors.has(stationKey(st))&&usage.get(stationKey(st))===1)pins.delete(stationKey(st));
    }
    for(const [key,point] of anchors)pins.set(key,point);
    const sibling=layers.find(l=>l.routeId===item.routeId&&l.direction!==item.direction);
    let chunk=sibling?reverseGeometry(sibling.chunk,raw):null;
    if(chunk&&chunk.stations.some(s=>pins.has(stationKey(s))&&!near(pins.get(stationKey(s)),s.point)))chunk=null;
    if(!chunk){
      const terminalSpans=terminalApproaches(raw,sibling?.chunk,anchors,pins,planned);
      const aligned=fitContinuousWestArrival(raw,alignChunk(raw,pins,placed,true,terminalSpans,item),placed,planned);
      chunk=separateCorridors(separateStations(aligned,pins,placed),placed,planned,verifiedRoads);
    }
    const layer={...item,chunk};layers.push(layer);placed.push({chunk,path:indexedPath(chunk),routeId:item.routeId,direction:item.direction});
    for(const st of chunk.stations){
      const key=stationKey(st);anchors.set(key,st.point);
      addStationMarker(stations,st,st.point,{routeId:item.routeId,direction:item.direction,index:st.index,...(st.isStart?{isStart:true}:{}),...(st.isEnd?{isEnd:true}:{})});
    }
  }
  return {layers,stations:[...stations.values()]};
}
// Require independent route records, not just two directions of one route.
function adjacentRoadHints(routes){
  const pairs=new Map(),conflicts=new Set();
  for(const route of routes)for(const direction of ['outbound','inbound']){
    const rows=route[direction]?.stops||[];
    for(let i=1;i<rows.length;i++){
      const a=rows[i-1],b=rows[i],road=txt(a.road);
      if(!road||road!==txt(b.road)||!txt(a.station)||!txt(b.station)||txt(a.station)===txt(b.station)||b.gapBefore||a.isEnd||b.isStart)continue;
      const keys=[stationKey({name:txt(a.station),road}),stationKey({name:txt(b.station),road})].sort(),key=JSON.stringify(keys);
      if(keys[0]===keys[1])continue;
      if(C.hasIncomingSteps(b)){
        if(!C.stopSteps(b).every(s=>txt(s.road)===road&&C.parseMovement(s.movement,road,road).delta===0))conflicts.add(key);
        continue;
      }
      if(!pairs.has(key))pairs.set(key,{a:keys[0],b:keys[1],road,routes:new Set()});
      pairs.get(key).routes.add(route.id);
    }
  }
  return [...pairs].filter(([key,h])=>h.routes.size>=2&&!conflicts.has(key)).map(([,h])=>h);
}
function buildNetworkSchematic(routes){
  const chunks=[],roads=new Set(),routeList=routes.map((r,index)=>({id:r.id,number:r.number,company:C.companyKey(r),index}));
  let gaps=0;
  const roadHints=adjacentRoadHints(routes);
  for(const route of routes){
    const models={outbound:buildRoute(route.outbound),inbound:buildRoute(route.inbound)};
    for(const direction of ['outbound','inbound']){
      const model=models[direction];gaps+=model.gaps;
      for(const raw of model.chunks){
        const chunk=direction==='outbound'?prepareTerminalLoop(raw,models.inbound.chunks.find(b=>stationKey(b.stations[0]||{})===stationKey(raw.stations.at(-1)||{}))):raw;
        if(!chunk.stations.length&&!chunk.segments.length)continue;
        chunks.push({routeId:route.id,direction,chunk,order:chunks.length});
        if(chunk.originRoad)roads.add(chunk.originRoad);
        for(const s of chunk.stations)roads.add(s.road);
        for(const s of chunk.segments){if(s.from)roads.add(s.from);if(s.road)roads.add(s.road)}
      }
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
  for(const originalGroup of groups.values()){
    const group=originalGroup.some(l=>l.chunk.continuousWestLoop)?originalGroup:originalGroup.map(l=>({...l,chunk:applyWestProfile(l.chunk)}));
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
      if(!chunk)chunk=placeNetworkChunk(item,anchors,headings,placed,layers);
      const layer={...item,chunk};layers.push(layer);placed.push({chunk,path:indexedPath(chunk),routeId:item.routeId,direction:item.direction});
      for(const s of chunk.stations){
        const key=stationKey(s);
        if(!anchors.has(key)){anchors.set(key,s.point);headings.set(key,{heading:stationHeading(chunk,s),routeId:item.routeId,direction:item.direction})}
        addStationMarker(stations,s,anchors.get(key),{routeId:item.routeId,direction:item.direction,index:s.index,...(s.isStart?{isStart:true}:{}),...(s.isEnd?{isEnd:true}:{})});
      }
    }
    const sharedCount=[...stations.values()].filter(s=>new Set(s.refs.map(r=>r.routeId)).size>1).length;
    // A single shared station is not enough to constrain a global grid.
    // Multi-anchor components need a simultaneous solve instead of a greedy fit.
    const grid=sharedCount>=3&&group.reduce((n,l)=>n+l.chunk.stations.length,0)>=12?gridNetwork(group,layers,anchors,roadHints):null;
    const finalLayers=syncYuejinLayers(syncRoute11Layers(syncXidiProfileLayers(syncWestProfileLayers(grid?grid.layers:layers)))),markers=route11Markers(grid?grid.stations:[...stations.values()],finalLayers),edges=networkCorridors(finalLayers),labels=roadLabels(edges,markers);
    components.push({layers:finalLayers,stations:markers,edges,labels,routeIds:[...new Set(finalLayers.map(l=>l.routeId))],grid:!!grid});
  }
  return {routes:routeList,components,roads:roads.size,stations:components.reduce((n,c)=>n+c.stations.length,0),edges:components.reduce((n,c)=>n+c.edges.length,0),gaps};
}
// A network is an assembly of the same outbound/inbound overlays used by the
// single-route view. A connected piece of one overlay is moved as a unit:
// one quarter-turn, translation and monotone changes of schematic x/y
// spacing. Never align each direction independently or synthesize bends.
function buildOverlayNetworkSchematic(routes,topology=C.defaultTopology(routes)){
  topology=topology?.automatic?topology:C.deriveTopology(routes,topology);
  const routesInfo=routes.map((r,index)=>({id:r.id,number:r.number,company:C.companyKey(r),period:C.periodLabel(r),variant:r._diagramVariant?.label||'',index}));
  const units=[],roads=new Set();let gaps=0;
  function unionGroups(items,keys){
    const parents=items.map((_,i)=>i),owners=new Map();
    const root=i=>{while(parents[i]!==i){parents[i]=parents[parents[i]];i=parents[i]}return i};
    items.forEach((item,i)=>{for(const key of keys(item)){
      if(owners.has(key))parents[root(i)]=root(owners.get(key));else owners.set(key,i);
    }});
    const groups=new Map();
    items.forEach((item,i)=>{const p=root(i);if(!groups.has(p))groups.set(p,[]);groups.get(p).push(item)});
    return [...groups.values()];
  }
  const exactPoint=p=>Math.round(p.x*1e6)+','+Math.round(p.y*1e6);
  const localKey=s=>JSON.stringify([stationKey(s),exactPoint(s.point)]);
  for(const route of routes){
    const overlay=buildOverlay(route);gaps+=overlay.outbound.gaps+overlay.inbound.gaps;
    const layers=annotateJunctions(overlay.layers,route,topology).map((l,sourceLayer)=>({...l,routeId:route.id,sourceLayer}));
    for(const l of layers){
      if(l.chunk.originRoad)roads.add(l.chunk.originRoad);
      for(const s of l.chunk.stations)roads.add(s.road);
      for(const s of l.chunk.segments){if(s.from)roads.add(s.from);if(s.road)roads.add(s.road)}
    }
    for(const group of unionGroups(layers,l=>l.chunk.stations.map(localKey))){
      const markers=new Map();
      for(const l of group)for(const s of l.chunk.stations){
        const key=localKey(s);
        if(!markers.has(key))markers.set(key,{...s,key:stationKey(s),heading:stationHeading(l.chunk,s)});
      }
      units.push({layers:group,markers:[...markers.values()],order:units.length});
    }
  }
  const components=[],unmatched=new Set();
  const axisEqual=(a,b)=>Math.abs(a-b)<1e-6;
  const sameOrder=(a,b,c,d)=>axisEqual(a,b)?axisEqual(c,d):!axisEqual(c,d)&&Math.sign(a-b)===Math.sign(c-d);
  function compatible(a,b){
    return sameOrder(a.source.x,b.source.x,a.target.x,b.target.x)&&sameOrder(a.source.y,b.source.y,a.target.y,b.target.y);
  }
  function axisControls(pairs,axis){
    const entries=pairs.map(p=>[p.source[axis],p.target[axis]]).sort((a,b)=>a[0]-b[0]);
    return entries.filter((p,i)=>!i||!axisEqual(p[0],entries[i-1][0]));
  }
  function axisMap(controls,v,scale=1){
    if(!controls.length)return v*scale;
    for(const p of controls)if(axisEqual(v,p[0]))return p[1];
    if(controls.length===1)return controls[0][1]+(v-controls[0][0])*scale;
    // Outside the shared markers, retain the original schematic spacing.
    const a=controls[0],b=controls.at(-1);
    if(v<a[0])return a[1]+v-a[0];
    if(v>b[0])return b[1]+v-b[0];
    let i=1;while(v>controls[i][0])i++;
    const [x,y]=controls[i-1],[u,w]=controls[i];
    return y+(w-y)*(v-x)/(u-x);
  }
  const compare=(a,b)=>a.some((n,i)=>n!==b[i]&&a.slice(0,i).every((v,k)=>v===b[k])&&n>b[i]);
  function fit(unit,known){
    const targets=[...known.values()].flat();
    let best=null;
    const stopTargets=targets.filter(t=>!t.junction);
    for(let turn=0;turn<4;turn++){
      const source=unit.markers.map(s=>({...s,point:rotatePoint(s.point,turn)}));
      const junctionGuides=unitJunctions(unit,{turn,map:p=>p},-1).map(m=>({...m,point:m.point,heading:null,separatePlatform:false}));
      source.push(...junctionGuides);
      const pairs=source.flatMap(s=>(known.get(s.key)||[]).filter(t=>!s.separatePlatform&&!t.separatePlatform).map(t=>({source:s.point,target:t.point,s,t})));
      if(!pairs.length)continue;
      // Try starting with each shared anchor. All accepted controls preserve
      // equality and ordering on both axes; conflicting constraints are
      // left visibly unmerged instead of remaking a route's shape.
      const unique=new Set(),sets=[];
      for(const seed of pairs){
        const accepted=[seed];
        for(const p of pairs)if(p!==seed&&accepted.every(q=>compatible(p,q)))accepted.push(p);
        const key=accepted.map(p=>pairs.indexOf(p)).sort((a,b)=>a-b).join(',');
        if(!unique.has(key)){unique.add(key);sets.push(accepted)}
      }
      for(const accepted of sets){
        const x=axisControls(accepted,'x'),y=axisControls(accepted,'y');
        for(const sx of x.length<2?[1,1.35,1.75,.75]:[1])for(const sy of y.length<2?[1,1.35,1.75,.75]:[1]){
          const map=p=>({x:axisMap(x,p.x,sx),y:axisMap(y,p.y,sy)});
          let exact=0,manualExact=0,autoExact=0,collision=0,agree=0,distortion=Math.abs(sx-1)+Math.abs(sy-1);
          for(const m of source){
            const p=map(m.point),same=(known.get(m.key)||[]).find(t=>near(t.point,p));
            if(same){if(m.junction){if(m.verified)manualExact++;else autoExact++}else exact++;if(m.heading!=null&&same.heading!=null&&mod(m.heading+turn-same.heading,2)===0)agree++}
            if(!m.junction)for(const t of stopTargets)if(t.key!==m.key&&Math.hypot(t.point.x-p.x,t.point.y-p.y)<STATION_CLEARANCE-1e-6)collision++;
          }
          for(const controls of [x,y])for(let i=1;i<controls.length;i++){
            const scale=(controls[i][1]-controls[i-1][1])/(controls[i][0]-controls[i-1][0]);
            distortion+=Math.abs(Math.log(scale));
          }
          const score=[exact,manualExact,autoExact,-collision,agree,-Math.round(distortion*1e6),-turn];
          if(!best||compare(score,best.score))best={score,turn,x,y,sx,sy,map};
        }
      }
    }
    if(best)return best;
    // No compatible non-platform shared anchor: keep an intact independent
    // piece in the component, and never draw a link across the missing data.
    const source=unit.markers.map(s=>s.point);
    const dx=targets.length?Math.max(...targets.map(t=>t.point.x))-Math.min(...source.map(p=>p.x))+240:0;
    const dy=targets.length?Math.max(...targets.map(t=>t.point.y))-Math.min(...source.map(p=>p.y))+240:0;
    return {turn:0,x:[],y:[],sx:1,sy:1,map:p=>({x:p.x+dx,y:p.y+dy}),dx,dy};
  }
  function markersFor(layers){
    const groups=new Map();
    for(const l of layers)for(const s of l.chunk.stations){
      const key=stationKey(s),id=localKey(s),name=C.canonicalStationName(s.name,s.road);
      if(!groups.has(id))groups.set(id,{id,key,name,road:s.road,point:{...s.point},refs:[],...(s.separatePlatform?{separatePlatform:true}:{})});
      const m=groups.get(id),ref={routeId:l.routeId,direction:l.direction,index:s.index,...(s.isStart?{isStart:true}:{}),...(s.isEnd?{isEnd:true}:{})};
      if(m.name!==s.name){m.aliases??=[];if(!m.aliases.includes(s.name))m.aliases.push(s.name);ref.sourceName=s.name}
      m.refs.push(ref);
    }
    const byKey=new Map();
    for(const m of groups.values()){if(!byKey.has(m.key))byKey.set(m.key,[]);byKey.get(m.key).push(m)}
    for(const [key,ms] of byKey)if(ms.filter(m=>!m.separatePlatform).length>1&&new Set(ms.filter(m=>!m.separatePlatform).flatMap(m=>m.refs.map(r=>r.routeId))).size>1){
      // Same station identity cannot be superposed without changing at least
      // one route geometry. Preserve both actual marker positions and flag.
      unmatched.add(key);
      for(const m of ms)m.alignmentConflict=true;
    }
    return [...groups.values()];
  }
  // Preserve corridor IDs within each original route. Across routes, admit
  // a shared corridor only with the same two already-overlaid stations,
  // same recorded road/turn signature, same road and overlapping centerline.
  function sharedCorridorIds(layers){
    const parent=new Map(),root=id=>{if(!parent.has(id))parent.set(id,id);let p=id;while(parent.get(p)!==p)p=parent.get(p);while(parent.get(id)!==id){const next=parent.get(id);parent.set(id,p);id=next}return p};
    const weld=(a,b)=>{const x=root(a),y=root(b);if(x!==y)parent.set(y,x)};
    const prepared=layers.map((l,li)=>{
      const chunk={...l.chunk,segments:l.chunk.segments.map((s,si)=>({...s,corridorIds:s.points.slice(1).map((_,i)=>JSON.stringify([l.routeId,s.corridorIds?.[i]??('layer:'+li+':'+si+':'+i)]))}))};
      const path=indexedPath(chunk),ids=path.segments.flatMap(s=>s.segment.corridorIds);
      return {...l,chunk,path,ids,stops:new Map(chunk.stations.map(s=>[localKey(s),path.stations.get(s.index)]))};
    });
    for(let i=0;i<prepared.length;i++)for(let j=0;j<i;j++){
      const a=prepared[i],b=prepared[j];
      if(a.routeId===b.routeId)continue;
      const shared=[...a.stops.keys()].filter(k=>b.stops.has(k));
      for(let k=1;k<shared.length;k++){
        const u=shared[k-1],v=shared[k],a0=a.stops.get(u),a1=a.stops.get(v),b0=b.stops.get(u),b1=b.stops.get(v);
        if(a0===a1||b0===b1||spanSignature(a.path,a0,a1)!==spanSignature(b.path,b0,b1))continue;
        for(let p=Math.min(a0,a1);p<Math.max(a0,a1);p++)for(let q=Math.min(b0,b1);q<Math.max(b0,b1);q++){
          if(a.path.edgeRoads[p]!==b.path.edgeRoads[q])continue;
          const overlap=edgeCoverage(a.path.points[p],a.path.points[p+1],b.path.points[q],b.path.points[q+1]);
          if(overlap&&overlap.overlap>1e-5)weld(a.ids[p],b.ids[q]);
        }
      }
    }
    return prepared.map(({path,ids,stops,...l})=>({...l,chunk:{...l.chunk,segments:l.chunk.segments.map(s=>({...s,corridorIds:s.corridorIds.map(root)}))}}));
  }
  // A road junction is a constraint distinct from a bus stop. Only accept
  // real orthogonal turns between named road edges; curves, roundabouts,
  // same-road bends and missing data do not establish junction identity.
  function unitJunctions(unit,placement,i){
    const found=new Map(),axis=(a,b)=>axisEqual(a.y,b.y)&&!axisEqual(a.x,b.x)?'x':axisEqual(a.x,b.x)&&!axisEqual(a.y,b.y)?'y':null;
    for(const l of unit.layers){
      const explicit=[];
      for(const s of l.chunk.segments)for(const m of s.confirmedJunctions||[]){
        const point=rotatePoint(s.points[m.vertex],placement.turn),key='confirmed:'+m.id;
        if(!found.has(key))found.set(key,[]);
        if(!found.get(key).some(p=>near(p.point,point)))found.get(key).push({i,point,target:placement.map(point),key,junction:true,verified:true});
        explicit.push(point);
      }
      for(const s of l.chunk.segments)for(const m of s.autoJunctions||[]){
        if(!m.align||m.manualId||s.confirmedJunctions?.some(x=>x.vertex===m.vertex))continue;
        const point=rotatePoint(s.points[m.vertex],placement.turn),key='auto:'+m.id;
        if(!found.has(key))found.set(key,[]);
        if(!found.get(key).some(p=>near(p.point,point)))found.get(key).push({i,point,target:placement.map(point),key,junction:true,automatic:true});
      }
    }
    // More than one distinct occurrence is ambiguous, e.g. a loop or two
    // crossings of the same road names; never collapse those by name.
    return [...found.values()].filter(ms=>ms.length===1).map(ms=>ms[0]);
  }
  // Solve shared station AND junction guides together. Both axes must keep
  // their original order, so no source road/turn/vertex is recreated.
  function optimizeOverlayAnchors(placements){
    if(placements.length<2)return 0;
    const stationGroups=new Map(),junctionGroups=new Map(),rows=[];
    for(let i=0;i<placements.length;i++){
      const {unit,placement}=placements[i],row=unit.markers.map(m=>{
        const point=rotatePoint(m.point,placement.turn),target=placement.map(point);
        return {i,point,target,key:m.key,separate:m.separatePlatform};
      });
      rows.push(row);
      for(const m of row)if(!m.separate){
        if(!stationGroups.has(m.key))stationGroups.set(m.key,[]);stationGroups.get(m.key).push(m);
      }
      for(const m of unitJunctions(unit,placement,i)){
        if(!junctionGroups.has(m.key))junctionGroups.set(m.key,[]);junctionGroups.get(m.key).push(m);
      }
    }
    const stationPairs=[],junctionPairs=[];
    for(const group of stationGroups.values())for(let i=0;i<group.length;i++)for(let j=0;j<i;j++){
      const a=group[i],b=group[j];if(a.i===b.i)continue;
      stationPairs.push({a,b,exact:near(a.target,b.target)});
    }
    for(const group of junctionGroups.values())for(let i=0;i<group.length;i++)for(let j=0;j<i;j++){
      const a=group[i],b=group[j];
      if(a.i===b.i)continue;
      // Names and road axes agree within a connected component, and the
      // placements already put the turns in the same local neighbourhood.
      // Do not guess across remote or unrelated portions of a long road.
      if(!a.verified&&!a.automatic&&Math.hypot(a.target.x-b.target.x,a.target.y-b.target.y)>228)continue;
      junctionPairs.push({a,b,exact:near(a.target,b.target),verified:!!a.verified});
      if(!rows[a.i].includes(a))rows[a.i].push(a);
      if(!rows[b.i].includes(b))rows[b.i].push(b);
    }
    const pairs=[...stationPairs,...junctionPairs];
    if(!pairs.some(p=>!p.exact))return 0;
    function axisGraph(axis){
      const nodes=[],guides=[],links=[];
      const key=v=>Math.round(v*1e6);
      for(const row of rows){
        const by=new Map(),ordered=[];
        for(const m of row){
          const v=m.point[axis],k=key(v);
          if(!by.has(k)){const id=nodes.length;nodes.push({id,value:v,target:m.target[axis],junction:!!m.junction});by.set(k,id);ordered.push(id)}
          else if(m.junction)nodes[by.get(k)].junction=true;
        }
        ordered.sort((a,b)=>nodes[a].value-nodes[b].value);
        for(let i=1;i<ordered.length;i++){
          const a=ordered[i-1],b=ordered[i],distance=nodes[b].value-nodes[a].value;
          // Keep the original short approach clearance at a junction, so a
          // station or its route-number badge does not crowd out the corner.
          const gap=nodes[a].junction||nodes[b].junction?Math.min(48,distance):Math.min(32,distance*.25);
          links.push({a,b,gap:Math.max(.001,gap)});
        }
        guides.push(by);
      }
      const parents=nodes.map(n=>n.id);
      const root=i=>{while(parents[i]!==i){parents[i]=parents[parents[i]];i=parents[i]}return i};
      let graph=null;
      function adjacency(){
        if(graph)return graph;
        graph=new Map();for(const l of links){const a=root(l.a),b=root(l.b);if(a===b)continue;if(!graph.has(a))graph.set(a,new Map());const out=graph.get(a);out.set(b,Math.max(out.get(b)||0,l.gap))}
        return graph;
      }
      function reaches(a,b){const g=adjacency(),seen=new Set(),stack=[a];while(stack.length){const k=stack.pop();if(k===b)return true;if(seen.has(k))continue;seen.add(k);for(const to of g.get(k)?.keys()||[])stack.push(to)}return false}
      const id=m=>root(guides[m.i].get(key(m.point[axis])));
      function can(a,b){a=id(a);b=id(b);return a===b||!reaches(a,b)&&!reaches(b,a)}
      function weld(a,b){a=id(a);b=id(b);if(a!==b){parents[b]=a;graph=null}}
      function solve(){
        const g=adjacency(),parts=new Map();
        for(const n of nodes){const r=root(n.id);if(!parts.has(r))parts.set(r,{sum:0,count:0,degree:0,value:0});const t=parts.get(r);t.sum+=n.target;t.count++}
        for(const p of parts.values())p.value=p.sum/p.count;
        for(const out of g.values())for(const b of out.keys())parts.get(b).degree++;
        const q=[...parts].filter(([,p])=>!p.degree).map(([id])=>id);
        for(let j=0;j<q.length;j++){
          const a=q[j];for(const [b,gap] of g.get(a)||[]){const p=parts.get(b);p.value=Math.max(p.value,parts.get(a).value+gap);if(!--p.degree)q.push(b)}
        }
        // Pull unnecessarily stretched guides back toward their former
        // positions in reverse topological order without violating ordering.
        for(let j=q.length-1;j>=0;j--){const a=q[j],p=parts.get(a),out=g.get(a);if(!out?.size)continue;const limit=Math.min(...[...out].map(([b,gap])=>parts.get(b).value-gap));p.value=Math.min(p.value,limit)}
        return guides.map(by=>[...by.values()].map(id=>[nodes[id].value,parts.get(root(id)).value]).sort((a,b)=>a[0]-b[0]));
      }
      return {can,weld,solve};
    }
    const previous=placements.map(p=>p.placement),exact=pairs.filter(p=>p.exact),
      pending=stationPairs.filter(p=>!p.exact),junctionPending=junctionPairs.filter(p=>!p.exact);
    const matches=(ps,{a,b})=>near(ps[a.i].map(a.point),ps[b.i].map(b.point));
    const scoreMatches=(ps,pset)=>{const conflicts=new Set();let count=0;for(const p of pset){if(matches(ps,p))count++;else conflicts.add(p.a.key)}return [-conflicts.size,count]};
    const quality=ps=>[...scoreMatches(ps,stationPairs),...scoreMatches(ps,junctionPairs.filter(p=>p.verified)),...scoreMatches(ps,junctionPairs)];
    let best=previous,bestQuality=quality(previous);
    // Preserve existing station and junction overlaps. Try junctions early
    // as well as late; never trade away a previously matched common stop.
    const orders=[[...junctionPending,...pending],[...pending,...junctionPending],
      [...pending].reverse().concat([...junctionPending].reverse()),
      [...pending].sort((a,b)=>stationGroups.get(b.a.key).length-stationGroups.get(a.a.key).length).concat(junctionPending)];
    for(const ordered of orders){
      const x=axisGraph('x'),y=axisGraph('y');let added=0;
      for(const p of [...exact,...ordered]){
        if(!x.can(p.a,p.b)||!y.can(p.a,p.b))continue;
        x.weld(p.a,p.b);y.weld(p.a,p.b);if(!p.exact)added++;
      }
      if(!added)continue;
      const xs=x.solve(),ys=y.solve(),next=placements.map((item,i)=>{
        const p=item.placement,x=xs[i],y=ys[i],map=q=>({x:axisMap(x,q.x,p.sx),y:axisMap(y,q.y,p.sy)});
        return {...p,x,y,map,dx:0,dy:0};
      });
      if(exact.some(p=>!matches(next,p)))continue;
      const q=quality(next);if(compare(q,bestQuality)){best=next;bestQuality=q}
    }
    if(best!==previous)placements.forEach((p,i)=>p.placement=best[i]);
    return new Set(junctionPairs.filter(p=>p.verified&&!matches(best,p)).map(p=>p.a.key)).size;
  }

  // Separate explicitly unrelated roads by stretching existing schematic
  // distances, never by adding bends or splitting a proven common stop.
  function separateRoads(placements){
    const routeById=new Map(routes.map(r=>[r.id,r])),rules=(topology?.separations||[]).filter(s=>routes.some(r=>C.periodKey(r)===s.period&&(!s.routeA||r.id===s.routeA))&&routes.some(r=>C.periodKey(r)===s.period&&(!s.routeB||r.id===s.routeB)));
    if(!rules.length||placements.length<2)return [];
    function edges(item,rule,side){
      const road=rule['road'+side],rid=rule['route'+side],{unit,placement}=item,seen=new Set(),result=[];
      for(const l of unit.layers){
        if(rid&&l.routeId!==rid||C.periodKey(routeById.get(l.routeId)||{})!==rule.period)continue;
        for(const s of l.chunk.segments)for(let k=0;k<s.edgeRoads.length;k++)if(s.edgeRoads[k]===road){
          const a=placement.map(rotatePoint(s.points[k],placement.turn)),b=placement.map(rotatePoint(s.points[k+1],placement.turn));
          const key=[exactPoint(a),exactPoint(b)].sort().join('|');if(!seen.has(key)){seen.add(key);result.push({a,b})}
        }
      }
      return result;
    }
    function contact(a,b){
      const x=a.b.x-a.a.x,y=a.b.y-a.a.y,u=b.b.x-b.a.x,v=b.b.y-b.a.y,den=x*v-y*u,dx=b.a.x-a.a.x,dy=b.a.y-a.a.y;
      if(Math.abs(den)>1e-7){
        const t=(dx*v-dy*u)/den,s=(dx*y-dy*x)/den;if(t>=-1e-7&&t<=1+1e-7&&s>=-1e-7&&s<=1+1e-7)return true;
      }
      return Math.min(pointSegmentDistance(a.a,b.a,b.b),pointSegmentDistance(a.b,b.a,b.b),pointSegmentDistance(b.a,a.a,a.b),pointSegmentDistance(b.b,a.a,a.b))<24;
    }
    function violations(items){
      const hits=[];
      for(const rule of rules)for(let i=0;i<items.length;i++){
        const a=edges(items[i],rule,'A');if(!a.length)continue;
        for(let j=0;j<items.length;j++)if(i!==j){
          const b=edges(items[j],rule,'B');if(b.length){const count=a.reduce((n,p)=>n+b.filter(q=>contact(p,q)).length,0);if(count)hits.push({rule,i,j,a,b,count})}
        }
      }
      return hits;
    }
    const score=hits=>hits.reduce((n,h)=>n+h.count,0);
    // Existing exact shared stops and junctions are immovable guide pins.
    function fixed(item,index){
      const stops=item.unit.markers.filter(m=>!m.separatePlatform).map(m=>({key:m.key,point:item.placement.map(rotatePoint(m.point,item.placement.turn))}));
      const junctions=unitJunctions(item.unit,item.placement,index).map(m=>({key:m.key,point:m.target}));
      const peers=placements.flatMap((p,j)=>j===index?[]:[
        ...p.unit.markers.filter(m=>!m.separatePlatform).map(m=>({key:m.key,point:p.placement.map(rotatePoint(m.point,p.placement.turn))})),
        ...unitJunctions(p.unit,p.placement,j).map(m=>({key:m.key,point:m.target}))
      ]);
      return [...stops,...junctions].filter(m=>peers.some(n=>m.key===n.key&&near(m.point,n.point))).map(m=>m.point);
    }
    function candidate(item,axis,pins,move){
      const controls=[...pins.map(p=>[p[axis],p[axis]]),...move].sort((a,b)=>a[0]-b[0]),unique=[];
      for(const p of controls){
        const last=unique.at(-1);
        if(last&&axisEqual(last[0],p[0])){if(!axisEqual(last[1],p[1]))return null;continue}
        if(last&&p[1]<=last[1]+1e-4)return null;
        unique.push(p);
      }
      const base=item.placement,warp=p=>({...p,[axis]:axisMap(unique,p[axis],1)}),map=p=>warp(base.map(p));
      const source=item.unit.layers.flatMap(l=>l.chunk.segments.flatMap(s=>s.points).concat(l.chunk.stations.map(s=>s.point))).map(p=>rotatePoint(p,base.turn));
      const make=dim=>[...new Set(source.map(p=>p[dim]))].sort((a,b)=>a-b).map(v=>[v,map(dim==='x'?{x:v,y:0}:{x:0,y:v})[dim]]);
      return {...item,placement:{...base,x:make('x'),y:make('y'),map,dx:0,dy:0}};
    }
    let hits=violations(placements);
    for(let round=0;round<4&&hits.length;round++){
      let best=null,bestScore=score(hits),bestMove=Infinity;
      for(const h of hits.slice(0,12))for(const [idx,own,other] of [[h.i,h.a,h.b],[h.j,h.b,h.a]]){
        const item=placements[idx],pins=fixed(item,idx);
        for(const axis of ['x','y']){
          const vals=es=>es.flatMap(e=>[e.a[axis],e.b[axis]]),v=vals(own),w=vals(other),
            lo=Math.min(...v),hi=Math.max(...v),ol=Math.min(...w),oh=Math.max(...w);
          const moves=[[[lo,oh+48]],[[hi,ol-48]],[[lo,lo+ol-48-hi],[hi,ol-48]],[[lo,oh+48],[hi,hi+oh+48-lo]]];
          for(const move of moves){
            const next=candidate(item,axis,pins,move);if(!next)continue;
            const trial=placements.slice();trial[idx]=next;const nextHits=violations(trial),n=score(nextHits);
            const movement=move.reduce((s,[a,b])=>s+Math.abs(a-b),0);
            if(n<bestScore||best&&n===bestScore&&movement<bestMove){best={idx,next,nextHits};bestScore=n;bestMove=movement}
          }
        }
      }
      if(!best)break;placements[best.idx]=best.next;hits=best.nextHits;
    }
    // If a whole-network alignment leaves no locally movable guide, propagate
    // the spacing constraint through ALL exactly shared stations/junctions.
    // This stretches existing road distances together rather than tearing
    // a shared stop apart or inserting an artificial bend.
    function globalCandidate(hit,axis,reverse){
      const nodes=[],guideMaps=[],links=[],anchors=new Map(),key=v=>Math.round(v*1e6);
      const current=placements.map(item=>{
        const {unit,placement}=item,raw=unit.layers.flatMap(l=>l.chunk.segments.flatMap(s=>s.points).concat(l.chunk.stations.map(s=>s.point))).map(p=>rotatePoint(p,placement.turn));
        const mapped=raw.map(placement.map),values=[...new Map(mapped.map(p=>[key(p[axis]),p[axis]])).values()].sort((a,b)=>a-b),guides=new Map();
        values.forEach((v,i)=>{const id=nodes.length;nodes.push({value:v});guides.set(key(v),id);if(i){const a=guides.get(key(values[i-1])),gap=Math.min(18,(v-values[i-1])*.4);links.push({a,b:id,gap:Math.max(1e-5,gap)})}});
        guideMaps.push(guides);
        return {raw,mapped};
      });
      const parents=nodes.map((_,i)=>i),root=i=>{while(parents[i]!==i){parents[i]=parents[parents[i]];i=parents[i]}return i};
      function weld(a,b){a=root(a);b=root(b);if(a!==b)parents[b]=a}
      for(let i=0;i<placements.length;i++){
        const {unit,placement}=placements[i],ms=[
          ...unit.markers.filter(m=>!m.separatePlatform).map(m=>({key:m.key,point:placement.map(rotatePoint(m.point,placement.turn))})),
          ...unitJunctions(unit,placement,i).map(m=>({key:m.key,point:m.target}))
        ];
        for(const m of ms){
          const id=guideMaps[i].get(key(m.point[axis]));if(id==null)continue;
          const k=m.key+':'+exactPoint(m.point);if(anchors.has(k))weld(id,anchors.get(k));else anchors.set(k,id);
        }
      }
      const values=es=>es.flatMap(e=>[e.a[axis],e.b[axis]]),
        av=values(hit.a),bv=values(hit.b),lo=reverse?Math.max(...bv):Math.max(...av),hi=reverse?Math.min(...av):Math.min(...bv),
        from=guideMaps[reverse?hit.j:hit.i].get(key(lo)),to=guideMaps[reverse?hit.i:hit.j].get(key(hi));
      if(from==null||to==null||root(from)===root(to))return null;
      links.push({a:from,b:to,gap:48});
      const graph=new Map(),parts=new Map();
      for(let i=0;i<nodes.length;i++){const r=root(i);if(!parts.has(r))parts.set(r,{value:nodes[i].value,degree:0})}
      for(const l of links){const a=root(l.a),b=root(l.b);if(a===b)return null;if(!graph.has(a))graph.set(a,new Map());const row=graph.get(a);row.set(b,Math.max(row.get(b)||0,l.gap))}
      for(const row of graph.values())for(const b of row.keys())parts.get(b).degree++;
      const order=[...parts].filter(([,p])=>!p.degree).map(([i])=>i);
      for(let i=0;i<order.length;i++){const a=order[i];for(const [b,gap] of graph.get(a)||[]){const q=parts.get(b);q.value=Math.max(q.value,parts.get(a).value+gap);if(!--q.degree)order.push(b)}}
      if(order.length!==parts.size)return null;
      // Two-sided propagation: shift only as far as required while preserving
      // all other guide ordering.
      for(let i=order.length-1;i>=0;i--){const a=order[i],row=graph.get(a);if(row?.size)parts.get(a).value=Math.min(parts.get(a).value,...[...row].map(([b,g])=>parts.get(b).value-g))}
      let movement=0;
      const trial=placements.map((item,i)=>{
        const controls=[...guideMaps[i]].map(([,id])=>[nodes[id].value,parts.get(root(id)).value]).sort((a,b)=>a[0]-b[0]);
        movement+=controls.reduce((n,[a,b])=>n+Math.abs(a-b),0);
        const base=item.placement,map=p=>{const q=base.map(p);return {...q,[axis]:axisMap(controls,q[axis],1)}};
        const source=current[i].raw,make=dim=>[...new Set(source.map(p=>p[dim]))].sort((a,b)=>a-b).map(v=>[v,map(dim==='x'?{x:v,y:0}:{x:0,y:v})[dim]]);
        return {...item,placement:{...base,x:make('x'),y:make('y'),map,dx:0,dy:0}};
      });
      const nextHits=violations(trial);return {trial,nextHits,movement};
    }
    for(let round=0;round<3&&hits.length;round++){
      let best=null,bestScore=score(hits);
      for(const h of hits.slice(0,8))for(const axis of ['x','y'])for(const reverse of [false,true]){
        const next=globalCandidate(h,axis,reverse);if(!next)continue;
        const n=score(next.nextHits);
        if(n<bestScore||best&&n===bestScore&&next.movement<best.movement){best=next;bestScore=n}
      }
      if(!best)break;placements.splice(0,placements.length,...best.trial);hits=best.nextHits;
    }
    return [...new Set(hits.map(h=>h.rule.id))];
  }
  function rememberUnit(known,unit,placement){
    for(const m of [...unit.markers,...unitJunctions(unit,placement,-1).map(m=>({key:m.key,point:rotatePoint(m.point,-placement.turn),heading:null,junction:true,verified:m.verified}))]){
      const point=placement.map(rotatePoint(m.point,placement.turn)),entry={...m,point,heading:m.heading==null?null:mod(m.heading+placement.turn,4)};
      if(!known.has(m.key))known.set(m.key,[]);
      if(!known.get(m.key).some(t=>near(t.point,point)))known.get(m.key).push(entry);
    }
  }
  for(const group of unionGroups(units,u=>[...u.markers.map(m=>m.key),...u.layers.flatMap(l=>l.chunk.segments.flatMap(s=>[...(s.confirmedJunctions||[]).map(m=>'confirmed:'+m.id),...(s.autoJunctions||[]).filter(m=>m.align&&!m.manualId).map(m=>'auto:'+m.id)]))])){
    const known=new Map(),layers=[],remaining=[...group],placements=[];
    while(remaining.length){
      let best=0,score=-Infinity;
      for(let i=0;i<remaining.length;i++){
        const u=remaining[i],matches=u.markers.filter(m=>known.has(m.key)).length;
        const value=matches*1e7+u.markers.length*1000+u.layers.reduce((n,l)=>n+l.chunk.segments.length,0);
        if(value>score){score=value;best=i}
      }
      const unit=remaining.splice(best,1)[0],placement=fit(unit,known);
      placements.push({unit,placement});rememberUnit(known,unit,placement);
    }
    // Revisit the first greedy decisions once all neighboring routes exist.
    // Accept a move only if it increases the number of exactly shared stops;
    // this improves overlay coverage without distorting earlier source shapes.
    for(let i=placements.length-1;i>0;i--){
      const item=placements[i],unit=item.unit;
      if(unit.markers.length<2)continue;
      const others=new Map();
      for(let j=0;j<placements.length;j++)if(j!==i)rememberUnit(others,placements[j].unit,placements[j].placement);
      const matched=placement=>unit.markers.filter(m=>(others.get(m.key)||[]).some(t=>near(t.point,placement.map(rotatePoint(m.point,placement.turn))))).length;
      const current=matched(item.placement),possible=unit.markers.filter(m=>others.has(m.key)).length;
      if(current>=possible)continue;
      const candidate=fit(unit,others);
      if(matched(candidate)>current)item.placement=candidate;
    }
    const junctionConflicts=optimizeOverlayAnchors(placements),separationConflictIds=separateRoads(placements);
    for(const {unit,placement} of placements){
      const {turn,x,y,sx,sy,dx,dy}=placement;
      for(const l of unit.layers){
        const rotated=rotateRouteChunk(l.chunk,turn),chunk={...rotated,
          stations:rotated.stations.map(s=>({...s,point:placement.map(s.point)})),
          segments:rotated.segments.map(s=>({...s,points:s.points.map(placement.map),label:placement.map(s.label)}))};
        layers.push({...l,chunk,sourceUnit:unit.order,overlayTransform:{turn,x,y,sx,sy,dx:dx||0,dy:dy||0}});
      }
    }
    const shaped=shapeConfirmedJunctions(layers,topology),finalLayers=sharedCorridorIds(shaped.layers),stations=markersFor(finalLayers),edges=networkCorridors(finalLayers);
    components.push({layers:finalLayers,stations,edges,labels:roadLabels(edges,stations),routeIds:[...new Set(finalLayers.map(l=>l.routeId))],grid:false,overlay:true,junctionConflicts,separationConflictIds,separationConflicts:separationConflictIds.length,shapeConflicts:shaped.shapeConflicts,alignmentConflicts:stations.filter(s=>s.alignmentConflict).length});
  }
  const confirmed=new Map(),inferred=new Map();
  for(let ci=0;ci<components.length;ci++)for(const l of components[ci].layers)for(const s of l.chunk.segments)for(const j of s.confirmedJunctions||[]){
    if(!confirmed.has(j.id))confirmed.set(j.id,{id:j.id,locations:new Set(),routes:new Set()});
    const ref=confirmed.get(j.id);ref.locations.add(ci+':'+exactPoint(s.points[j.vertex]));ref.routes.add(l.routeId);
  }
  for(let ci=0;ci<components.length;ci++)for(const l of components[ci].layers)for(const s of l.chunk.segments)for(const j of s.autoJunctions||[]){
    if(!inferred.has(j.id))inferred.set(j.id,{id:j.id,locations:new Set(),routes:new Set(),refs:new Set()});
    const ref=inferred.get(j.id);ref.locations.add(ci+':'+exactPoint(s.points[j.vertex]));ref.routes.add(l.routeId);if(j.sourceKey)ref.refs.add(j.sourceKey);
  }
  const autoJunctionStatus=[...inferred.values()].map(j=>({id:j.id,locations:j.locations.size,routeIds:[...j.routes],refs:j.refs.size}));
  const junctionStatus=[...confirmed.values()].map(j=>({id:j.id,locations:j.locations.size,routeIds:[...j.routes]})),separationConflictIds=[...new Set(components.flatMap(c=>c.separationConflictIds||[]))];
  return {routes:routesInfo,components,roads:roads.size,stations:components.reduce((n,c)=>n+c.stations.length,0),edges:components.reduce((n,c)=>n+c.edges.length,0),gaps,alignmentConflicts:unmatched.size,junctionConflicts:junctionStatus.filter(j=>j.locations>1).length,shapeConflicts:components.reduce((n,c)=>n+(c.shapeConflicts||0),0),separationConflicts:separationConflictIds.length,separationConflictIds,junctionStatus,autoJunctionStatus,autoJunctionConflicts:autoJunctionStatus.filter(j=>j.locations>1).length,overlay:true};
}

// Rendering-only lane packing: independent centerlines that happen to lie
// on top of one another also need distinct colors. This does NOT assert they
// are the same road/corridor; the verified model and its labels are unchanged.
function overlayDisplayEdges(edges){
  const groups=new Map(),round=n=>Math.round(n*1e5)/1e5;
  for(const e of edges){
    const dx=e.b.x-e.a.x,dy=e.b.y-e.a.y,len=Math.hypot(dx,dy);if(len<1e-7)continue;
    let ux=dx/len,uy=dy/len;if(ux< -1e-8||Math.abs(ux)<1e-8&&uy<0){ux=-ux;uy=-uy}
    const d=-uy*e.a.x+ux*e.a.y,key=JSON.stringify([round(ux),round(uy),round(d)]);
    if(!groups.has(key))groups.set(key,{items:[],events:new Map(),ux,uy});
    const g=groups.get(key),ta=round(e.a.x*g.ux+e.a.y*g.uy),tb=round(e.b.x*g.ux+e.b.y*g.uy);
    if(Math.abs(ta-tb)<1e-7)continue;
    const reverse=ta>tb,id=g.items.length;
    g.items.push({e,reverse});
    const add=(t,p)=>{if(!g.events.has(t))g.events.set(t,{point:p,add:[],remove:[]});return g.events.get(t)};
    add(Math.min(ta,tb),reverse?e.b:e.a).add.push(id);add(Math.max(ta,tb),reverse?e.a:e.b).remove.push(id);
  }
  const result=[];
  for(const g of groups.values()){
    const events=[...g.events].sort((a,b)=>a[0]-b[0]),active=new Set();
    for(let i=0;i<events.length-1;i++){
      const [,ev]=events[i],next=events[i+1][1];
      for(const id of ev.remove)active.delete(id);for(const id of ev.add)active.add(id);
      if(!active.size||near(ev.point,next.point))continue;
      const lanes=new Map(),roads=new Set();let verifiedLaneCount=0;
      for(const id of active){
        const {e,reverse}=g.items[id];roads.add(e.road);verifiedLaneCount=Math.max(verifiedLaneCount,e.lanes.length);
        for(const lane of e.lanes){
          if(!lanes.has(lane.routeId))lanes.set(lane.routeId,{routeId:lane.routeId,directions:new Set(),refs:[]});
          const l=lanes.get(lane.routeId);for(const d of lane.directions)l.directions.add(reverse?-d:d);l.refs.push(...lane.refs);
        }
      }
      result.push({a:{...ev.point},b:{...next.point},road:[...roads].join(' / '),lanes:[...lanes.values()].map(l=>({...l,directions:[1,-1].filter(d=>l.directions.has(d))})),verifiedLaneCount,visualCoincidence:active.size>1});
    }
  }
  return result;
}
// Rotate true line/station geometry, then pack disconnected fragments into
// one canvas with whitespace rather than inventing connecting lines.
function layoutNetworkSchematic(components,turns=0,stationBadges=false){
  let width=0,y=0;
  const groups=components.map(c=>{
    const rotate=p=>rotatePoint(p,turns);
    const points=c.edges.flatMap(e=>[rotate(e.a),rotate(e.b)]).concat(c.stations.map(s=>rotate(s.point)),c.labels.map(l=>rotate(l.point)));
    const bounds=points.reduce((b,p)=>[Math.min(b[0],p.x),Math.min(b[1],p.y),Math.max(b[2],p.x),Math.max(b[3],p.y)],[Infinity,Infinity,-Infinity,-Infinity]);
    const maxBadges=stationBadges?c.stations.reduce((n,s)=>Math.max(n,new Set(s.refs.map(r=>r.routeId)).size),0):0;
    const marginX=225,marginY=Math.max(130,38+Math.ceil(maxBadges/7)*28),w=Math.max(360,bounds[2]-bounds[0]+2*marginX),h=Math.max(180,bounds[3]-bounds[1]+2*marginY);
    const move=p=>{const q=rotate(p);return {x:q.x-bounds[0]+marginX,y:q.y-bounds[1]+marginY+y}};
    const result={...c,layers:(c.layers||[]).map(l=>({...l,chunk:{...l.chunk,stations:l.chunk.stations.map(s=>({...s,point:move(s.point)})),segments:l.chunk.segments.map(s=>({...s,points:s.points.map(move),label:move(s.label)}))}})),edges:c.edges.map(e=>({...e,a:move(e.a),b:move(e.b)})),stations:c.stations.map(s=>({...s,point:move(s.point)})),labels:c.labels.map(l=>({...l,point:move(l.point),...(l.a?{a:move(l.a),b:move(l.b)}:{}),candidates:l.candidates.map(q=>({...q,point:move(q.point),...(q.a?{a:move(q.a),b:move(q.b)}:{})})),heading:mod(l.heading+turns,4)})),bounds:{x:0,y,width:w,height:h}};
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
return {routeVariantOptions,applyRouteVariant,variantSourceIndex,aotouCrossings,stopServices,buildRoute,buildSingleRoute,buildOverlay,buildOverlayWithTopology,offsetPolyline,snapNetworkCrossing,buildNetworkSchematic,buildOverlayNetworkSchematic,overlayDisplayEdges,layoutNetworkSchematic,networkCorridors,roadLabels,rotatePoint,rotateRouteChunk,routeColors,arrowPoints,zoomCamera,clampCamera,MIN_ZOOM,MAX_ZOOM};
});
