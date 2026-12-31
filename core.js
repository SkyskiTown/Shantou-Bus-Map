/* Route-first editor. All direction constraints are derived from user-entered records. */
(function(root,factory){
  const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.RouteCore=api;
})(typeof self!=='undefined'?self:this,function(){
'use strict';
const FORMAT='shantou-bus-route-records',VERSION=1,MAX_STOPS=500,DEFAULT_STOPS=2,MAX_STEPS=100;
const text=v=>typeof v==='string'?v.trim():'';
// Verified historic aliases are scoped to the actual road. This affects
// identification only: route records, stop labels and audio keep their input names.
function canonicalStationName(name,road){
  const n=text(name).normalize('NFKC'),r=text(road).normalize('NFKC');
  if(r==='潮汕路'){
    if(n==='农业科学园')return '农业科技园';
    // Route 13 historic records omit the road qualifier on the return.
    // Keep the Chaoshan Road stops distinct from their Hudi Road namesakes.
    if(n==='中岐'||n==='下岐')return n+'(潮汕路)';
  }
  return n;
}

// Station identity is road-scoped. Only remove an actual road qualifier, not
// landmark/direction/platform qualifiers. Original names stay in route rows.
function stationIdentity(name,road){
  const n=canonicalStationName(name,road),r=text(road).normalize('NFKC');
  const q=n.match(/^(.+?)\(([^()]+)\)$/);
  if(!r||!q)return n;
  const baseRoad=x=>x.replace(/[东南西北中](?=路$)/,'');
  const qualifier=q[2];
  return /(?:路|街|大道|公路|桥|道|[GXS]\d+)$/i.test(qualifier)&&(qualifier===r||(/路$/.test(qualifier)&&baseRoad(r)===qualifier))?canonicalStationName(q[1],road):n;
}
const topologyRoad=v=>text(v).normalize('NFKC');
const topologyStation=(s)=>s&&text(s.station)&&topologyRoad(s.road)?{name:text(s.station),road:topologyRoad(s.road),key:JSON.stringify([stationIdentity(s.station,s.road),topologyRoad(s.road)])}:null;
function topologyHash(s){let a=2166136261,b=0x9e3779b9;for(let i=0;i<s.length;i++){const c=s.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b^c,2246822519)}return (a>>>0).toString(36)+(b>>>0).toString(36)}
// Enumerate every recorded road-name change, including intermediate steps,
// straight transitions and changes whose movement has not been filled in.
// Stop indices are for display; stable source IDs use the original leg text.
function junctionOccurrences(routes){
  const events=[];
  for(const r of routes)for(const direction of ['outbound','inbound']){
    const rows=r[direction]?.stops||[],seen=new Map();
    for(let i=0;i<rows.length;i++){
      const row=rows[i],prior=rows[i-1],hasPrior=!!prior&&!row.gapBefore&&!(row.isStart&&!hasIncomingSteps(row))&&!!text(prior.station);
      if(!text(row.station))continue;
      const steps=stopSteps(row),roads=[hasPrior?topologyRoad(prior.road):'',...steps.map(s=>topologyRoad(s.road))],before=hasPrior?topologyStation(prior):null,after=topologyStation(row);
      for(let j=0;j<steps.length;j++){
        const from=roads[j],to=roads[j+1];if(!from||!to||from===to)continue;
        const m=parseMovement(steps[j].movement,from,to),delta=m.kind==='relative'?m.delta:null;
        // A nearby station belongs to this arm only if no other road boundary
        // has been passed in between; otherwise record the connecting road.
        const left=roads.slice(0,j+1).reverse(),right=roads.slice(j+1);
        const arm=(chain,station)=>{
          const first=chain[0],neighbor=chain.find(x=>x!==first)||'';
          const direct=!neighbor&&station?.road===first?station:null;
          return {road:first,station:direct?.name||'',stationKey:direct?.key||'',neighbor,context:station?.key||'',chain:chain.filter((x,k)=>!k||x!==chain[k-1])};
        };
        const a=arm(left,before),b=arm(right,after),idx=i+1,stepIndex=j+1;
        const sig=JSON.stringify([before?.key||'',after?.key||'',roads,j]),n=(seen.get(sig)||0)+1;seen.set(sig,n);
        const sourceKey=[r.id||'draft',direction,topologyHash(sig),n].join(':');
        events.push({sourceKey,routeId:r.id||'',number:r.number||'',period:periodKey(r),direction,stationIndex:idx,stepIndex,from,to,delta,movement:text(steps[j].movement),before,after,arms:[a,b],kind:delta===null?'unknown':delta===0?'straight':Math.abs(delta)===2?'uturn':'turn'});
      }
    }
  }
  return events;
}
// Every station-to-station step is selectable, not just already drawn
// turns. Unrecorded routes expose their original sequence without guessing geometry.
function junctionPickLocations(route){
  const events=new Map(junctionOccurrences([route]).map(e=>[e.direction+':'+e.stationIndex+':'+e.stepIndex,e])),result=[];
  for(const direction of ['outbound','inbound']){
    const rows=route[direction]?.stops||[];let before=null;
    for(let i=0;i<rows.length;i++){
      const row=rows[i];if(!text(row.station))continue;
      const after={station:text(row.station),road:topologyRoad(row.road),index:i+1};
      if(before){
        const steps=stopSteps(row),list=steps.length?steps:[{road:'',movement:''}];let from=before.road;
        for(let k=0;k<list.length;k++){
          const step=list[k],to=topologyRoad(step.road),key=direction+':'+(i+1)+':'+(k+1),event=events.get(key),m=parseMovement(step.movement,from,to);
          result.push({key,routeId:route.id||'',direction,stationIndex:i+1,stepIndex:k+1,beforeStation:before.station,afterStation:after.station,beforeRoad:before.road,afterRoad:after.road,from,to,delta:from&&to&&m.kind==='relative'?m.delta:null,gap:!!row.gapBefore||before.index!==i||!!(row.isStart&&!hasIncomingSteps(row)),sourceKey:event?.sourceKey||'',fraction:.5});
          from=to;
        }
      }
      before=after;
    }
  }
  return result;
}
function junctionRepairCandidates(routes,roads,period){
  const selected=new Set((roads||[]).map(topologyRoad));
  return routes.filter(r=>period===undefined||periodKey(r)===period).flatMap(r=>junctionPickLocations(r).filter(l=>selected.has(l.from)||selected.has(l.to)).map(l=>({...l,number:r.number,company:companyLabel(r),period:periodKey(r)})));
}
function locationMatch(a,b){
  // Explicit source placement remains identifiable after earlier stations
  // are inserted. Shared placements require both actual road/stop identities.
  const equal=(x,y,r)=>!!x&&!!y&&(r?stationIdentity(x,r)===stationIdentity(y,r):text(x)===text(y));
  const local=a.routeId===b.routeId&&a.direction===b.direction&&a.stationIndex===b.stationIndex;
  const roads=(x,y)=>!!x&&!!y&&topologyRoad(x)===topologyRoad(y);
  const forward=equal(a.beforeStation,b.beforeStation,b.beforeRoad)&&equal(a.afterStation,b.afterStation,b.afterRoad);
  const reverse=equal(a.beforeStation,b.afterStation,b.afterRoad)&&equal(a.afterStation,b.beforeStation,b.beforeRoad);
  if(local&&forward&&a.stepIndex===b.stepIndex&&(!a.from||!b.from||roads(a.from,b.from))&&(!a.to||!b.to||roads(a.to,b.to)))return {reverse:false,fraction:a.fraction??.5};
  if(forward&&roads(a.beforeRoad,b.beforeRoad)&&roads(a.afterRoad,b.afterRoad)&&roads(a.from,b.from)&&roads(a.to,b.to)&&a.stepIndex===b.stepIndex)return {reverse:false,fraction:a.fraction??.5};
  if(reverse&&roads(a.beforeRoad,b.afterRoad)&&roads(a.afterRoad,b.beforeRoad)&&roads(a.from,b.to)&&roads(a.to,b.from))return {reverse:true,fraction:1-(a.fraction??.5)};
  return null;
}

// Confirmed topology is shared by a whole period, not by a route ID. A
// route can skip a nearest stop while traversing the same two road arms.
// Resolve by station+road evidence and recorded movement; refuse ties where
// the same road pair / station could refer to two different intersections.
function matchJunctionArms(j,e,{explicit=false}={}){
  if(j.period!==e.period)return null;
  const matches=(a,o)=>!!a.station&&!!o.stationKey&&o.stationKey===JSON.stringify([stationIdentity(a.station,a.road),topologyRoad(a.road)]);
  const candidates=[];
  for(const a of j.arms)for(const b of j.arms){
    if(a.slot===b.slot||topologyRoad(a.road)!==e.from||topologyRoad(b.road)!==e.to)continue;
    const am=matches(a,e.arms[0]),bm=matches(b,e.arms[1]),count=Number(am)+Number(bm);
    // Empty station descriptors are valid road-only arms. If a stop is
    // specified, at least one shared physical station is required unless
    // the user explicitly binds this recorded occurrence.
    if(!explicit&&!count&&(a.station||b.station))continue;
    const blank=Number(!a.station)+Number(!b.station),
      difference=e.delta===null?0:Math.abs(mod(b.angle-a.angle-180-e.delta*90+180,360)-180),
      turnConflict=e.delta!==null&&difference>45;
    candidates.push({fromSlot:a.slot,toSlot:b.slot,stationMatches:count,score:count*100+blank+(e.delta===null?0:turnConflict?0:20),turnConflict});
  }
  candidates.sort((a,b)=>b.score-a.score);
  return candidates.length&&(!candidates[1]||candidates[0].score>candidates[1].score)?candidates[0]:null;
}
function matchJunctionEvent(junctions,e){
  const explicit=junctions.filter(j=>j.period===e.period&&(j.sourceRefs?.includes(e.sourceKey)||j.locations?.some(l=>!l.passageRoad&&locationMatch(l,{routeId:e.routeId,direction:e.direction,stationIndex:e.stationIndex,stepIndex:e.stepIndex,beforeStation:e.before?.name||'',afterStation:e.after?.name||'',beforeRoad:e.before?.road||'',afterRoad:e.after?.road||'',from:e.from,to:e.to}))));
  const pool=explicit.length?explicit:junctions.filter(j=>j.period===e.period),matches=[];
  for(const j of pool){const match=matchJunctionArms(j,e,{explicit:explicit.includes(j)});if(match)matches.push({id:j.id,...match})}
  matches.sort((a,b)=>b.score-a.score);
  if(!matches.length)return {match:null,ambiguous:explicit.length?explicit.map(j=>j.id):[]};
  if(matches[1]?.score===matches[0].score)return {match:null,ambiguous:matches.filter(m=>m.score===matches[0].score).map(m=>m.id)};
  return {match:matches[0],ambiguous:[]};
}

// Build independent period-scoped junction records. A pair of road names by
// itself never proves a shared physical junction. Match reverse/identical
// local chains or a directly observed common arm on that same road pair;
// incompatible repeated traversals in one route remain separate.
function deriveTopology(routes,manual=defaultTopology(routes)){
  const events=junctionOccurrences(routes),buckets=new Map(),groups=[],manualById=new Map((manual.junctions||[]).map(j=>[j.id,j]));
  for(const e of events){
    const {match,ambiguous}=matchJunctionEvent(manual.junctions||[],e);
    if(match){e.manualId=match.id;e.manualMatch=match}
    if(ambiguous.length)e.ambiguousJunctionIds=ambiguous;
    const pair=[e.from,e.to].sort();
    const k=JSON.stringify([e.period,...pair,e.manualId||'']);if(!buckets.has(k))buckets.set(k,[]);buckets.get(k).push(e);
  }
  const canonical=e=>e.from<e.to?e.arms:e.arms.slice().reverse();
  const context=a=>JSON.stringify([a.road,a.stationKey,a.chain,a.context]);
  const sameStation=(a,b)=>!!a.stationKey&&a.stationKey===b.stationKey;
  const compatible=(a,b)=>{
    if(a.manualId&&a.manualId===b.manualId)return true;
    if(a.kind!=='unknown'&&b.kind!=='unknown'&&a.kind!==b.kind)return false;
    const aa=canonical(a),bb=canonical(b),same=aa.map((x,i)=>sameStation(x,bb[i])),chain=aa.map((x,i)=>context(x)===context(bb[i]));
    if(chain.every(Boolean)||same.every(Boolean))return true;
    // A single common direct arm can identify the same road pair when the
    // other arm does not have contradictory evidence, or different left/right
    // turns establish opposite arms of the same intersection.
    for(let i=0;i<2;i++)if(same[i]){
      const x=aa[1-i],y=bb[1-i];
      const ad=a.from<a.to?a.delta:-a.delta,bd=b.from<b.to?b.delta:-b.delta;
      if(chain[1-i]||(!x.stationKey||!y.stationKey)&&x.neighbor===y.neighbor&&x.context===y.context)return true;
      if(a.kind==='turn'&&b.kind==='turn'&&ad!==bd&&x.stationKey&&y.stationKey&&x.stationKey!==y.stationKey)return true;
    }
    return false;
  };
  for(const bucket of buckets.values()){
    const parents=bucket.map((_,i)=>i),members=bucket.map((_,i)=>[i]);
    const root=i=>{while(parents[i]!==i){parents[i]=parents[parents[i]];i=parents[i]}return i};
    // Exact/local matches first. Never let a weak transitive match conflate
    // two occurrences of a road pair traversed by the same direction.
    const candidates=[];for(let i=0;i<bucket.length;i++)for(let j=0;j<i;j++)if(compatible(bucket[i],bucket[j])){
      const a=canonical(bucket[i]),b=canonical(bucket[j]),strength=a.every((x,k)=>context(x)===context(b[k]))?3:a.every((x,k)=>sameStation(x,b[k]))?2:1;
      candidates.push({i,j,strength});
    }
    candidates.sort((a,b)=>b.strength-a.strength);
    for(const {i,j} of candidates){
      const a=root(i),b=root(j);if(a===b)continue;
      const conflicting=members[a].some(x=>members[b].some(y=>{
        const p=bucket[x],q=bucket[y];
        return !p.manualId&&p.routeId===q.routeId&&p.direction===q.direction&&p.sourceKey!==q.sourceKey;
      }));
      if(conflicting)continue;
      parents[b]=a;members[a].push(...members[b]);
    }
    for(let i=0;i<bucket.length;i++)if(root(i)===i)groups.push(members[i].map(k=>bucket[k]));
  }
  // All pair observations explicitly bound to one confirmed multi-arm
  // junction belong to one record, even when three different road names meet.
  const merged=new Map(),unbound=[];
  for(const g of groups){const id=g[0].manualId;if(id){if(!merged.has(id))merged.set(id,[]);merged.get(id).push(...g)}else unbound.push(g)}
  const armsGraph=new Map(),triangleEdges=new Set(),parents=unbound.map((_,i)=>i);
  const root=i=>{while(parents[i]!==i){parents[i]=parents[parents[i]];i=parents[i]}return i};
  function link(a,b,angle,g){
    if(!armsGraph.has(a))armsGraph.set(a,new Map());
    const neighbors=armsGraph.get(a);if(!neighbors.has(b))neighbors.set(b,[]);
    const list=neighbors.get(b);if(!list.some(x=>x.g===g&&x.angle===angle))list.push({g,angle});
  }
  unbound.forEach((group,g)=>group.forEach(e=>{
    if(e.delta===null||!e.arms.every(a=>a.stationKey))return;
    const [a,b]=e.arms.map(a=>JSON.stringify([e.period,a.stationKey])),angle=mod(180+e.delta*90,360);
    link(a,b,angle,g);link(b,a,mod(-angle,360),g);
  }));
  for(const [a,next] of armsGraph)for(const [b,ab] of next)if(a<b)for(const [c,bc] of armsGraph.get(b)||[])if(b<c&&next.has(c)){
    for(const x of ab)for(const y of bc)for(const z of next.get(c)){
      if(new Set([x.g,y.g,z.g]).size!==3||mod(x.angle+y.angle-z.angle,360)!==0)continue;
      const pair=[x.g,y.g,z.g].sort((a,b)=>a-b);triangleEdges.add(pair.join(','));
    }
  }
  // Multiple ambiguous triangle alternatives are listed separately for
  // review; only mutually unique observations are automatically merged.
  const groupedTriangles=[...triangleEdges].map(x=>x.split(',').map(Number)),degree=new Map();
  for(const tri of groupedTriangles)for(const g of tri)degree.set(g,(degree.get(g)||0)+1);
  for(const tri of groupedTriangles)if(tri.every(g=>degree.get(g)===1)){parents[root(tri[1])]=root(tri[0]);parents[root(tri[2])]=root(tri[0])}
  const multi=new Map();unbound.forEach((g,i)=>{const k=root(i);if(!multi.has(k))multi.set(k,[]);multi.get(k).push(...g)});
  const automatic=[];
  for(const obs of [...merged.values(),...multi.values()]){
    const e=obs[0],manualId=e.manualId||'',confirmed=manualById.get(manualId),known=obs.filter(x=>x.delta!==null),id='auto-'+topologyHash(JSON.stringify([e.period,...obs.map(x=>x.sourceKey).sort()]));
    const roads=[...new Set(obs.flatMap(x=>[x.from,x.to]))].sort(),name=confirmed?.name||roads.join(' × ');
    // Construct the observed arms with relative angles. Start with one
    // actual traversal, propagate observations sharing an observed arm.
    // Unobserved arms are not fabricated. Different stations can be listed
    // on the same arm, and incomplete orientation stays explicitly pending.
    const arms=[],ang=(x)=>mod(x,360),slotFor=angle=>['front','right','back','left'][Math.round(angle/90)%4];
    const put=(a,angle)=>{
      let arm=arms.find(x=>x.road===a.road&&x.angle===angle);
      if(!arm){arm={road:a.road,angle,slot:angle===null?'':slotFor(angle),stations:[],neighbors:[]};arms.push(arm)}
      if(a.station&&!arm.stations.includes(a.station))arm.stations.push(a.station);
      if(a.neighbor&&!arm.neighbors.includes(a.neighbor))arm.neighbors.push(a.neighbor);
      return arm;
    };
    const observed=new Map(),armKey=a=>a.stationKey||a.neighbor&&JSON.stringify([a.road,a.neighbor,a.context])||'';
    let conflict=false;
    if(confirmed){
      for(const a of confirmed.arms)put({road:a.road,station:a.station},a.angle);
      for(const x of obs){
        if(x.manualMatch?.turnConflict)conflict=true;
        for(const [i,slot] of [x.manualMatch?.fromSlot,x.manualMatch?.toSlot].entries()){
          const a=confirmed.arms.find(a=>a.slot===slot);if(a)put(x.arms[i],a.angle);
        }
      }
    }else if(known.length){
      const remaining=[...known];while(remaining.length){
        let i=remaining.findIndex(x=>x.arms.some(a=>armKey(a)&&observed.has(armKey(a))));if(i<0)i=0;
        const x=remaining.splice(i,1)[0],a=x.arms[0],b=x.arms[1],ak=armKey(a),bk=armKey(b),existingA=observed.get(ak),existingB=observed.get(bk),offset=ang(180+x.delta*90);
        const aa=existingA??(existingB===undefined?(arms.length?arms.find(z=>z.road===a.road&&z.angle!==null)?.angle??180:180):ang(existingB-offset)),bb=ang(aa+offset);
        if(existingB!==undefined&&existingB!==bb)conflict=true;
        if(ak)observed.set(ak,aa);if(bk)observed.set(bk,bb);put(a,aa);put(b,bb);
      }
    }
    for(const x of obs.filter(x=>x.delta===null))for(const a of x.arms){
      const angle=observed.get(armKey(a));const found=arms.filter(z=>z.road===a.road);
      put(a,angle??(found.length===1?found[0].angle:null));
    }
    const angleCount=new Set(arms.map(a=>a.angle).filter(a=>a!==null)).size,
      shape=confirmed?.shape||(angleCount===4?'cross':angleCount===3?'t':angleCount===2?(known.every(x=>x.kind==='straight')?'straight':'bend'):'unknown');
    const stationCount=new Set(obs.flatMap(x=>x.arms.map(a=>a.stationKey)).filter(Boolean)).size;
    automatic.push({id,period:e.period,name,roads,shape,arms,refs:obs,manualId,known:known.length,pending:obs.length-known.length,conflict,align:!conflict&&known.length>1,stationCount});
  }
  automatic.sort((a,b)=>a.period.localeCompare(b.period,'zh')||a.name.localeCompare(b.name,'zh')||a.id.localeCompare(b.id));
  // Road-to-junction/stop relations, based on the same observations and all
  // station rows. This is a catalog, not a fabricated geographic road order.
  const relation=new Map();
  const roadRecord=(period,road)=>{const k=JSON.stringify([period,road]);if(!relation.has(k))relation.set(k,{period,road,stations:new Map(),junctions:new Set(),links:new Map()});return relation.get(k)};
  for(const r of routes)for(const direction of ['outbound','inbound'])for(const [i,s] of (r[direction]?.stops||[]).entries()){
    const t=topologyStation(s);if(!t)continue;const road=roadRecord(periodKey(r),t.road);
    if(!road.stations.has(t.key))road.stations.set(t.key,{name:t.name,names:new Set(),refs:[]});
    const st=road.stations.get(t.key);st.names.add(t.name);st.refs.push({routeId:r.id,number:r.number,direction,index:i+1});
  }
  for(const j of automatic)for(const road of j.roads)roadRecord(j.period,road).junctions.add(j.id);
  // Ordered road adjacency from actual traversals: stop -> junction, junction
  // -> junction (intermediate roads), junction -> stop, stop -> stop.
  // Reverse traversals share a link, but unresolved movement and gaps are not
  // upgraded into known connections.
  const byStep=new Map();for(const j of automatic)for(const e of j.refs)byStep.set(JSON.stringify([e.routeId,e.direction,e.stationIndex,e.stepIndex]),j);
  const nodeStation=s=>s?{kind:'station',id:s.key,name:s.name}:null;
  const nodeJunction=j=>({kind:'junction',id:j.id,name:j.name});
  const addLink=(r,d,road,a,b,index,pending)=>{
    if(!road||!a||!b||a.id===b.id)return;
    const rec=roadRecord(periodKey(r),road),k=JSON.stringify([a.id,b.id].sort());
    if(!rec.links.has(k))rec.links.set(k,{a,b,known:0,pending:0,refs:[]});
    const link=rec.links.get(k);link[pending?'pending':'known']++;
    link.refs.push({routeId:r.id,number:r.number,direction:d,index,reversed:link.a.id!==a.id,pending});
  };
  for(const r of routes)for(const direction of ['outbound','inbound']){
    const rows=r[direction]?.stops||[];
    for(let i=0;i<rows.length;i++){
      const row=rows[i],prior=rows[i-1],connected=!!prior&&!row.gapBefore&&!(row.isStart&&!hasIncomingSteps(row))&&!!text(prior.station),steps=stopSteps(row);
      let road=connected?topologyRoad(prior.road):'',node=connected?nodeStation(topologyStation(prior)):null,pending=!connected;
      for(let k=0;k<steps.length;k++){
        const step=steps[k],to=topologyRoad(step.road),m=parseMovement(step.movement,road,to),uncertain=m.kind!=='relative';
        const j=byStep.get(JSON.stringify([r.id||'',direction,i+1,k+1]));
        if(j){const after=nodeJunction(j);addLink(r,direction,road,node,after,i+1,pending||uncertain);node=after;pending=uncertain}
        else if(!road||!to||road!==to){node=null;pending=true}
        else pending=pending||uncertain;
        road=to;
      }
      if(road===topologyRoad(row.road))addLink(r,direction,road,node,nodeStation(topologyStation(row)),i+1,pending);
    }
  }
  const roads=[...relation.values()].map(r=>({...r,stations:[...r.stations.values()].map(s=>({...s,names:[...s.names]})),junctions:[...r.junctions],links:[...r.links.values()]}));
  const through=[],throughSeen=new Set();
  const rules=(manual.junctions||[]).flatMap(j=>j.arms.flatMap((a,i)=>j.arms.slice(i+1).filter(b=>topologyRoad(a.road)===topologyRoad(b.road)&&a.station&&b.station&&mod(a.angle-b.angle,360)===180).map(b=>({j,a,b,road:topologyRoad(a.road)}))));
  if(rules.length)for(const r of routes)for(const direction of ['outbound','inbound']){
    const rows=r[direction]?.stops||[];let run=[];
    function flush(){
      if(run.length<2){run=[];return}
      const road=run[0].road;
      for(const {j,a,b} of rules.filter(x=>x.j.period===periodKey(r)&&x.road===road)){
        const key=arm=>JSON.stringify([stationIdentity(arm.station,road),road]),ak=key(a),bk=key(b);
        const i=run.findIndex(s=>s.key===ak),k=run.findIndex(s=>s.key===bk);
        if(i<0||k<0||i===k||run.filter(s=>s.key===ak).length!==1||run.filter(s=>s.key===bk).length!==1)continue;
        const [lo,hi]=i<k?[a,b]:[b,a];
        for(let left=0;left<=Math.min(i,k);left++)for(let right=Math.max(i,k);right<run.length;right++){
          const from=run[left].name,to=run[right].name,id=JSON.stringify([j.id,road,run[left].key,run[right].key,lo.slot,hi.slot]);
          if(!throughSeen.has(id)){throughSeen.add(id);through.push({id:j.id,period:j.period,road,from,to,fromSlot:lo.slot,toSlot:hi.slot})}
        }
      }
      run=[];
    }
    for(let i=0;i<rows.length;i++){
      const st=topologyStation(rows[i]),prev=i?topologyStation(rows[i-1]):null;
      const same=st&&prev&&st.road===prev.road&&!rows[i].gapBefore&&!(rows[i].isStart&&!hasIncomingSteps(rows[i]))&&stopSteps(rows[i]).every(s=>topologyRoad(s.road)===st.road&&parseMovement(s.movement,st.road,st.road).delta===0);
      if(!same)flush();if(st)run.push(st);
    }
    flush();
  }
  return {junctions:manual.junctions||[],separations:manual.separations||[],automatic,roads,through,occurrenceCount:events.length};
}

const emptyRow=()=>({station:'',road:'',movement:''});
const hasStepData=s=>!!(text(s.road)||text(s.movement));
const hasStopData=r=>!!(text(r.station)||hasStepData(r)||(r.via||[]).some(hasStepData)||r.isStart===true||r.isEnd===true);
const hasIncomingSteps=r=>!!(text(r.movement)||(r.via||[]).some(hasStepData));
// Explicit start follows the station record when rows move; older data defaults to the first row.
function startStopIndex(stops){
  const i=stops.findIndex(s=>s.isStart===true);
  return i>=0?i:stops.length?0:-1;
}
function endStopIndex(stops){
  const i=stops.findIndex(s=>s.isEnd===true);
  return i>=0?i:stops.length-1;
}
function setStartStop(stops,index){
  if(!Number.isInteger(index)||index<0||index>=stops.length)throw Error('首站位置无效');
  if(index>endStopIndex(stops))throw Error('正式首站不能位于终点站之后');
  return stops.map((s,i)=>{const next={...s};delete next.isStart;if(i===index)next.isStart=true;return next});
}
function setEndStop(stops,index){
  if(!Number.isInteger(index)||index<0||index>=stops.length)throw Error('终点站位置无效');
  if(index<startStopIndex(stops))throw Error('正式终点站不能位于首站之前');
  return stops.map((s,i)=>{const next={...s};delete next.isEnd;if(i===index)next.isEnd=true;return next});
}
function reverseTerminals(stop,source){
  delete stop.isStart;delete stop.isEnd;
  if(source.isEnd===true)stop.isStart=true;
  if(source.isStart===true)stop.isEnd=true;
  return stop;
}
// Intermediate steps keep their order. The last step always enters the actual
// station road, which keeps older single-step records and JSON backups readable.
const stopSteps=r=>[...(r.via||[]),{road:r.road,movement:r.movement}];
const emptyStep=()=>({road:'',movement:''});
function withStopSteps(stop,steps){
  if(!Array.isArray(steps)||!steps.length||steps.length>MAX_STEPS)throw Error('每站须有 1 至 '+MAX_STEPS+' 条行驶步骤');
  const last=steps[steps.length-1],r={station:stop.station,road:last.road,movement:last.movement};
  if(stop.gapBefore===true)r.gapBefore=true;
  if(stop.isStart===true)r.isStart=true;
  if(stop.isEnd===true)r.isEnd=true;
  if(steps.length>1)r.via=steps.slice(0,-1).map(x=>({road:x.road,movement:x.movement}));
  return r;
}
const MOVEMENTS=Object.freeze(['直行','左转','右转','掉头']);
function resizeStops(stops,count){
  if(!Number.isInteger(count)||count<0||count>MAX_STOPS)throw Error('站点总数须为 0 至 '+MAX_STOPS+' 的整数');
  const next=stops.slice(0,count);
  while(next.length<count)next.push(emptyRow());
  return next;
}
// Insert one empty station without mutating or rewriting any existing record.
function insertStop(stops,index){
  if(!Number.isInteger(index)||index<0||index>stops.length)throw Error('插入站点的位置无效');
  if(stops.length>=MAX_STOPS)throw Error('每个方向最多录入 '+MAX_STOPS+' 站');
  return [...stops.slice(0,index),emptyRow(),...stops.slice(index)];
}
// Older browser drafts may contain extra blank rows. Reset only their empty tail,
// never remove an entered station, road, movement, or saved route record.
function resetLegacyDraftCounts(draft,saved=null){
  const next={...draft};
  for(const key of ['outbound','inbound']){
    const rows=draft[key].stops;
    const floor=saved?Math.min(rows.length,saved[key].stops.length):DEFAULT_STOPS;
    let last=rows.length;
    while(last>floor&&!hasStopData(rows[last-1]))last--;
    const target=Math.max(last,floor);
    next[key]={...draft[key],stops:resizeStops(rows,target)};
  }
  return next;
}
const emptyDirection=()=>({heading:'',stops:resizeStops([],DEFAULT_STOPS)});
const blankRoute=()=>({id:'',number:'',start:'',end:'',outbound:emptyDirection(),inbound:emptyDirection()});
const blank=()=>({format:FORMAT,version:VERSION,routes:[]});
const mod=(n,m)=>((n%m)+m)%m;
const CLEAN=s=>text(s).normalize('NFKC').replace(/[\s。！？!？、，,；;：:]+$/g,'').replace(/\s+/g,'');
const cardinal=['北','东','南','西'];
const headingName=h=>cardinal[h]||'';
function parseHeading(value){
  const s=CLEAN(value);
  for(let h=0;h<4;h++){
    const c=cardinal[h],op=cardinal[(h+2)%4];
    if(new RegExp('^(?:向|往|朝|面向)?'+c+'(?:方|向|侧)?(?:行驶|行|直行|出发|前进|开行)?$').test(s)||
       new RegExp('^(?:由|从)'+op+'(?:向|往|至|到)'+c+'(?:行驶|行|直行)?$').test(s))return h;
    if(s===['N','E','S','W'][h]||s===['north','east','south','west'][h])return h;
  }
  return null;
}
function parseMovement(value,previousRoad='',road=''){
  const raw=CLEAN(value);
  if(!raw)return {kind:'unknown',reason:'未填写行驶描述'};
  if(/^(?:起点|始发|首站|无上一站|无|终点)$/.test(raw))return {kind:'unknown',reason:'没有可判定的转向'};
  const heading=parseHeading(raw);if(heading!==null)return {kind:'heading',heading};
  let s=raw;
  // Permit explicit "从甲路左转进入乙路" only if both named roads match the actual rows.
  // Do not interpret arbitrary prose containing a turn word as one single turn.
  if(previousRoad&&road){
    const from=CLEAN(previousRoad),to=CLEAN(road);
    for(const lead of ['从','由','沿','']){
      if(s.startsWith(lead+from)){
        for(const join of ['转入','驶入','进入','拐入','上','至','到',''])if(s.endsWith(join+to)){
          const part=s.slice((lead+from).length,s.length-(join+to).length);
          if(part){s=part;break}
        }
        if(s!==raw)break;
      }
    }
  }
  const relative=[
    [0,/^(?:继续)?(?:直行|前行|向前行驶|不转弯|不拐弯|一直走|沿原路直行|沿原道路直行)$/],
    [-1,/^(?:直行后|至路口|到路口|在路口)?(?:向左转弯|向左转|左转弯|左转|左拐|向左拐)$/],
    [1,/^(?:直行后|至路口|到路口|在路口)?(?:向右转弯|向右转|右转弯|右转|右拐|向右拐)$/],
    [2,/^(?:原地|在路口)?(?:掉头|调头|折返|掉头行驶)$/]
  ];
  for(const [delta,re] of relative)if(re.test(s))return {kind:'relative',delta};
  return {kind:'unknown',reason:'自由描述暂无法可靠识别，需要人工核对'};
}
// Reverse a complete direction in the same way as a vehicle retracing its
// route: each original movement belongs to the road it enters, so in reverse
// it must enter the road that preceded that movement. The source is unchanged.
function reverseStopList(stops){
  const rows=stops.filter(hasStopData),reversed=[];
  let pending=0;
  for(let i=rows.length-1;i>=0;i--){
    const current=rows[i];
    if(i===rows.length-1){
      reversed.push(reverseTerminals({station:current.station,road:current.road,movement:''},current));
      continue;
    }
    if(rows[i+1].gapBefore){reversed.push(reverseTerminals({station:current.station,road:current.road,movement:'',gapBefore:true},current));pending++;continue}
    const forward=stopSteps(rows[i+1]),backward=[];
    for(let j=forward.length-1;j>=0;j--){
      const from=j===0?current.road:forward[j-1].road;
      const m=parseMovement(forward[j].movement,from,forward[j].road);
      let movement='';
      if(m.kind==='relative')movement=m.delta===-1?'右转':m.delta===1?'左转':m.delta===2?'掉头':'直行';
      else pending++;
      backward.push({road:from,movement});
    }
    const reversedStop=withStopSteps(current,backward);delete reversedStop.gapBefore;reversed.push(reverseTerminals(reversedStop,current));
  }
  // Keep the original row count; empty placeholders remain at the end so
  // they do not precede the first stop of the reversed direction.
  const skippedOriginSteps=rows.length>0&&(text(rows[0].movement)||(rows[0].via||[]).some(hasStepData))?true:false;
  return {stops:resizeStops(reversed,stops.length),filled:rows.length,pending,skippedOriginSteps};
}
// Preserve all target rows and existing values. Match only unique adjacent
// station pairs in opposite directions; never bridge blank rows or gaps.
function supplementReverseStops(source,target){
  const next=target.map(s=>JSON.parse(JSON.stringify(s))),pairs=new Map(),counts=new Map();
  const name=s=>text(s.station).normalize('NFKC'),pair=(a,b)=>JSON.stringify([name(a),name(b)]);
  for(let i=1;i<source.length;i++){
    const a=source[i-1],b=source[i];
    if(!name(a)||!name(b)||b.gapBefore)continue;
    const k=pair(b,a),list=pairs.get(k)||[];list.push([a,b]);pairs.set(k,list);
  }
  for(let i=1;i<target.length;i++){
    const a=target[i-1],b=target[i];if(!name(a)||!name(b)||b.gapBefore)continue;
    const k=pair(a,b);counts.set(k,(counts.get(k)||0)+1);
  }
  let filled=0,matched=0;
  const sameRoad=(a,b)=>text(a).normalize('NFKC')===text(b).normalize('NFKC');
  const compatible=(existing,incoming)=>!text(existing)||sameRoad(existing,incoming);
  for(let i=1;i<next.length;i++){
    const a=next[i-1],b=next[i],k=pair(a,b),c=pairs.get(k);
    if(!name(a)||!name(b)||b.gapBefore||counts.get(k)!==1||c?.length!==1)continue;
    const [from,to]=c[0],roads=stopSteps(to);
    if(!text(from.road)||!text(to.road)||!compatible(a.road,to.road)||!compatible(b.road,from.road))continue;
    const reversed=reverseStopList([from,to]),back=reversed.stops[1],steps=stopSteps(back);
    const old=stopSteps(b),oldVia=b.via||[];
    // Do not expand an already-entered path into a different multi-step path.
    if(oldVia.length&&old.length!==steps.length)continue;
    if(!oldVia.length&&steps.length>1&&text(b.movement))continue;
    if(oldVia.length&&old.some((x,j)=>!compatible(x.road,steps[j].road)||
      (text(x.movement)&&parseMovement(x.movement,j?old[j-1].road:a.road,x.road).delta!==parseMovement(steps[j].movement,j?steps[j-1].road:to.road,steps[j].road).delta)))continue;
    if(!oldVia.length&&text(b.movement)&&parseMovement(b.movement,a.road,b.road).delta!==parseMovement(back.movement,to.road,back.road).delta)continue;
    matched++;
    const fill=(obj,field,value)=>{if(!text(obj[field])&&text(value)){obj[field]=value;filled++}};
    fill(a,'road',to.road);fill(b,'road',from.road);
    if(reversed.pending||roads.some(x=>!text(x.road)))continue;
    if(steps.length>1){if(!oldVia.length)b.via=steps.slice(0,-1).map(()=>emptyStep());
      b.via.forEach((x,j)=>{fill(x,'road',steps[j].road);fill(x,'movement',steps[j].movement)});
    }
    fill(b,'movement',back.movement);
  }
  return {stops:next,filled,matched};
}
function ownString(v,label,max=2000){
  if(typeof v!=='string'||v.length>max)throw Error(label+'格式无效或过长');
  return v;
}
function validateDirection(d,label){
  if(!d||typeof d!=='object'||!Array.isArray(d.stops)||d.stops.length>MAX_STOPS)throw Error(label+'格式无效（每方向最多500站）');
  if(d.stops.filter(r=>r?.isStart===true).length>1)throw Error(label+'只能设置一个正式首站');
  if(d.stops.filter(r=>r?.isEnd===true).length>1)throw Error(label+'只能设置一个正式终点站');
  if(startStopIndex(d.stops)>endStopIndex(d.stops))throw Error(label+'正式首站不能位于终点站之后');
  return {heading:ownString(d.heading,label+'起始方向',300),stops:d.stops.map((r,i)=>{
    if(!r||typeof r!=='object')throw Error(label+'第'+(i+1)+'站格式无效');
    const stop={station:ownString(r.station,'站点',300),road:ownString(r.road,'道路',300),movement:ownString(r.movement,'行驶描述')};
    if(r.gapBefore===true)stop.gapBefore=true;
    if(r.isStart!==undefined&&typeof r.isStart!=='boolean')throw Error(label+'第 '+(i+1)+' 站首站标记格式无效');
    if(r.isStart===true)stop.isStart=true;
    if(r.isEnd!==undefined&&typeof r.isEnd!=='boolean')throw Error(label+'第 '+(i+1)+' 站终点站标记格式无效');
    if(r.isEnd===true)stop.isEnd=true;
    if(r.via!==undefined){
      if(!Array.isArray(r.via)||r.via.length>=MAX_STEPS)throw Error(label+'第 '+(i+1)+' 站行驶步骤格式无效（最多 '+MAX_STEPS+' 步）');
      if(r.via.length)stop.via=r.via.map((v,j)=>{
        if(!v||typeof v!=='object')throw Error(label+'第 '+(i+1)+' 站第 '+(j+1)+' 步格式无效');
        return {road:ownString(v.road,'途中道路',300),movement:ownString(v.movement,'途中行驶方式')};
      });
    }
    return stop;
  })};
}
// A route version is a complete route snapshot, not a patch to the current one.
const versionGroup=r=>r.familyId||r.id;
const periodLabel=r=>text(r.period)||'未标注时期';
const periodKey=r=>text(r.period);
const companyKey=r=>text(r.company).normalize('NFKC');
const companyLabel=r=>companyKey(r)||'未标注公司';
// The stored direction keys remain stable for audio bindings and existing route files.
function directionLabel(r,key){
  if(r?.dispatchMode==='bidirectional'||r?.dispatchMode==='dual-loop')return '往'+(text(key==='outbound'?r.end:r.start)||(key==='outbound'?'终点站':'起始站'))+'方向';
  return key==='outbound'?'去程':'回程';
}
function directionShort(r,key){return r?.dispatchMode==='bidirectional'||r?.dispatchMode==='dual-loop'?(key==='outbound'?'A':'B'):(key==='outbound'?'去':'回')}
const sameRouteIdentity=(a,b)=>companyKey(a)===companyKey(b)&&text(a.number)===text(b.number)&&text(a.start)===text(b.start)&&text(a.end)===text(b.end);
function filterCompanies(routes,company=null){return company===null?routes:routes.filter(r=>companyKey(r)===company)}
function groupCompanies(routes){
  const groups=new Map();
  for(const r of routes){const k=companyKey(r);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r)}
  return [...groups].map(([key,routes])=>({key,label:key||'未标注公司',routes}));
}
function copyVersion(r){
  return {...JSON.parse(JSON.stringify(r)),id:'',familyId:versionGroup(r),period:''};
}
// A period is user-defined, not an assumed date. Use the last added version
// of each lineage by default; an explicit name filters that exact period.
function selectVersions(routes,period=null){
  const groups=new Map();
  for(const r of routes){
    if(period!==null&&periodKey(r)!==period)continue;
    groups.set(versionGroup(r),r);
  }
  return [...groups.values()];
}
// Network drawing must not combine periods unless explicitly requested.
function selectNetworkVersions(routes,scope){
  if(scope==='compare-all')return routes.slice();
  if(scope==='compare-latest')return selectVersions(routes);
  if(typeof scope==='string'&&scope.startsWith('period:'))return selectVersions(routes,scope.slice(7));
  return [];
}
function validateRoute(r,{draft=false}={}){
  if(!r||typeof r!=='object')throw Error('线路格式无效');
  const out={id:ownString(r.id,'线路ID',100),number:ownString(r.number,'线路编号',100),start:ownString(r.start,'起始站',300),end:ownString(r.end,'终点站',300),outbound:validateDirection(r.outbound,'去程'),inbound:validateDirection(r.inbound,'回程')};
  if(r.familyId!==undefined){
    const f=ownString(r.familyId,'线路系列ID',100);
    if(text(f))out.familyId=f;
  }
  if(r.period!==undefined){
    const p=ownString(r.period,'时期名称',200);
    if(text(p))out.period=p;
  }
  if(r.dispatchMode!==undefined){const m=ownString(r.dispatchMode,'发车方式',40);if(m&&!['bidirectional','dual-loop'].includes(m))throw Error('发车方式无效');if(m)out.dispatchMode=m}
  if(r.inboundProvisional!==undefined){if(typeof r.inboundProvisional!=='boolean')throw Error('待校对标记无效');if(r.inboundProvisional)out.inboundProvisional=true}
  if(r.company!==undefined){const c=ownString(r.company,'公交公司',200);if(text(c))out.company=c}
  if(r.sourceNote!==undefined){const s=ownString(r.sourceNote,'原始资料说明',5000);if(text(s))out.sourceNote=s}
  if(draft)return out;
  if(!text(out.id)||!text(out.number)||!text(out.start)||!text(out.end))throw Error('请填写线路编号、起始站和终点站');
  for(const key of ['outbound','inbound']){
    const d=out[key];d.stops=d.stops.filter(hasStopData);
    for(let i=0;i<d.stops.length;i++){
      const s=d.stops[i],label=directionLabel(out,key)+'第 '+(i+1)+' 站';
      if(!text(s.station))throw Error(label+'：请填写站名。所在道路与行驶方式可暂时留空。');
      if(s.via){
        // A totally empty additional step is a draft placeholder, not a road.
        s.via=s.via.filter(hasStepData);
        for(let j=0;j<s.via.length;j++)if(!text(s.via[j].road))throw Error(label+' 第 '+(j+1)+' 步：请填写进入的道路名称。');
        if(!s.via.length)delete s.via;
      }
    }
  }
  if(!out.outbound.stops.length&&!out.inbound.stops.length)throw Error('至少填写一个方向的一条站点记录');
  return out;
}
// User-confirmed junctions are separate geographic constraints, not changes
// to the historical station lists. Angles are relative to the diagram.
const JUNCTION_SHAPES=Object.freeze({
  cross:{label:'规则十字路口',arms:[['front',0],['right',90],['back',180],['left',270]]},
  t:{label:'T 字路口',arms:[['right',90],['back',180],['left',270]]},
  y:{label:'Y 字路口',arms:[['front',0],['right',120],['left',240]]},
  skew:{label:'斜交十字路口',arms:[['front',0],['right',65],['back',180],['left',245]]},
  straight:{label:'直路 / 两向贯通',arms:[['front',0],['back',180]]},
  bend:{label:'斜路 / 两向折弯',arms:[['front',0],['back',135]]}
});
const JUNCTION_SLOTS={front:'前 / 上',right:'右',back:'后 / 下',left:'左'};
function defaultTopology(routes){
  const period='2013年资料',ids=new Set(routes.filter(r=>periodKey(r)===period).map(r=>r.id));
  const junctions=[],separations=[];
  if(ids.has('import-20130504-2')&&ids.has('import-20130504-5'))junctions.push({id:'jinsha-shanzhang-2013',period,name:'金砂路 × 汕樟路',shape:'cross',arms:[
    {slot:'front',angle:0,road:'金砂中路',station:'金砂公园'},
    {slot:'right',angle:90,road:'汕樟路',station:'汕头中旅'},
    {slot:'back',angle:180,road:'金砂西路',station:'金砂西路'},
    {slot:'left',angle:270,road:'汕樟路',station:'金砂乡(汕樟路)'}
  ]});
  if(ids.has('import-20130504-5')&&ids.has('import-20130504-7'))for(const [i,a,b] of [[1,'X054','新安大道'],[2,'X054','潮汕路'],[3,'泰山北路','新安大道'],[4,'泰山北路','潮汕路']]){
    separations.push({id:'separate-5-7-'+i,period,routeA:'import-20130504-5',routeB:'import-20130504-7',roadA:a,roadB:b});
  }
  return {junctions,separations};
}
function validateTopology(value){
  if(!value||!Array.isArray(value.junctions)||!Array.isArray(value.separations)||value.junctions.length>3000||value.separations.length>3000)throw Error('路口或道路关系资料格式无效');
  const ids=new Set(),idFor=x=>{const id=text(ownString(x.id,'路口资料 ID',100));if(!id||ids.has(id))throw Error('路口资料 ID 缺失或重复');ids.add(id);return id};
  const junctions=value.junctions.map(j=>{
    const shape=JUNCTION_SHAPES[j.shape];if(!shape||!Array.isArray(j.arms)||j.arms.length!==shape.arms.length)throw Error('路口形状与道路数量不符');
    const id=idFor(j),period=text(ownString(j.period,'时期',200)),name=text(ownString(j.name,'路口名称',300));if(!name)throw Error('请填写路口名称');
    const slots=new Set(),angles=new Set();
    const arms=j.arms.map(a=>{
      const preset=shape.arms.find(x=>x[0]===a.slot);
      if(!preset||slots.has(a.slot)||typeof a.angle!=='number'||!Number.isFinite(a.angle)||a.angle<0||a.angle>=360||angles.has(a.angle))throw Error('路口方向或角度无效');
      if(['cross','t','straight'].includes(j.shape)&&a.angle!==preset[1])throw Error('规则路口请使用预设角度');
      const road=text(ownString(a.road,'路口道路',300)),station=text(ownString(a.station,'邻近站点',300));
      if(!road)throw Error('请填写每个方向的道路名称');slots.add(a.slot);angles.add(a.angle);
      return {slot:a.slot,angle:a.angle,road,station};
    });
    const sourceRefs=j.sourceRefs===undefined?[]:j.sourceRefs;if(!Array.isArray(sourceRefs)||sourceRefs.length>3000||sourceRefs.some(x=>typeof x!=='string'||!x||x.length>300))throw Error('路口来源记录无效');
    const locations=j.locations===undefined?[]:j.locations;
    if(!Array.isArray(locations)||locations.length>3000)throw Error('路口选点记录无效');
    const normalizedLocations=locations.map(l=>{
      if(!l||!['outbound','inbound'].includes(l.direction)||!Number.isInteger(l.stationIndex)||l.stationIndex<2||l.stationIndex>MAX_STOPS||!Number.isInteger(l.stepIndex)||l.stepIndex<1||l.stepIndex>MAX_STEPS||typeof l.fraction!=='number'||!Number.isFinite(l.fraction)||l.fraction<0||l.fraction>1||(!l.passageRoad&&(l.fraction===0||l.fraction===1)))throw Error('路口选点位置无效');
      const out={direction:l.direction,stationIndex:l.stationIndex,stepIndex:l.stepIndex,fraction:l.fraction};
      for(const k of ['routeId','beforeStation','afterStation','beforeRoad','afterRoad','from','to'])out[k]=text(ownString(l[k]??'',k,k==='routeId'?100:300));
      if(!out.beforeStation||!out.afterStation)throw Error('路口选点需有前后站点');
      if(l.passageRoad!==undefined&&text(l.passageRoad)){
        out.passageRoad=text(ownString(l.passageRoad,'直行经过道路',300));
        const pair=arms.flatMap(a=>arms.filter(b=>a.road===out.passageRoad&&b.road===out.passageRoad&&mod(a.angle-b.angle,360)===180).map(b=>[a,b]));
        if(!pair.length)throw Error('选定的直行经过道路「'+out.passageRoad+'」需要在路口两侧登记相对的方向。');
      }
      return out;
    });
    return {id,period,name,shape:j.shape,arms,...(sourceRefs.length?{sourceRefs:[...new Set(sourceRefs)]}:{}),...(normalizedLocations.length?{locations:normalizedLocations}:{})};
  });
  const separations=value.separations.map(s=>{
    const id=idFor(s),period=text(ownString(s.period,'时期',200)),routeA=text(ownString(s.routeA,'线路 A',100)),routeB=text(ownString(s.routeB,'线路 B',100)),roadA=text(ownString(s.roadA,'道路 A',300)),roadB=text(ownString(s.roadB,'道路 B',300));
    if(!roadA||!roadB||roadA===roadB||routeA&&routeA===routeB)throw Error('请选择两条不同道路及不同线路（线路可不限）');
    return {id,period,routeA,routeB,roadA,roadB};
  });
  return {junctions,separations};
}
const projectTopology=p=>p.topology??defaultTopology(p.routes);
function validateProject(p){
  if(!p||p.format!==FORMAT||p.version!==VERSION||!Array.isArray(p.routes)||p.routes.length>3000)throw Error('请选择本版线路录入器导出的 JSON（旧版地图数据不兼容）');
  const ids=new Set(),routes=p.routes.map(r=>{const v=validateRoute(r);if(ids.has(v.id))throw Error('线路ID重复');ids.add(v.id);return v});
  const result={format:FORMAT,version:VERSION,routes};
  if(p.draft!==undefined&&p.draft!==null)result.draft=validateRoute(p.draft,{draft:true});
  if(p.topology!==undefined)result.topology=validateTopology(p.topology);
  return result;
}
function analyze(project){
  const byName=new Map(),edges=[],anchors=[],pending=[],relations=new Map();
  const addRoad=(name,label)=>{if(!byName.has(name))byName.set(name,{name,refs:new Set(),links:[]});byName.get(name).refs.add(label)};
  const addAnchor=(name,axis,source)=>{if(name)anchors.push({name,axis,source})};
  for(const r of project.routes){
    for(const key of ['outbound','inbound']){
      const d=r[key],label=(companyKey(r)?companyLabel(r)+' · ':'')+r.number+' · '+directionLabel(r,key),ss=d.stops;
      if(!ss.length)continue;
      const road=s=>text(s.road).normalize('NFKC');
      for(const s of ss)for(const step of stopSteps(s))if(road(step))addRoad(road(step),label);
      let h=parseHeading(d.heading);
      if(h!==null)addAnchor(road(ss[0]),h%2,label+' 起始方向');
      else if(text(d.heading))pending.push({label,station:ss[0].station,description:d.heading,reason:'起始方向未明确为东、西、南或北'});
      for(let i=0;i<ss.length;i++){
        const station=ss[i],steps=stopSteps(station);
        if(i>0&&station.isStart===true&&!hasIncomingSteps(station))continue;
        const baseSource=label+' 第'+(i+1)+'站 '+station.station;
        if(i===0&&steps.length>1){
          // A reordered first station has no preceding station. Preserve entered
          // steps but do not treat them as confirmed links.
          pending.push({label,station:station.station,description:steps.map(step=>[step.movement,step.road].filter(Boolean).join(' ')).join(' → '),reason:'首站没有上一站，所录行驶步骤待核对'});
          continue;
        }
        let prev=i&&!station.gapBefore?road(ss[i-1]):'';
        for(let j=0;j<steps.length;j++){
          const step=steps[j],curr=road(step),m=parseMovement(step.movement,prev,curr);
          const source=baseSource+(steps.length>1?' 第'+(j+1)+'步':'');
          if(m.kind==='heading'){addAnchor(curr,m.heading%2,source);prev=curr;continue}
          if(i===0){
            if(text(step.movement)&&m.kind==='unknown'&&!/^(?:起点|始发|首站|无上一站|无|终点)$/.test(CLEAN(step.movement)))pending.push({label,station:station.station,description:step.movement,reason:m.reason});
            continue;
          }
          if(m.kind==='relative'&&prev&&curr){
            const parity=mod(m.delta,2);edges.push({a:prev,b:curr,parity,source});
            if(prev!==curr){
              const names=[prev,curr].sort((a,b)=>a.localeCompare(b,'zh-CN')),k=JSON.stringify(names);
              if(!relations.has(k))relations.set(k,{roads:names,straight:0,turn:0,uTurn:0,sources:[]});
              const rel=relations.get(k);
              if(m.delta===0)rel.straight++;else if(Math.abs(m.delta)===1)rel.turn++;else rel.uTurn++;
              rel.sources.push(source);
            }
          }else pending.push({label,station:station.station+(steps.length>1?' · 第 '+(j+1)+' 步':''),description:step.movement,reason:m.reason||'缺少相邻道路名称'});
          prev=curr;
        }
      }
    }
  }
  // Undirected parity constraints, no assumption of the actual compass orientation.
  for(const e of edges){byName.get(e.a).links.push({to:e.b,parity:e.parity,source:e.source});byName.get(e.b).links.push({to:e.a,parity:e.parity,source:e.source})}
  const visited=new Map(),components=[],conflicts=[];
  for(const n of byName.values()){
    if(visited.has(n.name))continue;
    const idx=components.length,values=new Map([[n.name,0]]),q=[n.name],bad=new Set();
    visited.set(n.name,idx);
    while(q.length){
      const a=q.shift(),v=values.get(a);
      for(const e of byName.get(a).links){
        const nv=v^e.parity;
        if(values.has(e.to)){if(values.get(e.to)!==nv)bad.add(e.source+'：与其他道路方向关系不一致');continue}
        values.set(e.to,nv);visited.set(e.to,idx);q.push(e.to);
      }
    }
    let offset=null,anchorSource='';
    for(const a of anchors){if(!values.has(a.name))continue;const off=values.get(a.name)^a.axis;if(offset===null){offset=off;anchorSource=a.source}else if(offset!==off)bad.add(a.source+'：与 '+anchorSource+' 的方向相矛盾')}
    const comp={id:idx+1,values,offset,bad};components.push(comp);
    for(const msg of bad)conflicts.push({component:idx+1,message:msg});
  }
  const roads=[...byName.values()].map(n=>{
    const c=components[visited.get(n.name)],parity=c.values.get(n.name),state=c.bad.size?'conflict':c.offset===null?'relative':'confirmed';
    return {name:n.name,state,axis:state==='confirmed'?((parity^c.offset)===1?'h':'v'):null,relativeGroup:state==='relative'?c.id+'-'+(parity===0?'A':'B'):null,references:[...n.refs]};
  }).sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));
  return {roads,relations:[...relations.values()],pending,conflicts,summary:{roads:roads.length,confirmed:roads.filter(r=>r.state==='confirmed').length,relative:roads.filter(r=>r.state==='relative').length,conflict:roads.filter(r=>r.state==='conflict').length}};
}
return {FORMAT,VERSION,canonicalStationName,stationIdentity,junctionOccurrences,junctionPickLocations,junctionRepairCandidates,locationMatch,deriveTopology,matchJunctionArms,matchJunctionEvent,versionGroup,companyKey,companyLabel,directionLabel,directionShort,sameRouteIdentity,filterCompanies,groupCompanies,periodLabel,periodKey,copyVersion,selectVersions,selectNetworkVersions,JUNCTION_SHAPES,JUNCTION_SLOTS,defaultTopology,validateTopology,projectTopology,MAX_STOPS,DEFAULT_STOPS,MAX_STEPS,MOVEMENTS,startStopIndex,endStopIndex,setStartStop,setEndStop,hasIncomingSteps,stopSteps,emptyStep,withStopSteps,hasStepData,resetLegacyDraftCounts,reverseStopList,supplementReverseStops,insertStop,blank,blankRoute,emptyRow,emptyDirection,hasStopData,resizeStops,validateRoute,validateProject,parseHeading,parseMovement,analyze,headingName};
});

