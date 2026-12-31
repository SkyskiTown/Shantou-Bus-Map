const test=require('node:test'),assert=require('node:assert/strict'),C=require('../core.js');
const stop=(station,road,movement='')=>({station,road,movement});
function route(id,number,outbound,inbound={heading:'',stops:[]}){return C.validateRoute({id,number,start:'起始站',end:'终点站',outbound,inbound})}
const proj=(...routes)=>({...C.blank(),routes});
test('new project starts completely blank; old map schema is rejected',()=>{
  assert.equal(C.blank().routes.length,0);assert.equal(C.analyze(C.blank()).roads.length,0);
  assert.throws(()=>C.validateProject({version:1,roads:[],stops:[],routes:[]}));
});
test('outbound and inbound preserve independent station lists and free text',()=>{
  const r=route('a','1路',{heading:'向东',stops:[stop('甲','甲路'),stop('乙','乙路','从甲路左转进入乙路，再沿乙路行驶到站')]},{heading:'向南',stops:[stop('另一个站','丙路','先绕行施工便道，再右转，备注原文保留')]});
  const d=C.validateProject(JSON.parse(JSON.stringify(proj(r))));assert.deepEqual(d.routes[0],r);
  assert.equal(d.routes[0].outbound.stops.length,2);assert.equal(d.routes[0].inbound.stops.length,1);
});
test('validate required route fields and station name; permit missing road and omit wholly empty rows',()=>{
  assert.throws(()=>C.validateRoute(C.blankRoute()),/线路编号/);
  const r={...C.blankRoute(),id:'x',number:'2',start:'甲',end:'乙'};
  r.outbound.stops.push(stop('甲','甲路'));const saved=C.validateRoute(r);assert.equal(saved.outbound.stops.length,1);assert.equal(saved.inbound.stops.length,0);
  r.inbound.stops[0].station='缺道路';assert.equal(C.validateRoute(r).inbound.stops[0].road,'');
  r.inbound.stops[0]=stop('','甲路');assert.throws(()=>C.validateRoute(r),/回程第 1 站/);
});
test('recognize only unambiguous simple movements and absolute headings',()=>{
  assert.equal(C.parseHeading('由西向东'),1);assert.equal(C.parseHeading('东北'),null);
  assert.deepEqual(C.parseMovement('从甲路左转进入乙路','甲路','乙路'),{kind:'relative',delta:-1});
  assert.deepEqual(C.parseMovement('右转'),{kind:'relative',delta:1});
  assert.deepEqual(C.parseMovement('向西直行'),{kind:'heading',heading:3});
  assert.equal(C.parseMovement('左转再右转').kind,'unknown');
  assert.equal(C.parseMovement('从其他道路左转进入乙路','甲路','乙路').kind,'unknown');
});
test('derive strict horizontal/vertical road axis across multiple recorded routes',()=>{
  const p=proj(
    route('x','1',{heading:'向东',stops:[stop('甲','甲路'),stop('乙','乙路','左转'),stop('丙','丙路','直行')]}),
    route('y','2',{heading:'',stops:[stop('乙','乙路'),stop('丁','丁路','右转')]}));
  const a=C.analyze(p),m=new Map(a.roads.map(r=>[r.name,r.axis]));
  assert.equal(m.get('甲路'),'h');assert.equal(m.get('乙路'),'v');assert.equal(m.get('丙路'),'v');assert.equal(m.get('丁路'),'h');assert.equal(a.summary.confirmed,4);
  assert.equal(a.relations.length,3);assert.equal(a.conflicts.length,0);
});
test('unanchored components remain relative, not a fabricated compass direction',()=>{
  const a=C.analyze(proj(route('x','1',{heading:'',stops:[stop('甲','甲路'),stop('乙','乙路','左拐'),stop('丙','丙路','直行')]})));
  assert.equal(a.summary.confirmed,0);assert.equal(a.summary.relative,3);
  const m=new Map(a.roads.map(r=>[r.name,r.relativeGroup]));assert.notEqual(m.get('甲路'),m.get('乙路'));assert.equal(m.get('乙路'),m.get('丙路'));
  for(const r of a.roads)assert.equal(r.axis,null);
});
test('conflicting constraints and multi-turn descriptions are retained and flagged',()=>{
  const a=C.analyze(proj(
    route('x','1',{heading:'东',stops:[stop('甲','甲路'),stop('乙','乙路','左转'),stop('丙','丙路','先右转然后左转上桥')]}),
    route('y','2',{heading:'东',stops:[stop('乙','乙路')]})));
  assert.equal(a.summary.conflict,2);assert.equal(a.summary.relative,1);assert.ok(a.conflicts.length);assert.equal(a.pending[0].description,'先右转然后左转上桥');
  assert.equal(a.roads.find(r=>r.name==='甲路').axis,null);
});
test('same named road turning ninety degrees is flagged; no assumed straight road',()=>{
 const a=C.analyze(proj(route('x','1',{heading:'向东',stops:[stop('甲','甲路'),stop('乙','甲路','右转')]})));
 assert.equal(a.summary.conflict,1);
});
test('export/import validates draft without requiring filled fields',()=>{
 const d=C.blankRoute();d.number='103';d.outbound.stops[0].movement='尚未填写站名';const p=C.validateProject({...C.blank(),draft:d});
 assert.deepEqual(p.draft,d);assert.throws(()=>C.validateProject({...C.blank(),routes:[d]}));
});
test('resize station lists to exact counts without changing retained records or the other direction',()=>{
  const draft=C.blankRoute();
  draft.outbound.stops[0]=stop('甲站','甲路');
  draft.outbound.stops[1]=stop('乙站','乙路','左转');
  const original=JSON.parse(JSON.stringify(draft));
  const expanded=C.resizeStops(draft.outbound.stops,22);
  assert.equal(expanded.length,22);
  assert.deepEqual(expanded.slice(0,2),original.outbound.stops);
  assert.equal(expanded.slice(2).every(r=>!C.hasStopData(r)),true);
  assert.notEqual(expanded[2],expanded[3]);
  assert.deepEqual(draft,original);
  draft.outbound.stops=expanded;
  assert.equal(C.validateProject({...C.blank(),draft}).draft.outbound.stops.length,22);
  assert.deepEqual(C.resizeStops(expanded,2),original.outbound.stops);
  assert.deepEqual(C.resizeStops(expanded,0),[]);
  for(const n of [-1,501,2.5,NaN,'22'])assert.throws(()=>C.resizeStops(expanded,n),/整数/);
});
test('selected movements and manual road names work without any cardinal heading',()=>{
  const moves=C.MOVEMENTS;
  assert.deepEqual(moves,['直行','左转','右转','掉头']);
  assert.deepEqual(moves.map(m=>C.parseMovement(m).delta),[0,-1,1,2]);
  const r=route('test','88',{heading:'',stops:[stop('甲站','甲路'),stop('乙站','乙路','左转'),stop('丙站','丙路','直行'),stop('丁站','丁路','右转')]});
  const parsed=C.validateProject(JSON.parse(JSON.stringify(proj(r))));
  assert.deepEqual(parsed.routes[0],r);
  const a=C.analyze(parsed);
  assert.equal(a.summary.confirmed,0);
  assert.equal(a.summary.relative,4);
  assert.equal(a.relations.length,3);
  assert.equal(a.pending.length,0);
});
test('legacy 16/2 empty draft is safely reset to the 2/2 defaults once',()=>{
  const legacy=C.blankRoute();legacy.outbound.stops=C.resizeStops(legacy.outbound.stops,16);
  const normalized=C.resetLegacyDraftCounts(legacy);
  assert.equal(normalized.outbound.stops.length,2);
  assert.equal(normalized.inbound.stops.length,2);
  assert.equal(legacy.outbound.stops.length,16);
  legacy.number='88';
  legacy.outbound.stops[8]=stop('第九站','甲路','左转');
  const partial=C.resetLegacyDraftCounts(legacy);
  assert.equal(partial.number,'88');
  assert.equal(partial.outbound.stops.length,9);
  assert.deepEqual(partial.outbound.stops[8],legacy.outbound.stops[8]);
  assert.equal(partial.inbound.stops.length,2);
  const saved=route('saved','88',{heading:'向东',stops:Array.from({length:16},(_,i)=>stop('站'+(i+1),'甲路'))});
  assert.deepEqual(C.resetLegacyDraftCounts(saved,saved),saved);
  const editing={...saved,outbound:{...saved.outbound,stops:C.resizeStops(saved.outbound.stops,22)}};
  assert.deepEqual(C.resetLegacyDraftCounts(editing,saved),saved);
});
test('multiple ordered movements between two stations preserve intermediate roads and do not add stations',()=>{
  const end=C.withStopSteps(stop('乙站','丁路','直行'),[
    {road:'乙路',movement:'左转'},{road:'丙路',movement:'右转'},{road:'丁路',movement:'直行'}
  ]);
  const r=route('many','7',{heading:'',stops:[stop('甲站','甲路'),end]});
  assert.equal(r.outbound.stops.length,2);
  assert.deepEqual(C.stopSteps(r.outbound.stops[1]),[
    {road:'乙路',movement:'左转'},{road:'丙路',movement:'右转'},{road:'丁路',movement:'直行'}
  ]);
  const restored=C.validateProject(JSON.parse(JSON.stringify(proj(r))));
  assert.deepEqual(restored.routes[0],r);
  const a=C.analyze(restored),byRoad=new Map(a.roads.map(x=>[x.name,x]));
  assert.equal(a.summary.roads,4);assert.equal(a.summary.confirmed,0);assert.equal(a.relations.length,3);
  assert.equal(a.pending.length,0);assert.equal(a.conflicts.length,0);
  const relation=(a1,a2)=>a.relations.find(x=>x.roads.includes(a1)&&x.roads.includes(a2));
  assert.equal(relation('甲路','乙路').turn,1);
  assert.equal(relation('乙路','丙路').turn,1);
  assert.equal(relation('丙路','丁路').straight,1);
  assert.equal(relation('甲路','丁路'),undefined);
  assert.equal(byRoad.get('甲路').relativeGroup,byRoad.get('丙路').relativeGroup);
  assert.equal(byRoad.get('丙路').relativeGroup,byRoad.get('丁路').relativeGroup);
  assert.notEqual(byRoad.get('甲路').relativeGroup,byRoad.get('乙路').relativeGroup);
});
test('multi-step drafts retain partial entries and validate intermediate road names on save',()=>{
  const d={...C.blankRoute(),id:'z',number:'9',start:'甲站',end:'乙站'};
  d.outbound.stops=[stop('甲站','甲路'),C.withStopSteps(stop('乙站','丙路'),[
    {road:'',movement:'右转'},{road:'丙路',movement:'左转'}
  ])];
  assert.equal(C.hasStopData(d.outbound.stops[1]),true);
  assert.deepEqual(C.validateProject({...C.blank(),draft:d}).draft,d);
  assert.throws(()=>C.validateRoute(d),/第 1 步.*道路/);
  d.outbound.stops[1].via[0].road='乙路';
  assert.equal(C.validateRoute(d).outbound.stops[1].via[0].road,'乙路');
  const viaOnly={...C.emptyRow(),via:[{road:'仅有途中路',movement:'左转'}]};
  assert.equal(C.hasStopData(viaOnly),true);
  assert.equal(C.resetLegacyDraftCounts({...C.blankRoute(),outbound:{heading:'',stops:[C.emptyRow(),C.emptyRow(),viaOnly]}}).outbound.stops.length,3);
  assert.throws(()=>C.withStopSteps(C.emptyRow(),Array.from({length:C.MAX_STEPS+1},C.emptyStep)),/最多|100/);
});
test('empty extra steps are omitted on save, and a reordered first station is retained for review',()=>{
  const r=route('move','10',{heading:'',stops:[C.withStopSteps(stop('甲站','丙路','右转'),[
    {road:'乙路',movement:'左转'},C.emptyStep(),{road:'丙路',movement:'右转'}
  ]),stop('乙站','丁路','直行')]});
  assert.deepEqual(r.outbound.stops[0].via,[{road:'乙路',movement:'左转'}]);
  const a=C.analyze(proj(r));
  assert.ok(a.pending.some(x=>x.reason.includes('首站')));
  assert.equal(a.relations.length,1);
});

const D=require('../diagram.js');
test('line schematic draws each ordered turn, including non-station intermediate roads',()=>{
  const d={stops:[stop('甲站','甲路'),{...stop('乙站','丁路','直行'),via:[{road:'乙路',movement:'左转'},{road:'丙路',movement:'右转'}]},C.emptyRow()]};
  const m=D.buildRoute(d);
  assert.equal(m.chunks.length,1);assert.equal(m.stations,2);assert.equal(m.gaps,0);assert.equal(m.stepCount,3);
  const seg=m.chunks[0].segments;
  assert.deepEqual(seg.map(s=>[s.road,s.delta,s.heading,s.intermediate]),[['乙路',-1,3,true],['丙路',1,0,true],['丁路',0,0,false]]);
  assert.ok(seg[0].points.at(-1).y<0);assert.ok(seg[1].points.at(-1).x>seg[0].points.at(-1).x);
  assert.deepEqual(m.chunks[0].stations.map(s=>s.name),['甲站','乙站']);
});
test('line schematic never invents geometry for unknown turn or missing station',()=>{
  const m=D.buildRoute({stops:[stop('甲站','甲路'),stop('乙站','乙路','左转再右转'),C.emptyRow(),stop('丙站','丙路','直行')]});
  assert.equal(m.chunks.length,3);assert.equal(m.gaps,2);
  assert.ok(m.chunks.every(c=>c.segments.length===0));
});
test('network schematic draws recorded paths, shares exact stop identity and retains missing-turn gaps',()=>{
  const a=route('a','1',{heading:'',stops:[stop('甲站','甲路'),{...stop('乙站','丁路','直行'),via:[{road:'乙路',movement:'左转'},{road:'丙路',movement:'右转'}]}]});
  const b=route('b','2',{heading:'',stops:[stop('乙站','丁路'),stop('甲站','甲路',''),stop('乙站','戊路','右转')]});
  const model=D.buildNetworkSchematic([a,b]),c=model.components[0];
  assert.equal(model.roads,5);assert.equal(model.stations,3);assert.equal(model.components.length,1);assert.equal(model.gaps,1);
  assert.equal(c.stations.find(s=>s.road==='丁路').refs.length,2);
  assert.equal(c.stations.filter(s=>s.name==='乙站').length,2);
  assert.ok(c.labels.some(l=>l.road==='丙路'));
  assert.ok(c.layers.filter(l=>l.routeId==='b').some(l=>l.chunk.segments.length===0));
  assert.ok(c.edges.every(e=>e.lanes.length&&e.lanes.every(l=>l.refs.length)));
  assert.equal(D.buildNetworkSchematic([]).stations,0);
});
test('different routes share common path and station coordinates even when one skips a stop',()=>{
  const a=route('a','1',{heading:'',stops:[stop('甲站','甲路'),stop('中途站','甲路','直行'),stop('乙站','甲路','直行')]});
  const b=route('b','2',{heading:'',stops:[stop('乙站','甲路'),stop('甲站','甲路','直行')]});
  const before=JSON.stringify([a,b]),model=D.buildNetworkSchematic([a,b]),c=model.components[0];
  assert.equal(model.stations,3);assert.equal(c.layers.length,2);
  assert.equal(c.edges.length,2);
  assert.ok(c.edges.every(e=>e.lanes.length===2&&e.lanes[0].directions[0]===-e.lanes[1].directions[0]));
  for(const s of c.stations)for(const ref of s.refs){
    const marker=c.layers.find(l=>l.routeId===ref.routeId&&l.direction===ref.direction).chunk.stations.find(x=>x.index===ref.index);
    assert.deepEqual(marker.point,s.point);
  }
  assert.equal(JSON.stringify([a,b]),before);
});
test('bridge routes join the network through shared stops, unrelated fragments remain unconnected on one canvas',()=>{
  const make=(id,stops)=>route(id,id,{heading:'',stops});
  const a=make('a',[stop('甲','甲路'),stop('乙','甲路','直行')]),b=make('b',[stop('丙','丙路'),stop('丁','丙路','直行')]),c=make('c',[stop('乙','甲路'),stop('丙','丙路','左转')]),d=make('d',[stop('无关','甲路')]);
  const model=D.buildNetworkSchematic([a,b,c,d]);assert.equal(model.components.length,2);assert.equal(model.stations,5);
  const group=model.components.find(c=>c.routeIds.length===3);
  assert.equal(group.stations.length,4);assert.equal(group.layers.length,3);
  const map=D.layoutNetworkSchematic(model.components,0);assert.equal(map.groups.length,2);
  assert.ok(map.groups[1].bounds.y>=map.groups[0].bounds.y+map.groups[0].bounds.height);
  assert.equal(map.groups[1].edges.length,0);
});
test('rotate line schematic without changing steps or source coordinates',()=>{
  const original=D.buildRoute({stops:[stop('甲站','甲路'),stop('乙站','乙路','左转')]}).chunks[0];
  const before=JSON.stringify(original);
  const turned=D.rotateRouteChunk(original,1);
  assert.deepEqual(turned.segments[0].points.at(-1),D.rotatePoint(original.segments[0].points.at(-1),1));
  assert.equal(turned.segments[0].heading,(original.segments[0].heading+1)%4);
  assert.equal(turned.segments[0].movement,'左转');
  assert.deepEqual(D.rotateRouteChunk(turned,3),original);
  assert.equal(JSON.stringify(original),before);
});
test('rotate the actual network line geometry while preserving station identities and travel directions',()=>{
  const a=route('a','1',{heading:'',stops:[stop('甲站','甲路'),stop('乙站','乙路','左转'),stop('丙站','丙路','右转')]});
  const original=D.buildNetworkSchematic([a]).components,before=JSON.stringify(original);
  const base=D.layoutNetworkSchematic(original,0),turned=D.layoutNetworkSchematic(original,1);
  const e0=base.groups[0].edges[0],e1=turned.groups[0].edges[0];
  assert.deepEqual(e0.lanes,e1.lanes);
  assert.ok(Math.abs((e1.b.y-e1.a.y)-(e0.b.x-e0.a.x))<1e-7);
  assert.deepEqual(base.groups[0].stations.map(s=>s.id),turned.groups[0].stations.map(s=>s.id));
  assert.ok(turned.groups[0].stations.every(s=>s.point.x>=0&&s.point.x<=turned.width&&s.point.y>=0&&s.point.y<=turned.height));
  assert.equal(JSON.stringify(original),before);
});
test('copy reverse direction: reverse stations, all roads and turns without touching the source',()=>{
  const original=[stop('甲站','甲路'),{...stop('乙站','丁路','直行'),via:[{road:'乙路',movement:'左转'},{road:'丙路',movement:'右转'}]},stop('丙站','丁路','掉头'),C.emptyRow(),C.emptyRow()];
  const before=JSON.stringify(original),r=C.reverseStopList(original);
  assert.equal(r.stops.length,5);assert.equal(r.filled,3);assert.equal(r.pending,0);
  assert.deepEqual(r.stops[0],stop('丙站','丁路'));
  assert.deepEqual(r.stops[1],stop('乙站','丁路','掉头'));
  assert.deepEqual(C.stopSteps(r.stops[2]),[{road:'丙路',movement:'直行'},{road:'乙路',movement:'左转'},{road:'甲路',movement:'右转'}]);
  assert.deepEqual(r.stops.slice(3),[C.emptyRow(),C.emptyRow()]);
  assert.deepEqual(C.reverseStopList(r.stops).stops,original);
  assert.equal(JSON.stringify(original),before);
});
test('reverse copy keeps row count, moves blank placeholders to end, and refuses to guess unknown turns',()=>{
  const a=[C.emptyRow(),{...stop('甲站','甲路','旧首站说明'),via:[{road:'前路',movement:'左转'}]},C.emptyRow(),stop('乙站','乙路','先左转再右转')];
  const r=C.reverseStopList(a);
  assert.equal(r.pending,1);assert.equal(r.skippedOriginSteps,true);
  assert.deepEqual(r.stops,[stop('乙站','乙路'),stop('甲站','甲路'),C.emptyRow(),C.emptyRow()]);
  assert.deepEqual(C.reverseStopList([C.emptyRow(),C.emptyRow()]).stops,[C.emptyRow(),C.emptyRow()]);
});
test('reverse copy recognizes explicit legacy one-turn descriptions and leaves absolute directions pending',()=>{
  const r=C.reverseStopList([stop('甲','甲路'),stop('乙','乙路','从甲路左转进入乙路'),stop('丙','丙路','向西直行')]);
  assert.equal(r.pending,1);
  assert.deepEqual(r.stops,[stop('丙','丙路'),stop('乙','乙路'),stop('甲','甲路','右转')]);
});

test('route palette uses a unique color per route and leaves existing entries unchanged when adding routes',()=>{
  const colors=D.routeColors(3001);
  assert.equal(colors.length,3001);assert.equal(new Set(colors).size,3001);
  assert.deepEqual(D.routeColors(15),colors.slice(0,15));
  assert.ok(colors.every(c=>/^#[0-9a-f]{6}$/.test(c)));
});
test('network corridor combines both directions of the same route into one colored lane',()=>{
  const stops=[stop('甲站','甲路'),stop('乙站','乙路','左转'),stop('丙站','乙路','直行')];
  const a=route('a','1',{heading:'',stops},{heading:'',stops:C.reverseStopList(stops).stops});
  const b=route('b','2',{heading:'',stops:[stop('乙站','乙路'),stop('丙站','乙路','直行')]});
  const c=D.buildNetworkSchematic([a,b]).components[0];
  assert.ok(c.edges.every(e=>e.lanes.find(l=>l.routeId==='a').directions.length===2));
  const shared=c.edges.filter(e=>e.lanes.length===2);
  assert.equal(shared.length,1);assert.deepEqual(shared[0].lanes.find(l=>l.routeId==='a').directions,[1,-1]);
  assert.equal(shared[0].lanes.find(l=>l.routeId==='b').directions.length,1);
  assert.ok(c.edges.every(e=>e.lanes.every(l=>new Set(l.refs.map(r=>r.routeId)).size===1)));
});
test('inline arrow points in actual travel direction along the path and follows rotation',()=>{
  const a={x:0,y:0},b={x:100,y:0};
  const f=D.arrowPoints(a,b,.5,1),r=D.arrowPoints(a,b,.5,-1);
  assert.ok(f[0].x>f[1].x&&f[0].x>f[2].x);
  assert.ok(r[0].x<r[1].x&&r[0].x<r[2].x);
  assert.equal(f[0].y,0);assert.ok(Math.abs(f[1].y)<=3.5);
  const rotated=D.arrowPoints(D.rotatePoint(a,1),D.rotatePoint(b,1));
  assert.ok(rotated[0].y>rotated[1].y&&rotated[0].y>rotated[2].y);
  assert.deepEqual(D.arrowPoints(a,a),[]);
});

test('camera zoom keeps the world point under the pointer, and pinching reverses cleanly',()=>{
  const camera={x:-150,y:35,zoom:1.25},anchor={x:320,y:180};
  const world={x:(anchor.x-camera.x)/camera.zoom,y:(anchor.y-camera.y)/camera.zoom};
  const zoomed=D.zoomCamera(camera,3.5,anchor);
  assert.ok(Math.abs(zoomed.x+world.x*zoomed.zoom-anchor.x)<1e-8);
  assert.ok(Math.abs(zoomed.y+world.y*zoomed.zoom-anchor.y)<1e-8);
  const back=D.zoomCamera(zoomed,camera.zoom,anchor);
  assert.ok(Math.abs(back.x-camera.x)<1e-8&&Math.abs(back.y-camera.y)<1e-8);
  assert.equal(D.zoomCamera(camera,100,anchor).zoom,D.MAX_ZOOM);
  assert.equal(D.zoomCamera(camera,.00001,anchor).zoom,D.MIN_ZOOM);
});
test('camera pan can move a diagram smaller than its viewport while retaining visible content',()=>{
  const viewport={width:800,height:500},content={width:200,height:100};
  assert.deepEqual(D.clampCamera({x:280,y:160,zoom:1},viewport,content),{x:280,y:160,zoom:1});
  const clamped=D.clampCamera({x:-900,y:2000,zoom:1},viewport,content);
  assert.equal(clamped.x,-152);assert.equal(clamped.y,452);
  const large=D.clampCamera({x:-1200,y:-500,zoom:2},viewport,{width:1000,height:600});
  assert.deepEqual(large,{x:-1200,y:-500,zoom:2});
});

test('insert station in the middle, at the first stop and after the last without rewriting any record',()=>{
  const multi={...stop('乙站','丙路','右转'),via:[{road:'乙路',movement:'左转'}]};
  const original=[stop('甲站','甲路'),multi,stop('丙站','丙路','直行')];
  const before=JSON.stringify(original),inserted=C.insertStop(original,1);
  assert.equal(inserted.length,4);
  assert.deepEqual(inserted,[original[0],C.emptyRow(),original[1],original[2]]);
  assert.deepEqual(inserted[2].via,multi.via);
  assert.deepEqual(C.insertStop(original,0),[C.emptyRow(),...original]);
  assert.deepEqual(C.insertStop(original,3),[...original,C.emptyRow()]);
  assert.equal(JSON.stringify(original),before);
  assert.throws(()=>C.insertStop(original,-1),/位置/);
  assert.throws(()=>C.insertStop(C.resizeStops([],C.MAX_STOPS),2),/最多/);
});

test('overlay reuses exact reverse geometry, including intermediate turns and U-turns, without mutating records',()=>{
  const stops=[stop('甲站','甲路'),{...stop('乙站','丙路','右转'),via:[{road:'乙路',movement:'左转'}]},stop('丙站','丙路','掉头'),C.emptyRow()];
  const r={outbound:{stops},inbound:{stops:C.reverseStopList(stops).stops}};
  const before=JSON.stringify(r),m=D.buildOverlay(r);
  assert.equal(m.exactReverse,true);assert.equal(m.layers.length,2);
  const a=m.layers[0].chunk,b=m.layers[1].chunk;
  assert.deepEqual(b.stations.map(s=>s.point),a.stations.map(s=>s.point).reverse());
  assert.deepEqual(b.segments.map(s=>s.points),a.segments.map(s=>[...s.points].reverse()).reverse());
  assert.equal(m.outbound.stations,3);assert.equal(m.inbound.stations,3);
  assert.equal(JSON.stringify(r),before);
});
test('overlay retains diverging routes, common station anchor and unconnected fragments',()=>{
  const r={outbound:{stops:[stop('甲站','甲路'),stop('乙站','乙路','左转')]},inbound:{stops:[stop('乙站','乙路'),stop('绕行站','丙路','右转'),stop('其他站','丁路','右转'),stop('断开站','戊路','不明确')]}};
  const m=D.buildOverlay(r);assert.equal(m.exactReverse,false);assert.equal(m.anchored,1);assert.equal(m.unanchored,1);
  const a=m.layers[0].chunk,b=m.layers[1].chunk;
  assert.deepEqual(a.stations[1].point,b.stations[0].point);
  assert.deepEqual(b.segments.map(s=>s.movement),['右转','右转']);
  assert.equal(m.layers[2].chunk.segments.length,0);
  assert.notDeepEqual(m.layers[2].chunk.stations[0].point,b.stations[0].point);
  assert.equal(D.buildOverlay({outbound:{stops:[]},inbound:{stops:[stop('单向站','甲路')]}}).layers.length,1);
  assert.equal(D.buildOverlay({outbound:{stops:[]},inbound:{stops:[]}}).layers.length,0);
});
test('overlay merges repeated visits to the same road and station but not different roads',()=>{
  const m=D.buildOverlay({outbound:{stops:[stop('同名站','甲路'),stop('同名站','甲路','直行')]},inbound:{stops:[stop('同名站','甲路'),stop('同名站','乙路','右转')]}});
  assert.equal(m.anchored,1);assert.equal(m.unanchored,0);
  const a=m.layers[0].chunk,b=m.layers[1].chunk;
  assert.deepEqual(a.stations[0].point,a.stations[1].point);
  assert.deepEqual(a.stations[0].point,b.stations[0].point);
  assert.notDeepEqual(a.stations[0].point,b.stations[1].point);
  assert.ok(a.segments[0].points.some(p=>p.x!==a.stations[0].point.x||p.y!==a.stations[0].point.y));
});
test('all common stations coincide when the return omits or adds stops on the same road',()=>{
  const r={outbound:{stops:[stop('甲','同一路'),stop('乙','同一路','直行'),stop('丙','同一路','直行'),stop('丁','同一路','直行')]},
    inbound:{stops:[stop('丁','同一路'),stop('丙','同一路','直行'),stop('甲','同一路','直行')]}};
  const m=D.buildOverlay(r),a=m.layers[0].chunk,b=m.layers[1].chunk;
  assert.equal(m.exactReverse,false);
  for(const s of b.stations)assert.deepEqual(s.point,a.stations.find(x=>x.name===s.name).point);
  assert.ok(b.segments.every(s=>s.sharedPath));
  assert.ok(b.segments.flatMap(s=>s.points).every(p=>p.y===a.stations[0].point.y));
  assert.deepEqual(b.segments.at(-1).points,[...a.segments[1].points].reverse().concat([a.segments[0].points[0]]) );
});
test('distinct extra stops on the same shared path stay distinct without shifting shared stations',()=>{
  const r={outbound:{stops:[stop('甲','同一路'),stop('仅去程','同一路','直行'),stop('乙','同一路','直行')]},inbound:{stops:[stop('乙','同一路'),stop('仅回程','同一路','直行'),stop('甲','同一路','直行')]}};
  const m=D.buildOverlay(r),a=m.layers[0].chunk,b=m.layers[1].chunk;
  assert.deepEqual(a.stations[0].point,b.stations[2].point);assert.deepEqual(a.stations[2].point,b.stations[0].point);
  assert.notDeepEqual(a.stations[1].point,b.stations[1].point);assert.equal(a.stations[1].point.y,b.stations[1].point.y);
  assert.ok(b.segments.every(x=>x.sharedPath));
});
test('a partial reverse shares a multi-road path, and a detour reconnects to all shared stations',()=>{
  const a=[stop('甲','甲路'),stop('中间站','甲路','直行'),{...stop('乙','丙路','右转'),via:[{road:'乙路',movement:'左转'}]},stop('丙','丙路','直行'),stop('丁','丁路','右转')];
  const b=[stop('丁','丁路'),stop('绕行站','绕行路','左转'),stop('丙','丙路','右转'),stop('乙','丙路','直行'),{...stop('甲','甲路','右转'),via:[{road:'乙路',movement:'左转'}]}];
  const r={outbound:{stops:a},inbound:{stops:b}},before=JSON.stringify(r),m=D.buildOverlay(r),out=m.layers[0].chunk,back=m.layers[1].chunk;
  for(const s of back.stations.filter(s=>s.name!=='绕行站'))assert.deepEqual(s.point,out.stations.find(x=>x.name===s.name).point);
  assert.ok(back.segments.filter(s=>s.stationIndex>=4).every(s=>s.sharedPath));
  assert.ok(back.segments.filter(s=>s.stationIndex<4).every(s=>!s.sharedPath));
  assert.equal(JSON.stringify(r),before);
  for(const s of back.stations){const seg=back.segments.filter(x=>x.stationIndex===s.index).at(-1);if(seg)assert.deepEqual(seg.points.at(-1),s.point)}
});
test('unknown movement keeps a gap while the identical station still shares a position',()=>{
  const m=D.buildOverlay({outbound:{stops:[stop('甲','甲路'),stop('乙','甲路','直行')]},inbound:{stops:[stop('乙','甲路'),stop('甲','甲路','')]}});
  assert.equal(m.layers.length,3);
  assert.equal(m.layers[1].chunk.segments.length,0);
  assert.equal(m.layers[2].chunk.segments.length,0);
  assert.deepEqual(m.layers[2].chunk.stations[0].point,m.layers[0].chunk.stations[0].point);
});
test('return lane offset preserves shared right-angle corners and the reverse arrow',()=>{
  const points=[{x:0,y:0},{x:100,y:0},{x:100,y:100}];
  assert.deepEqual(D.offsetPolyline(points,10),[{x:0,y:10},{x:90,y:10},{x:90,y:100}]);
  assert.deepEqual(D.offsetPolyline([...points].reverse(),10),[{x:110,y:100},{x:110,y:-10},{x:0,y:-10}]);
});

test('historical route copies keep existing station data, version identity and old format',()=>{
  const original={...route('a','6路',{heading:'',stops:[stop('旧站','甲路'),stop('老终点','乙路','左转')]}),period:'2018年版'};
  const draft=C.copyVersion(original);
  assert.equal(draft.familyId,'a');assert.equal(draft.id,'');assert.equal(draft.period,'');
  draft.outbound.stops[0].station='新站';draft.id='b';draft.period='改道后';
  const next=C.validateRoute(draft);
  assert.equal(original.outbound.stops[0].station,'旧站');
  assert.equal(C.versionGroup(next),C.versionGroup(original));
  assert.deepEqual(C.validateProject({...proj(original,next)}).routes,[original,next]);
  assert.deepEqual(C.selectVersions([original,next]),[next]);
  assert.deepEqual(C.selectVersions([original,next],'2018年版'),[original]);
  assert.deepEqual(C.selectVersions([original,next],'不存在'),[]);
  assert.equal(C.periodLabel(route('c','9路',{heading:'',stops:[stop('甲','甲路')]})),'未标注时期');
});
test('station audio resolves by historical stop name and reuses common prompt clips in custom order',()=>{
  const A=require('../announcement.js');
  const template=[{kind:'prompt',label:'下一站'},{kind:'station'},{kind:'prompt',label:'请下车'}];
  const a=A.resolveTemplate(template,'旧站'),b=A.resolveTemplate(template,'新站');
  assert.deepEqual(a.map(x=>x.label),['下一站','旧站','请下车']);
  assert.equal(a[0].key,b[0].key);assert.equal(a[2].key,b[2].key);assert.notEqual(a[1].key,b[1].key);
  assert.deepEqual(A.stationList({outbound:{stops:[stop('甲','甲路'),C.emptyRow(),stop('乙','乙路')]}},'outbound').map(s=>s.index),[1,3]);
  assert.deepEqual(A.validateTemplate([]),[]);assert.deepEqual(A.resolveTemplate([],'甲站'),[]);assert.throws(()=>A.validateTemplate([{kind:'prompt',label:''}]),/无效/);
});

test('company classification preserves legacy data, independent same-number routes and operator transfers',()=>{
  const old=route('a','1',{heading:'',stops:[stop('甲站','甲路')]});
  const a={...old,company:'甲公司',period:'旧版'},b={...old,id:'b',company:'乙公司',period:'旧版'};
  assert.equal(C.companyLabel(old),'未标注公司');
  assert.equal(C.sameRouteIdentity(a,b),false);
  assert.equal(C.sameRouteIdentity(a,{...a,id:'other'}),true);
  assert.equal(C.copyVersion(a).company,'甲公司');
  const moved=C.validateRoute({...C.copyVersion(a),id:'c',company:'乙公司',period:'新版'});
  assert.equal(C.versionGroup(moved),C.versionGroup(a));
  assert.deepEqual(C.filterCompanies([a,b,moved],'甲公司'),[a]);
  assert.deepEqual(C.selectVersions([a,b,moved]),[moved,b]);
  assert.deepEqual(C.groupCompanies([a,b,old,moved]).map(g=>[g.label,g.routes.length]),[['甲公司',1],['乙公司',2],['未标注公司',1]]);
  assert.deepEqual(C.validateProject(proj(a,b,moved)).routes,[a,b,moved]);
  assert.equal(D.buildNetworkSchematic([a,b]).routes[0].company,'甲公司');
});

test('renumbered or rerouted history remains in its explicit lineage despite completely changed metadata',()=>{
  const original={...route('original','1',{heading:'',stops:[stop('旧首站','旧路'),stop('旧终点','旧路','直行')]}),company:'甲公司',period:'原线路'};
  const next=C.copyVersion(original);
  Object.assign(next,{id:'renumbered',number:'101',start:'新始发',end:'新终点',company:'乙公司',period:'改道版'});
  next.outbound.stops=[stop('新始发','新路'),stop('新终点','新路','直行')];
  const saved=C.validateRoute(next);
  assert.equal(C.sameRouteIdentity(original,saved),false);
  assert.equal(C.versionGroup(original),C.versionGroup(saved));
  assert.deepEqual(C.selectVersions([original,saved]),[saved]);
  assert.deepEqual(C.selectVersions([original,saved],'原线路'),[original]);
  assert.equal(original.number,'1');assert.equal(original.outbound.stops[0].station,'旧首站');
  assert.deepEqual(C.validateProject(proj(original,saved)).routes,[original,saved]);
});

test('announcement scopes isolate operator and era independently and preserve legacy keys',()=>{
  const A=require('../announcement.js');
  const a=A.scopeForRoute({company:'甲公司',period:'2018年版',number:'9'});
  const b=A.scopeForRoute({company:'甲公司',period:'2024年版',number:'9'});
  const c=A.scopeForRoute({company:'乙公司',period:'2018年版',number:'9'});
  assert.equal(a,A.scopeForRoute({company:' 甲公司 ',period:'2018年版',number:'19'}));
  assert.equal(A.scopeForRoute({}), '');
  assert.equal(A.scopeLabel(a),'甲公司 · 2018年版');
  assert.equal(A.scopeLabel(''),'通用素材（旧版）');
  assert.equal(A.validScope(a),a);assert.equal(A.validScope(''),'');
  assert.throws(()=>A.validScope('["",""]'),/格式/);
  assert.throws(()=>A.validScope('invalid'),/格式/);
  assert.equal(A.key('station','旧站'),JSON.stringify(['station','旧站']));
  for(const kind of ['station','prompt']){
    assert.equal(new Set(['',a,b,c].map(s=>A.key(kind,'同名',s))).size,4);
  }
  const order=[{kind:'station'},{kind:'prompt',label:'同名'}];
  const fragments=A.resolveTemplate(order,'同名',a);
  assert.deepEqual(fragments.map(f=>f.key),[A.key('station','同名',a),A.key('prompt','同名',a)]);
  assert.notEqual(fragments[0].key,A.resolveTemplate(order,'同名',b)[0].key);
});

test('multilingual route identities, distinct language recordings and exact shared reuse',()=>{
  const A=require('../announcement.js');
  const base={company:'甲公司',period:'2020年版',id:'r1',number:'1'};
  const other={...base,id:'r2',number:'2'};
  const s=A.routeScopeForRoute(base),t=A.routeScopeForRoute(other),shared=A.scopeForRoute(base);
  assert.notEqual(s,t);
  assert.equal(A.validScope(s),s);
  assert.equal(A.routeScopeForRoute({...base,number:'11',period:'新版'}),s);
  assert.equal(A.routeScopeForRoute({...base,id:''}),shared);
  assert.notEqual(A.routeScopeForRoute(other),A.scopeForRoute(other));
  const order=['zh','teo','en'].flatMap(lang=>[{kind:'station',lang},{kind:'prompt',label:'提示语',lang}]);
  assert.deepEqual(order.map(p=>p.lang),['zh','zh','teo','teo','en','en']);
  assert.throws(()=>A.validateTemplate([{kind:'station',lang:'unknown'}]),/语种/);
  const parts=A.resolveTemplate(order,'同名站',s);
  assert.equal(new Set(parts.map(p=>p.key)).size,6);
  assert.equal(new Set(['zh','teo','en',''].map(l=>A.key('station','同名站',s,l))).size,4);
  const legacy={key:A.key('station','同名站',shared)},common={key:A.key('station','同名站',shared,'zh')},own={key:parts[0].key};
  const assets=new Map([[legacy.key,legacy],[common.key,common]]);
  assert.equal(A.partAsset(parts[0],s,shared,assets),common);
  assert.equal(A.partAsset(parts[2],s,shared,assets),undefined);
  assert.equal(A.partAsset(parts[0],s,A.scopeForRoute({...base,period:'2024年版'}),assets),undefined);
  assets.set(own.key,own);assert.equal(A.partAsset(parts[0],s,shared,assets),own);
  assert.equal(A.partAsset(A.resolveTemplate(order,'同名站',t)[0],t,shared,assets),common);
});

test('cross-operator borrowing is explicit, filtered, ordered and direct without altering originals',()=>{
  const A=require('../announcement.js');
  const target=A.routeScopeForRoute({id:'borrower',company:'乙公交',period:'2024'});
  const shared=A.scopeForRoute({company:'乙公交',period:'2024'});
  const first=A.scopeForRoute({company:'甲公交',period:'2020'});
  const second=A.routeScopeForRoute({id:'source2',company:'丙公交',period:'2017'});
  const parts=A.resolveTemplate(['zh','teo','en'].flatMap(lang=>[{kind:'station',lang},{kind:'prompt',label:'提示语',lang}]),'同站',target);
  const asset=(kind,label,s,lang)=>({key:A.key(kind,label,s,lang),scope:s});
  const a=asset('station','同站',first,'zh'),b=asset('station','同站',second,'zh');
  const t=asset('station','同站',first,'teo'),p=asset('prompt','提示语',first,'zh');
  const old=asset('station','同站',first,''),local=asset('station','同站',target,'zh'),common=asset('station','同站',shared,'zh');
  const m=new Map([a,b,t,p,old].map(x=>[x.key,x]));
  const rules=A.validateBorrowRules([{source:first,kind:'station',lang:'zh'},{source:second,kind:'all',lang:'all'}],target);
  assert.equal(A.partAsset(parts[0],target,shared,m),undefined);
  assert.equal(A.partAsset(parts[0],target,shared,m,rules),a);
  assert.equal(A.partAsset(parts[0],target,shared,m,[...rules].reverse()),b);
  assert.equal(A.partAsset(parts[1],target,shared,m,rules),undefined);
  assert.equal(A.partAsset(parts[2],target,shared,m,rules),undefined);
  assert.equal(A.partAsset(parts[0],target,shared,new Map([[old.key,old]]),rules),undefined);
  m.set(common.key,common);assert.equal(A.partAsset(parts[0],target,shared,m,rules),common);
  m.set(local.key,local);assert.equal(A.partAsset(parts[0],target,shared,m,rules),local);
  assert.throws(()=>A.validateBorrowRules([{source:target,kind:'all',lang:'all'}],target),/无效/);
  assert.throws(()=>A.validateBorrowRules([rules[0],rules[0]],target),/已添加/);
  assert.throws(()=>A.validateBorrowRules([{source:first,kind:'all',lang:'unknown'}],target),/无效/);
  assert.equal(A.partAsset(parts[0],target,shared,new Map([[b.key,b]]),[rules[0]]),undefined);
});

test('independent named-format scopes retain stable base route and reuse only their own common recordings',()=>{
  const A=require('../announcement.js');
  const base=A.routeScopeForRoute({id:'r',company:'甲公司',period:'2020'});
  const shared=A.scopeForRoute({company:'甲公司',period:'2020'});
  const f1=A.formatScope('r','f1'),f2=A.formatScope('r','f2');
  assert.notEqual(f1,f2);assert.equal(A.baseScope(f1),base);assert.equal(A.routeScopeId(f2),'r');
  assert.equal(A.validScope(f1),f1);assert.equal(A.formatId(f1),'f1');assert.equal(A.formatId(base),'');
  assert.equal(A.validateFormatName('  旧车版  '),'旧车版');
  assert.throws(()=>A.validateFormatName(' '),/名称/);
  assert.equal(A.validateDefaultFormat(base,f1),f1);
  assert.equal(A.validateDefaultFormat(base,base),base);
  assert.throws(()=>A.validateDefaultFormat(base,A.formatScope('another','f1')),/关联/);
  const order=['zh','teo','en'].flatMap(lang=>[{kind:'station',lang},{kind:'prompt',label:'提示语',lang}]),p=A.resolveTemplate(order,'同站',f1)[0];
  const a={key:A.key('station','同站',base,'zh')},b={key:A.key('station','同站',shared,'zh')},c={key:p.key},d={key:A.key('station','同站',f2,'zh')};
  const assets=new Map([[b.key,b],[d.key,d]]);
  assert.equal(A.partAsset(p,f1,shared,assets),b);
  assets.set(a.key,a);assert.equal(A.partAsset(p,f1,shared,assets),a);
  assets.set(c.key,c);assert.equal(A.partAsset(p,f1,shared,assets),c);
  const p2=A.resolveTemplate(order,'同站',f2)[0];
  assert.equal(A.partAsset(p2,f2,shared,assets),d);
  assets.delete(d.key);assert.equal(A.partAsset(p2,f2,shared,assets),a);
  const m=new Map([[d.key,d]]);
  assert.equal(A.partAsset(p,f1,shared,m),undefined);
});

test('GitHub data sync checks parent before committing, stores binary blobs separately and refuses force updates',async()=>{
  const S=require('../repo-sync.js');
  const sha=(c)=>c.repeat(40);
  const head=sha('a'),baseTree=sha('b'),newTree=sha('c'),newHead=sha('d');
  let files=new Map([['README.md',sha('e')]]),newFiles,updated=false;
  const blobs=new Map(),calls=[];
  const api=async(path,method='GET',body)=>{
    calls.push([path,method,body]);
    if(path==='/git/ref/heads/bus-data')return {object:{sha:updated?newHead:head}};
    if(path==='/git/commits/'+head)return {tree:{sha:baseTree}};
    if(path==='/git/trees/'+baseTree+'?recursive=1')return {tree:[...files].map(([path,sha])=>({path,sha,type:'blob'})),truncated:false};
    if(path==='/git/blobs'&&method==='POST'){
      const bytes=Buffer.from(body.content,'base64'),id=await S.gitSha(new Blob([bytes]));blobs.set(id,bytes);return {sha:id};
    }
    if(path==='/git/trees'&&method==='POST'){
      assert.equal(body.base_tree,baseTree);newFiles=new Map(files);
      for(const f of body.tree){if(f.sha===null)newFiles.delete(f.path);else newFiles.set(f.path,f.sha)}
      return {sha:newTree};
    }
    if(path==='/git/trees/'+newTree+'?recursive=1')return {tree:[...newFiles].map(([path,sha])=>({path,sha,type:'blob'})),truncated:false};
    if(path==='/git/commits'&&method==='POST'){assert.deepEqual(body.parents,[head]);assert.equal(body.tree,newTree);return {sha:newHead}}
    if(path==='/git/refs/heads/bus-data'&&method==='PATCH'){assert.equal(body.force,false);assert.equal(body.sha,newHead);updated=true;return {object:{sha:newHead}}}
    if(path.startsWith('/git/blobs/')){const b=blobs.get(path.slice(11));return {encoding:'base64',size:b.length,content:b.toString('base64')}}
    throw Error(path);
  };
  const routeData={format:C.FORMAT,version:1,routes:[]},audio={settings:[['template',[{kind:'station'}]]],clips:[{key:'x',kind:'station',label:'甲站',filename:'甲.wav',blob:new Blob([new Uint8Array([1,2,3])])},{key:'y',kind:'station',label:'乙站',filename:'乙.wav',blob:new Blob([new Uint8Array([1,2,3])])}]};
  const remote=await S.remoteState(api);
  await assert.rejects(()=>S.pushSnapshot(api,remote,sha('f'),routeData,audio),/仓库已有新版本/);
  const result=await S.pushSnapshot(api,remote,head,routeData,audio);assert.equal(result.head,newHead);
  assert.equal([...newFiles.keys()].filter(path=>path.startsWith('data/audio/')).length,1);
  assert.ok(newFiles.has('README.md'));
  const restored=await S.pullSnapshot(api,{head:newHead,tree:newTree,files:newFiles,has:true});
  assert.deepEqual(restored.routes,routeData);assert.equal(restored.audio.clips.length,2);
  assert.deepEqual([...new Uint8Array(await restored.audio.clips[0].blob.arrayBuffer())],[1,2,3]);
  assert.equal((await S.pushSnapshot(api,{head:newHead,tree:newTree,files:newFiles,has:true},newHead,routeData,audio)).changed,false);
});

function assertDistinctMarkers(chunks){
  const found=new Map();
  for(const chunk of chunks)for(const s of chunk.stations){
    const key=JSON.stringify([s.name,s.road]);
    if(found.has(key))assert.deepEqual(s.point,found.get(key));
    else found.set(key,s.point);
    const leg=chunk.segments.filter(x=>x.stationIndex===s.index).at(-1);
    if(leg)assert.deepEqual(leg.points.at(-1),s.point);
  }
  const points=[...found.values()];
  for(let i=0;i<points.length;i++)for(let j=0;j<i;j++)
    assert.ok(Math.hypot(points[i].x-points[j].x,points[i].y-points[j].y)>=45.999,'distinct stations must not overlap');
}
test('network separates coincident stations with different names or roads, even from one shared origin',()=>{
  const create=(id,name,road)=>route(id,id,{heading:'',stops:[stop('共同起点','甲路'),stop(name,road,'直行')]});
  const routes=[create('a','终点','甲路'),create('b','终点','乙路'),create('c','另一站','甲路')];
  const snapshot=JSON.stringify(routes),network=D.buildNetworkSchematic(routes),group=network.components[0];
  assert.equal(group.stations.length,4);
  assert.equal(group.stations.find(s=>s.name==='共同起点').refs.length,3);
  assertDistinctMarkers(group.layers.map(l=>l.chunk));
  assert.ok(group.edges.every(e=>e.lanes.length===1),'unverified centerlines cannot become shared corridors');
  assert.equal(JSON.stringify(routes),snapshot);
});
test('overlay and network distinguish different traversed roads between the same two shared stops',()=>{
  const a=[stop('共同甲','甲路'),stop('仅去程','甲路','直行'),stop('共同乙','甲路','直行')];
  const b=[stop('共同乙','甲路'),stop('仅回程','支路','直行'),stop('共同甲','甲路','直行')];
  const r=route('a','1',{heading:'',stops:a},{heading:'',stops:b}),overlay=D.buildOverlay(r);
  assert.equal(overlay.exactReverse,false);
  assertDistinctMarkers(overlay.layers.map(l=>l.chunk));
  assert.ok(overlay.layers[1].chunk.segments.every(s=>!s.sharedPath));
  const group=D.buildNetworkSchematic([r]).components[0];
  assertDistinctMarkers(group.layers.map(l=>l.chunk));
  assert.ok(group.edges.every(e=>e.lanes.every(l=>l.directions.length===1)),'different roads cannot share a two-way centerline');
});
test('a same-name stop on a different road never becomes the same marker in either diagram',()=>{
  const r=route('a','1',{heading:'',stops:[stop('共同甲','甲路'),stop('同名','甲路','直行'),stop('共同乙','甲路','直行')]},
    {heading:'',stops:[stop('共同乙','甲路'),stop('同名','乙路','直行'),stop('共同甲','甲路','直行')]});
  assertDistinctMarkers(D.buildOverlay(r).layers.map(l=>l.chunk));
  const c=D.buildNetworkSchematic([r]).components[0];
  assert.equal(c.stations.filter(s=>s.name==='同名').length,2);
  assertDistinctMarkers(c.layers.map(l=>l.chunk));
  for(let rotation=0;rotation<4;rotation++){
    const group=D.layoutNetworkSchematic([c],rotation).groups[0];
    const [a,b]=group.stations.filter(s=>s.name==='同名');
    assert.ok(Math.hypot(a.point.x-b.point.x,a.point.y-b.point.y)>=45.999);
  }
});
test('repeat stops within a single direction share only their own identity without changing rows',()=>{
  const direction={heading:'',stops:[stop('共同甲','甲路'),stop('乙','乙路','右转'),stop('共同甲','甲路','左转'),stop('共同甲','另一条路','直行')]};
  const before=JSON.stringify(direction),m=D.buildSingleRoute(direction);
  assertDistinctMarkers(m.chunks);
  assert.equal(m.records.length,4);
  assert.equal(JSON.stringify(direction),before);
});

function checkRoadLabels(edges,labels){
  const distance=(p,a,b)=>{const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy)};
  for(const l of labels.filter(l=>!l.isolated)){
    assert.ok(l.candidates.length);
    for(const c of l.candidates)assert.ok(edges.some(e=>e.road===l.road&&distance(c.point,e.a,e.b)<1e-6),'road label anchor must be on its own road: '+l.road);
  }
}
test('individual edges retain the previous road before each turn and straight road-name change',()=>{
  const stops=[stop('甲站','甲路'),{...stop('丁站','丁路','直行'),via:[{road:'乙路',movement:'左转'},{road:'丙路',movement:'右转'}]}];
  const raw=D.buildRoute({stops}).chunks[0];
  assert.deepEqual(raw.segments.map(s=>s.edgeRoads),[['甲路','乙路'],['乙路','丙路'],['丙路','丁路']]);
  const r=route('a','1',{heading:'',stops},{heading:'',stops:C.reverseStopList(stops).stops}),m=D.buildOverlay(r);
  assert.equal(m.exactReverse,true);
  assert.deepEqual(m.layers[1].chunk.segments.map(s=>s.edgeRoads),m.layers[0].chunk.segments.map(s=>s.edgeRoads.slice().reverse()).reverse());
  const c=D.buildNetworkSchematic([r]).components[0];
  assert.equal(c.edges.length,6);
  assert.ok(c.edges.every(e=>e.lanes[0].directions.length===2&&e.lanes[0].refs.every(ref=>ref.road===e.road)));
  assert.deepEqual(new Set(c.labels.map(l=>l.road)),new Set(['甲路','乙路','丙路','丁路']));
  checkRoadLabels(c.edges,c.labels);
  for(let turns=0;turns<4;turns++){
    const g=D.layoutNetworkSchematic([c],turns).groups[0];checkRoadLabels(g.edges,g.labels);
  }
});
test('shared spans with extra stations match road boundaries rather than total path length',()=>{
  const out=[stop('甲','甲路'),stop('去程加站','甲路','直行'),stop('乙','乙路','左转')];
  const back=[stop('乙','乙路'),stop('回程加站','乙路','直行'),stop('甲','甲路','右转')];
  const r=route('a','1',{heading:'',stops:out},{heading:'',stops:back});
  const m=D.buildOverlay(r),a=m.layers[0].chunk,b=m.layers[1].chunk;
  assert.ok(b.segments.every(s=>s.sharedPath));
  assert.equal(b.segments[0].edgeRoads.at(-1),'乙路');
  assert.equal(b.segments.at(-1).edgeRoads.at(-1),'甲路');
  const prior=new Map(a.segments.flatMap(s=>s.corridorIds.map((id,i)=>[id,s.edgeRoads[i]])));
  for(const s of b.segments)for(let i=0;i<s.corridorIds.length;i++)assert.equal(s.edgeRoads[i],prior.get(s.corridorIds[i]));
  const edges=D.networkCorridors(m.layers.map(l=>({...l,routeId:'a'})));
  assert.ok(edges.every(e=>e.lanes[0].directions.length===2));
  checkRoadLabels(edges,D.roadLabels(edges,a.stations.concat(b.stations)));
});
test('collision detours preserve road identity and disconnected same-name roads retain their own labels',()=>{
  const a=route('a','1',{heading:'',stops:[stop('共同甲','甲路'),stop('共同乙','甲路','直行')]});
  const b=route('b','2',{heading:'',stops:[stop('共同甲','甲路'),stop('共同乙','甲路','直行')].map((s,i)=>i?{...s,via:[{road:'支路',movement:'直行'}]}:s)});
  const c=D.buildNetworkSchematic([a,b]).components[0];
  assert.ok(c.layers.flatMap(l=>l.chunk.segments).every(s=>s.edgeRoads.length===s.points.length-1));
  assert.ok(c.edges.some(e=>e.road==='支路'));
  assert.ok(c.labels.some(l=>l.road==='支路'&&!l.isolated));
  assert.ok(c.edges.every(e=>e.lanes.every(l=>l.refs.every(ref=>ref.road===e.road))));
  checkRoadLabels(c.edges,c.labels);
  const segments=[{road:'同名路',a:{x:0,y:0},b:{x:100,y:0}},{road:'同名路',a:{x:0,y:60},b:{x:100,y:60}}];
  assert.equal(D.roadLabels(segments).length,2);
});

test('multi-route grid shares verified road approaches without merging differently named terminal platforms',()=>{
  const first=[stop('西端','西路'),stop('共站甲','主路','左转'),stop('共站乙','主路','直行'),{...stop('总站（1）','站场路','右转'),via:[{road:'站东路',movement:'左转'}]}];
  const second=[stop('北端','北路'),stop('共站甲','主路','右转'),stop('共站乙','主路','直行'),{...stop('总站','站场路','左转'),via:[{road:'站西路',movement:'右转'}]}];
  const back1=C.reverseStopList(first).stops,back2=C.reverseStopList(second).stops;
  back1[0].station='总站';back2[0].station='总站（2）';
  const a=route('a','2',{heading:'',stops:first},{heading:'',stops:back1}),b=route('b','4',{heading:'',stops:second},{heading:'',stops:back2});
  const before=JSON.stringify([a,b]),c=D.buildNetworkSchematic([a,b]).components[0];
  assert.equal(c.grid,true);
  assertDistinctMarkers(c.layers.map(l=>l.chunk));
  assert.equal(c.stations.filter(s=>s.road==='站场路').length,3);
  assert.equal(new Set(c.stations.find(s=>s.name==='总站').refs.map(r=>r.routeId)).size,2);
  assert.ok(c.edges.some(e=>e.road==='主路'&&e.lanes.length===2));
  for(const [id,road] of [['a','站东路'],['b','站西路']]){
    assert.ok(c.edges.some(e=>e.road===road&&e.lanes.some(l=>l.routeId===id&&l.directions.length===2)),road+' must use the same verified two-way corridor');
  }
  for(const l of c.layers)for(const s of l.chunk.segments){
    assert.equal(s.edgeRoads.length,s.points.length-1);
    assert.equal(s.edgeRoads.at(-1),s.road);
  }
  assert.ok(c.edges.every(e=>e.lanes.every(l=>l.refs.every(ref=>ref.road===e.road))));
  assert.ok(c.edges.every(e=>Math.abs(e.a.x-e.b.x)<1e-6||Math.abs(e.a.y-e.b.y)<1e-6||Math.hypot(e.a.x-e.b.x,e.a.y-e.b.y)<120));
  checkRoadLabels(c.edges,c.labels);
  assert.equal(JSON.stringify([a,b]),before);
  const overlay=D.buildOverlay(a);
  assertDistinctMarkers(overlay.layers.map(l=>l.chunk));
  const overlayEdges=D.networkCorridors(overlay.layers.map(l=>({...l,routeId:'a'})));
  assert.ok(overlayEdges.some(e=>e.road==='站东路'&&e.lanes.some(l=>l.directions.length===2)));
});
test('historical list can be stored with missing roads and explicit omissions, without guessing connections',()=>{
  const D=require('../diagram.js');
  const r=route('hist','52',{heading:'',stops:[stop('A','甲路'),stop('B',''),{...stop('C','乙路','直行'),gapBefore:true},stop('D','乙路','直行')]});
  r.sourceNote='原文有省略';
  const saved=C.validateProject(proj(r)).routes[0];
  assert.equal(saved.sourceNote,r.sourceNote);
  assert.equal(saved.outbound.stops[2].gapBefore,true);
  const m=D.buildRoute(saved.outbound);
  assert.equal(m.stations,4);
  assert.equal(m.incomplete,1);
  assert.equal(m.chunks.length,2);
  assert.equal(m.chunks.flatMap(c=>c.segments).length,1);
  assert.equal(C.analyze(proj(saved)).relations.length,0);
  const reverse=C.reverseStopList(saved.outbound.stops).stops;
  assert.equal(reverse[2].gapBefore,true);
  assert.equal(reverse[1].gapBefore,undefined);
});

test('one-way service derives from complete direction lists, not road geometry',()=>{
  const D=require('../diagram.js'),r=route('one-way','1',{heading:'',stops:[stop('甲','甲路'),stop('仅去','甲路'),stop('同名','甲路'),stop('乙','乙路')]},{heading:'',stops:[stop('乙','乙路'),stop('仅回','丙路'),stop('同名','乙路'),stop('甲','甲路')]});
  let m=D.stopServices(r);
  assert.deepEqual(m.outbound.slice(1),['both','outbound-only','unknown','both']);
  assert.deepEqual(m.inbound.slice(1),['both','inbound-only','unknown','both']);
  r.inbound.stops[2].road='';
  m=D.stopServices(r);assert.equal(m.outbound[3],'unknown');assert.equal(m.inbound[3],'unknown');assert.equal(m.outbound[2],'unknown');assert.equal(m.inbound[2],'unknown');
  r.inbound.stops[2].road='乙路';
  r.inbound.stops[1].gapBefore=true;
  assert.equal(D.stopServices(r).outbound[2],'unknown');assert.equal(D.stopServices(r).inbound[2],'unknown');
  delete r.inbound.stops[1].gapBefore;
  r.sourceNote='回程原文标注5站，实际列出4站。';
  assert.equal(D.stopServices(r).outbound[2],'unknown');
  assert.equal(D.stopServices(r).inbound[2],'unknown');
  delete r.sourceNote;r.inbound.stops=[];
  assert.equal(D.stopServices(r).outbound[2],'unknown');
});

test('a terminal approach shares only overlapping street sections and preserves exactly the recorded two left turns',()=>{
  const D=require('../diagram.js');
  const out=[stop('外马路西','外马路'),{...stop('西堤','至平路','左转'),via:[
    {road:'海滨路',movement:'右转'},{road:'至平路',movement:'右转'},{road:'至平路',movement:'左转'}]}];
  const back=[stop('西堤','至平路'),{...stop('外马路西','外马路','左转'),via:[{road:'海滨路',movement:'左转'}]}];
  const r=route('shantou1','1',{heading:'',stops:out},{heading:'',stops:back}),before=JSON.stringify(r);
  const model=D.buildOverlay(r),a=model.layers.find(l=>l.direction==='outbound').chunk,b=model.layers.find(l=>l.direction==='inbound').chunk;
  assert.equal(model.exactReverse,false);
  function directions(chunk){
    const dirs=[];
    for(const s of chunk.segments)for(let i=1;i<s.points.length;i++){
      const p=s.points[i-1],q=s.points[i],dx=q.x-p.x,dy=q.y-p.y;
      assert.ok(Math.abs(dx)<1e-6||Math.abs(dy)<1e-6,'no invented diagonal');
      const dir=Math.abs(dx)>=Math.abs(dy)?[Math.sign(dx),0]:[0,Math.sign(dy)];
      if(!dirs.length||dirs.at(-1).some((v,i)=>v!==dir[i]))dirs.push(dir);
    }
    return dirs;
  }
  function check(layers,edges){
    const outgoing=layers.find(l=>l.direction==='outbound').chunk,returning=layers.find(l=>l.direction==='inbound').chunk;
    const d=directions(returning),o=directions(outgoing);
    assert.equal(d.length,3,'two left turns, no extra bends or U-turn');
    for(let i=1;i<d.length;i++)assert.equal(d[i-1][0]*d[i][1]-d[i-1][1]*d[i][0],-1,'left turn');
    assert.deepEqual(o.at(-1),d[0],'continue from terminal without reversing travel direction');
    for(const road of ['海滨路','外马路'])assert.ok(edges.some(e=>e.road===road&&e.lanes[0].directions.length===2),road+' must share its overlap');
    assert.ok(edges.some(e=>e.road==='海滨路'&&e.lanes[0].directions.length===1),'the extension is separate');
    assert.ok(edges.filter(e=>e.road==='至平路').every(e=>e.lanes[0].directions.length===1),'the different terminal approaches must not be copied');
  }
  check(model.layers,D.networkCorridors(model.layers.map(l=>({...l,routeId:r.id}))));
  const net=D.buildNetworkSchematic([r]);check(net.components[0].layers,net.components[0].edges);
  assert.equal(JSON.stringify(r),before);
  // A genuinely different road, cross-road turn, or contradictory recorded
  // same-road bend must not be treated as the same corridor.
  for(const wrong of [
    [{road:'支路',movement:'左转'}],
    [{road:'海滨路',movement:'右转'}],
    [{road:'至平路',movement:'左转'},{road:'海滨路',movement:'左转'}],
  ]){
    const changed=JSON.parse(before);changed.inbound.stops[1].via=wrong;
    assert.ok(D.buildOverlay(changed).layers[1].chunk.segments.every(s=>!s.sharedPath));
  }
  const other=route('x','2',{heading:'',stops:back});
  const both=D.buildNetworkSchematic([route('a','1',{heading:'',stops:out}),other]);
  assert.ok(both.components[0].edges.every(e=>e.lanes.length===1));
});

test('route 2 terminal loop shares Minzu Road and keeps Shengping Road as a right-angle bend',()=>{
  const out=[stop('公园头','中山路'),stop('金凤坛','中山路','直行'),{...stop('小公园','国平路','右转'),via:[
    {road:'民族路',movement:'左转'},{road:'升平路',movement:'左转'},{road:'外马路',movement:'右转'}]}];
  const back=[stop('小公园','国平路'),{...stop('金凤坛','中山路','右转'),via:[
    {road:'升平路',movement:'右转'},{road:'民族路',movement:'左转'}]},stop('公园头','中山路','直行')];
  const r=route('shantou2','2',{heading:'',stops:out},{heading:'',stops:back}),before=JSON.stringify(r);
  const overlay=D.buildOverlay(r),network=D.buildNetworkSchematic([r]).components[0];
  for(const model of [overlay,network]){
    assertDistinctMarkers(model.layers.map(l=>l.chunk));
    const departure=model.layers.find(l=>l.direction==='inbound').chunk.segments.filter(s=>s.stationIndex===2);
    const arriving=model.layers.find(l=>l.direction==='outbound').chunk.segments.at(-1);
    const edges=model.edges||D.networkCorridors(model.layers.map(l=>({...l,routeId:r.id})));
    const vec=(p,q)=>[Math.sign(Math.abs(q.x-p.x)<1e-6?0:q.x-p.x),Math.sign(Math.abs(q.y-p.y)<1e-6?0:q.y-p.y)];
    const travel=[];
    for(const s of departure)for(let i=1;i<s.points.length;i++){
      const [p,q]=[s.points[i-1],s.points[i]],dir=vec(p,q),road=s.edgeRoads[i-1];
      assert.ok(dir[0]===0||dir[1]===0,'no invented diagonal');
      if(!travel.length||travel.at(-1).road!==road||travel.at(-1).dir.some((v,j)=>v!==dir[j]))travel.push({road,dir});
    }
    assert.deepEqual(travel.map(x=>x.road),['国平路','升平路','升平路','民族路','中山路']);
    assert.deepEqual(travel[0].dir,vec(arriving.points.at(-2),arriving.points.at(-1)),'continue without turning around');
    assert.deepEqual(travel.slice(1).map((x,i)=>travel[i].dir[0]*x.dir[1]-travel[i].dir[1]*x.dir[0]),[1,1,-1,1]);
    assert.ok(edges.filter(e=>e.road==='民族路').every(e=>e.lanes[0].directions.length===2),'the entire common road must overlap');
    assert.ok(edges.some(e=>e.road==='民族路'));
    assert.ok(edges.filter(e=>e.road==='外马路').every(e=>e.lanes[0].directions.length===1),'outbound-only road stays separate');
    assert.ok(edges.filter(e=>e.road==='升平路').every(e=>e.lanes[0].directions.length===1));
  }
  assert.equal(JSON.stringify(r),before);
  const different=route('another','3',{heading:'',stops:back});
  const other=D.buildNetworkSchematic([route('out','2',{heading:'',stops:out}),different]).components[0];
  assert.ok(other.edges.filter(e=>e.road==='民族路').every(e=>e.lanes.length===1),'same name alone does not prove shared roads');
});

test('any row may be the official start without deleting pre-route stops or changing travel steps',()=>{
  const initial=[stop('矢崎（班次进入）',''),stop('万吉工业区','工业路'),stop('龟桥北路','龟桥北路','右转')];
  const before=JSON.stringify(initial),marked=C.setStartStop(initial,1);
  assert.equal(C.startStopIndex(initial),0);
  assert.equal(C.startStopIndex(marked),1);
  assert.equal(marked[1].isStart,true);
  assert.equal(JSON.stringify(initial),before);
  assert.deepEqual(marked.map(({isStart,...s})=>s),initial);
  const edited=C.withStopSteps(marked[1],[{road:'工业路',movement:''}]);assert.equal(edited.isStart,true);
  const inserted=C.insertStop(marked,0);assert.equal(C.startStopIndex(inserted),2);
  assert.equal(C.startStopIndex(C.setStartStop(marked,0)),0);
  assert.ok(C.reverseStopList(marked).stops.every(s=>!s.isStart));
  const r=route('start-flex','3',{heading:'',stops:marked});
  assert.equal(r.outbound.stops[1].isStart,true);
  assert.deepEqual(C.validateProject(JSON.parse(JSON.stringify(proj(r)))).routes[0],r);
  assert.equal(C.copyVersion(r).outbound.stops[1].isStart,true);
  const model=D.buildSingleRoute(r.outbound);
  assert.equal(model.records.length,3);
  assert.equal(model.records[1].isStart,true);
  assert.deepEqual(model.records[1].steps,[]);
  assert.equal(model.chunks.length,1);
  assert.equal(model.chunks[0].stations[0].name,'万吉工业区');
  assert.equal(model.chunks[0].stations[0].isStart,true);
  assert.equal(model.chunks[0].segments.length,1);
  assert.ok(!C.analyze(proj(r)).pending.some(p=>p.station==='万吉工业区'));
  const A=require('../announcement.js');
  assert.equal(A.stationList(r,'outbound').findIndex(s=>s.isStart),1);
  assert.deepEqual(A.stationList(r,'outbound').map(s=>s.name),initial.map(s=>s.station));
  const conflict={...r,outbound:{...r.outbound,stops:marked.map(s=>({...s,isStart:true}))}};
  assert.throws(()=>C.validateRoute(conflict),/只能设置一个正式首站/);
});
test('formal start keeps known preceding connections but does not invent unrecorded ones',()=>{
  const rows=C.setStartStop([stop('前置站','甲路'),stop('首站','乙路','左转'),stop('终站','乙路','直行')],1);
  const r=route('start-connected','3',{heading:'',stops:rows}),m=D.buildSingleRoute(r.outbound);
  assert.equal(m.chunks.length,1);
  assert.equal(m.chunks[0].segments.length,2);
  assert.ok(m.chunks[0].stations[1].isStart);
  const unconnected=rows.map((s,i)=>i===1?{...s,movement:''}:s),m2=D.buildSingleRoute({stops:unconnected});
  assert.equal(m2.chunks.length,2);
  assert.equal(m2.chunks[1].stations[0].name,'首站');
  assert.equal(m2.chunks[1].segments.length,1);
  const overlay=D.buildOverlay(r);
  assert.ok(overlay.layers[0].chunk.stations[1].isStart);
  const group=D.buildNetworkSchematic([r]).components[0];
  assert.ok(group.stations.find(s=>s.name==='首站').refs[0].isStart);
});

test('formal terminus can precede an optional final stop, with independent reversible endpoint flags',()=>{
  const original=[stop('外马路西','外马路'),stop('万吉工业区','工业路','右转'),stop('矢崎（班次进入）','')];
  const marked=C.setEndStop(original,1);
  assert.equal(C.endStopIndex(original),2);
  assert.equal(C.endStopIndex(marked),1);
  assert.equal(marked[1].isEnd,true);
  assert.equal(marked[2].station,'矢崎（班次进入）');
  assert.deepEqual(marked.map(({isEnd,...x})=>x),original);
  assert.equal(C.withStopSteps(marked[1],C.stopSteps(marked[1])).isEnd,true);
  assert.equal(C.endStopIndex(C.insertStop(marked,0)),2);
  const reverse=C.reverseStopList(marked).stops;
  assert.equal(C.startStopIndex(reverse),1);
  assert.equal(reverse[1].station,'万吉工业区');
  assert.equal(reverse[1].isStart,true);
  assert.throws(()=>C.setStartStop(marked,2),/不能位于终点站之后/);
  const r=route('end-flex','3',{heading:'',stops:marked});
  assert.equal(C.validateProject(JSON.parse(JSON.stringify(proj(r)))).routes[0].outbound.stops[1].isEnd,true);
  const m=D.buildSingleRoute(r.outbound);
  assert.equal(m.records.length,3);
  assert.ok(m.records[1].isEnd);
  assert.equal(m.chunks[0].stations.length,2);
  assert.ok(m.chunks[0].stations[1].isEnd);
  assert.ok(D.buildOverlay(r).layers[0].chunk.stations[1].isEnd);
  const net=D.buildNetworkSchematic([r]);assert.ok(net.components[0].stations.find(s=>s.name==='万吉工业区').refs[0].isEnd);
  const A=require('../announcement.js'),list=A.stationList(r,'outbound');
  assert.equal(A.formalEndIndex(list),1);
  assert.equal(list.length,3);
  assert.ok(list[1].isEnd);
  assert.equal(A.formalEndIndex(A.stationList({outbound:{stops:original}},'outbound')),2);
  assert.throws(()=>C.validateRoute({...r,outbound:{heading:'',stops:marked.map((s,i)=>i===2?{...s,isStart:true}:s)}}),/正式首站不能位于终点站之后/);
});

test('reverse supplement keeps distinct target stations, original filled fields and explicit termini',()=>{
  const src=[stop('甲','甲路'),{...stop('乙','乙路','右转'),via:[{road:'中间路',movement:'左转'}]},stop('丙','丙路','直行'),stop('丁','丁路','左转')];
  const dst=[{...stop('丁','',''),isStart:true},stop('另一个站','另一路','右转'),stop('丙','',''),stop('乙','',''),{...stop('甲','',''),isEnd:true}];
  const before=JSON.stringify(dst),sourceBefore=JSON.stringify(src),result=C.supplementReverseStops(src,dst);
  assert.equal(JSON.stringify(dst),before);assert.equal(JSON.stringify(src),sourceBefore);
  assert.deepEqual(result.stops.map(s=>s.station),dst.map(s=>s.station));
  assert.equal(result.stops[0].road,'');assert.deepEqual(result.stops[1],dst[1]);
  assert.equal(result.stops[2].road,'丙路');assert.equal(result.stops[3].road,'乙路');assert.equal(result.stops[3].movement,'直行');
  assert.deepEqual(result.stops[4].via,[{road:'中间路',movement:'左转'}]);assert.equal(result.stops[4].movement,'右转');
  assert.equal(result.stops[0].isStart,true);assert.equal(result.stops[4].isEnd,true);
  const conflict=[stop('乙','不同道路'),stop('甲','','')];
  assert.deepEqual(C.supplementReverseStops(src,conflict).stops,conflict);
  const blank=[stop('乙','',''),C.emptyRow(),stop('甲','','')];
  assert.deepEqual(C.supplementReverseStops(src,blank).stops,blank);
  const repeat=[stop('乙','',''),stop('甲','',''),stop('乙','',''),stop('甲','','')];
  assert.deepEqual(C.supplementReverseStops(src,repeat).stops,repeat);
});
test('blank templates and two manual categories with validated directional station bindings',()=>{
  const A=require('../announcement.js'),base=A.routeScopeForRoute({id:'r'}),format=A.formatScope('r','user-created');
  assert.deepEqual(A.validateTemplate([]),[]);assert.deepEqual(A.resolveTemplate([],'甲站',base),[]);
  assert.equal(A.validateFormatKind('standard'),'standard');assert.equal(A.validateFormatKind('special'),'special');
  assert.throws(()=>A.validateFormatKind('preset'));
  const row={direction:'outbound',index:2,name:'甲站',format};
  assert.deepEqual(A.validateSpecialBindings([row],base),[row]);
  assert.throws(()=>A.validateSpecialBindings([row,row],base));
  assert.throws(()=>A.validateSpecialBindings([{...row,format:A.formatScope('another','x')}],base));
  const snapshot={clips:[],settings:[['formatName:'+format,'自行创建'],['formatKind:'+format,'special'],['template:'+format,[]],['specialBindings:'+base,[row]]]};
  assert.equal(A.validateSyncSnapshot(snapshot),snapshot);
});

test('virtual announcement points have independent manual/automatic show and play flags, without modifying real stops',()=>{
  const A=require('../announcement.js'),base=A.routeScopeForRoute({id:'r'}),format=A.formatScope('r','reminder');
  const a={id:'v1',direction:'outbound',index:1,anchorName:'甲站',side:'after',name:'提醒甲',format,manualShow:true,manualPlay:false,autoShow:false,autoPlay:true};
  const b={...a,id:'v2',index:2,anchorName:'乙站',side:'before',name:'提醒乙',manualShow:false,manualPlay:false,autoShow:true,autoPlay:false};
  const c={...a,id:'v3',direction:'inbound'},stops=[{index:1,name:'甲站',isStart:true},{index:2,name:'乙站',isEnd:true},{index:3,name:'丙站'}],original=JSON.stringify(stops);
  const rows=A.validateVirtualStops([a,b,c],base);
  assert.deepEqual(rows,[a,b,c]);assert.equal(A.validateFormatKind('reminder'),'reminder');
  const manual=A.buildPlaybackSequence(stops,rows,'outbound',false);
  assert.deepEqual(manual.map(s=>s.name),['甲站','提醒甲','乙站','丙站']);
  assert.equal(manual[1].playable,false);assert.equal(manual[1].visible,true);
  const auto=A.buildPlaybackSequence(stops,rows,'outbound',true);
  assert.deepEqual(auto.map(s=>s.name),['甲站','提醒甲','提醒乙','乙站','丙站']);
  assert.equal(auto[1].visible,false);assert.equal(auto[1].playable,true);assert.equal(auto[2].playable,false);assert.equal(A.formalEndIndex(auto),3);
  assert.deepEqual(A.buildPlaybackSequence(stops,rows,'outbound',false,false).map(s=>s.name),['甲站','乙站','丙站']);
  assert.deepEqual(A.buildPlaybackSequence(stops,rows,'outbound',true,false).map(s=>s.name),['甲站','提醒甲','乙站','丙站']);
  const tail={...a,id:'tail',index:2,anchorName:'乙站',side:'after'},head={...a,id:'head',side:'before'};
  const end=A.buildPlaybackSequence(stops,[head,tail],'outbound',true);
  assert.equal(A.startPlaybackIndex(end),0);assert.equal(A.formalEndIndex(end),3);
  assert.deepEqual(A.buildPlaybackSequence(stops,[{...a,anchorName:'改名前'}],'outbound',true),stops);
  assert.equal(JSON.stringify(stops),original);
  assert.throws(()=>A.validateVirtualStops([a,a],base));
  assert.throws(()=>A.validateVirtualStops([{...a,autoShow:'yes'}],base));
  assert.throws(()=>A.validateVirtualStops([{...a,format:A.formatScope('other','bad')}],base));
  assert.equal(A.virtualTemplateAllowed('reminder',[{kind:'prompt',label:'提醒'}]),true);
  assert.equal(A.virtualTemplateAllowed('reminder',[{kind:'station'}]),false);
  const snapshot={clips:[],settings:[['formatName:'+format,'转弯提醒'],['formatKind:'+format,'reminder'],['template:'+format,[{kind:'prompt',label:'提醒'}]],['virtualStops:'+base,[a,b,c]]]};
  assert.equal(A.validateSyncSnapshot(snapshot),snapshot);assert.throws(()=>A.validateSyncSnapshot({clips:[],settings:[['virtualStops:'+base,[a]]]}),/模板/);
});

test('corroborated adjacent Shanzhang Road stops align existing corridors without filling missing movements',()=>{
  // Reduced historical network: routes 37 and 53 each record the same
  // adjacent stops, but have no recorded movement between them.
  const data=[
    ["1","inbound",[
      ["外马路西","外马路","左转",{"via":[{"road":"海滨路","movement":"左转"}]}],
      ["新华","外马路","直行"],
      ["市政府","外马路","直行"],
      ["新兴路","外马路","直行"],
      ["东征纪念馆","外马路","直行"],
      ["中心医院","汕樟路","左转"],
      ["华侨大厦","长平路","右转"],
      ["体育学校","长平路","直行"],
      ["东厦南路口(长平路)","长平路","直行"],
      ["梅园","长平路","直行"],
      ["菊园","长平路","直行"],
      ["金环路中","金环南路","左转"],
      ["龙湖宾馆(金环路)","金环南路","直行"],
      ["海棠园","金环南路","直行"]
    ]],
    ["2","inbound",[
      ["春梅里","中山路","直行"],
      ["汕头中旅","汕樟路","左转"]
    ]],
    ["3","outbound",[
      ["万吉工业区","海河路","",{"isStart":true}],
      ["龟桥北路","兴安路","左转"],
      ["超声集团","龙江路","左转"],
      ["泰山路北","泰山北路","右转"],
      ["火车货站","泰山北路","直行"],
      ["水果市场","泰山北路","直行"],
      ["洋滨","汕樟路","右转"],
      ["龙祥(下蓬)","汕樟北路","直行"],
      ["下蓬中学","嵩山北路","左转"],
      ["东厦北路口","嵩山北路","直行"],
      ["英华外语学校","嵩山北路","直行"],
      ["夏桂埔","嵩山北路","直行"],
      ["嵩山路中","嵩山北路","直行"],
      ["中电商城","黄河路","右转"],
      ["亚洲花园","黄河路","直行"],
      ["高新电脑中心","黄河路","直行"],
      ["黄河路西","黄河路","直行"],
      ["海棠园","金环南路","左转"],
      ["玫瑰园","金湖路","右转"],
      ["芙蓉园","金湖路","直行"],
      ["金平区人民医院","东厦南路","左转"],
      ["东厦中学","东厦南路","直行"],
      ["汕大附一医院","东厦南路","直行"],
      ["飞厦西(东厦路)","东厦南路","直行"],
      ["金新路口(中山东路)","中山中路","右转"],
      ["陵海招待所","中山中路","直行"],
      ["汕头一中","中山中路","直行"],
      ["春梅里","中山路","直行"],
      ["花园里","中山路","直行"],
      ["公园头","中山路","直行"],
      ["金凤坛","中山路","直行"]
    ]],
    ["3","inbound",[
      ["外马路西","外马路",""],
      ["金凤坛","中山路","右转",{"via":[{"road":"升平路","movement":"左转"},{"road":"民族路","movement":"右转"}]}],
      ["公园头","中山路","直行"]
    ]],
    ["37","outbound",[
      ["中心医院","汕樟路",""],
      ["汕头中旅","汕樟路",""]
    ]],
    ["53","inbound",[
      ["中心医院","汕樟路","左转"],
      ["汕头中旅","汕樟路",""]
    ]],
  ],byId=new Map();
  for(const [id,dir,rows] of data){
    if(!byId.has(id))byId.set(id,{id,number:id,outbound:{stops:[]},inbound:{stops:[]}});
    byId.get(id)[dir].stops=rows.map(([station,road,movement,extra])=>({...stop(station,road,movement),...extra}));
  }
  const routes=[...byId.values()],before=JSON.stringify(routes);
  function inspect(input){
    const model=D.buildNetworkSchematic(input),c=model.components.find(g=>g.stations.some(s=>s.name==='中心医院'));
    assert.equal(c.grid,true);
    const a=c.stations.find(s=>s.name==='中心医院'),b=c.stations.find(s=>s.name==='汕头中旅');
    assert.ok(a&&b);return {c,a,b};
  }
  const {c,a,b}=inspect(routes);
  assert.equal(a.point.x,b.point.x);
  assert.notEqual(a.point.y,b.point.y);
  assert.notEqual(c.stations.find(s=>s.name==='洋滨').point.x,a.point.x,'remote same-name road must not be forced onto this corridor');
  assert.ok(c.edges.some(e=>e.road==='汕樟路'&&e.a.x===a.point.x&&e.b.x===a.point.x&&e.lanes.some(l=>l.routeId==='1')&&e.lanes.some(l=>l.routeId==='2')),'actual overlapping edges must share their corridor, not merely align stations');
  assert.ok(c.layers.filter(l=>['37','53'].includes(l.routeId)).every(l=>l.chunk.segments.length===0),'unknown movements remain undrawn');
  assertDistinctMarkers(c.layers.map(l=>l.chunk));
  checkRoadLabels(c.edges,c.labels);
  assert.equal(JSON.stringify(routes),before);
  // Do not infer a common axis from a single record, an explicit gap,
  // or records that actually indicate a bend.
  for(const variant of ['one','gap','bend']){
    let rows=JSON.parse(before),witness=rows.find(r=>r.id==='37').outbound.stops[1];
    if(variant==='one')rows=rows.filter(r=>r.id!=='37');
    if(variant==='gap')witness.gapBefore=true;
    if(variant==='bend')witness.movement='左转';
    const result=inspect(rows);
    assert.notEqual(result.a.point.x,result.b.point.x,variant);
  }
});

test('route 3 terminal loop shares Minzu and continues through Wai Ma Road West without a U-turn',()=>{
  const outbound=[stop('公园头','中山路'),stop('金凤坛','中山路','直行'),{...stop('总工会','南海路','直行'),via:[
    {road:'民族路',movement:'左转'},{road:'升平路',movement:'左转'}]},stop('南海横路','南海横路','右转'),stop('外马路西','外马路','右转')];
  const inbound=[stop('外马路西','外马路'),{...stop('金凤坛','中山路','右转'),via:[
    {road:'升平路',movement:'左转'},{road:'民族路',movement:'右转'}]},stop('公园头','中山路','直行')];
  const r=route('shantou3','3',{heading:'',stops:outbound},{heading:'',stops:inbound}),before=JSON.stringify(r);
  const overlay=D.buildOverlay(r),net=D.buildNetworkSchematic([r]).components[0];
  for(const model of [overlay,net]){
    assertDistinctMarkers(model.layers.map(l=>l.chunk));
    const out=model.layers.find(l=>l.direction==='outbound').chunk,back=model.layers.find(l=>l.direction==='inbound').chunk;
    assert.deepEqual(out.stations.map(s=>s.name),outbound.map(s=>s.station));
    assert.deepEqual(back.stations.map(s=>s.name),inbound.map(s=>s.station));
    assert.deepEqual(back.segments.filter(s=>s.stationIndex===2).map(s=>[s.road,s.delta]),[['升平路',-1],['民族路',1],['中山路',1]]);
    const edgeList=model.edges||D.networkCorridors(model.layers.map(l=>({...l,routeId:r.id})));
    const minzu=edgeList.filter(e=>e.road==='民族路'),shengping=edgeList.filter(e=>e.road==='升平路');
    assert.ok(minzu.length&&minzu.every(e=>e.lanes[0].directions.length===2),'all Minzu Road uses one centerline');
    assert.ok(shengping.length&&shengping.every(e=>e.lanes[0].directions.length===2),'ALL Shengping is shared; the separate curve is entirely Wai Ma');
    const flatten=segments=>segments.flatMap(s=>s.points.slice(1).map((q,i)=>({a:s.points[i],b:q,road:s.edgeRoads[i],dx:q.x-s.points[i].x,dy:q.y-s.points[i].y})));
    const v=e=>[Math.abs(e.dx)<1e-6?0:Math.sign(e.dx),Math.abs(e.dy)<1e-6?0:Math.sign(e.dy)];
    const same=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)<1e-6;
    const outEdges=flatten(out.segments.filter(s=>s.stationIndex>out.stations.find(s=>s.name==='金凤坛').index));
    const backEdges=flatten(back.segments.filter(s=>s.stationIndex===2));
    const changes=edges=>edges.slice(1).flatMap((e,i)=>e.road===edges[i].road?[]:[[edges[i].road,e.road,v(edges[i])[0]*v(e)[1]-v(edges[i])[1]*v(e)[0]]]);
    assert.deepEqual(changes(outEdges),[['中山路','民族路',-1],['民族路','升平路',-1],['升平路','南海路',0],['南海路','南海横路',1],['南海横路','外马路',1]],'preserve all outbound road changes');
    assert.deepEqual(changes(backEdges),[['外马路','升平路',-1],['升平路','民族路',1],['民族路','中山路',1]],'preserve all return road changes');
    assert.ok(outEdges.filter(e=>e.road!=='外马路').every(e=>Math.abs(e.dx)<1e-6||Math.abs(e.dy)<1e-6),'only Wai Ma Road is curved');
    const sameRoadBends=outEdges.slice(1).flatMap((e,i)=>e.road===outEdges[i].road&&String(v(e))!==String(v(outEdges[i]))?[e.road]:[]);
    assert.ok(sameRoadBends.length&&sameRoadBends.every(road=>road==='外马路'),'curve starts on Wai Ma before the terminal');
    const enter=outEdges.filter(e=>e.road==='外马路'),exit=backEdges.filter(e=>e.road==='外马路'),wai=enter.concat(exit),curve=wai.filter(e=>Math.abs(e.dx)>1e-6&&Math.abs(e.dy)>1e-6);
    assert.ok(back.verifiedWestCurve&&curve.length>=20,'both directions use the one smooth curve');
    const isDiagonal=e=>Math.abs(e.dx)>1e-6&&Math.abs(e.dy)>1e-6;
    assert.ok(isDiagonal(enter.at(-1))&&isDiagonal(exit[0]),'terminal is inside the arc, not on a straight extension');
    const angle=e=>Math.atan2(e.dy,e.dx);
    const quarter=wai.slice(1).map((e,i)=>Math.atan2(Math.sin(angle(e)-angle(wai[i])),Math.cos(angle(e)-angle(wai[i]))));
    assert.ok(quarter.every(a=>a>=-1e-6&&a<Math.PI/6),'including across the terminal, the curve bends progressively and never reverses');
    assert.ok(Math.abs(quarter.reduce((a,b)=>a+b,0)-Math.PI/2)<1e-6,'Wai Ma curves through exactly 90 degrees');
    assert.ok(Math.abs(quarter[enter.length-1])<Math.PI/12,'station has matching arrival/departure tangents');
    assert.ok(Math.abs(wai[0].dx)<1e-6||Math.abs(wai[0].dy)<1e-6,'short straight approach starts at the right-angle crossroad');
    const length=edges=>edges.reduce((sum,e)=>sum+Math.hypot(e.dx,e.dy),0);
    assert.ok(length([wai[0]])<.18*length(wai),'start straight is short');
    const ratio=length(enter)/length(wai);
    assert.ok(ratio>.30&&ratio<.5,'station just before the middle of the complete road');
    const boundary=outEdges.find(e=>e.road==='南海路').a;
    assert.ok(same(wai.at(-1).b,boundary),'the curved Wai Ma exit joins precisely at the Shengping/Nanhai road-name boundary');
    assert.ok(same(outEdges.at(-1).b,backEdges[0].a),'one terminal station on the same physical road');
    assert.ok(edgeList.filter(e=>['南海路','南海横路'].includes(e.road)).every(e=>e.lanes[0].directions.length===1));
    for(const st of out.stations.slice(-3)){
      assert.ok(edgeList.some(e=>e.road===st.road&&[e.a,e.b].some(p=>same(p,st.point))),'station must be on its recorded road');
    }
    if(model===overlay){
      for(const key of ['outbound','inbound']){
        assert.deepEqual(D.buildSingleRoute(r[key],r,key).chunks,overlay.layers.filter(l=>l.direction===key).map(l=>l.chunk),'single-direction view uses the same layout');
      }
    }
    checkRoadLabels(edgeList,D.roadLabels(edgeList));
  }
  assert.equal(JSON.stringify(r),before,'drawing must not edit recorded stops or movements');
  const separate=D.buildNetworkSchematic([route('a','3',{heading:'',stops:outbound}),route('b','4',{heading:'',stops:inbound})]);
  assert.ok(separate.components[0].edges.filter(e=>['升平路','民族路'].includes(e.road)).every(e=>e.lanes.length===1),'a different service is not proof of a terminal loop');
});

test('Wai Ma Road West through-running survives the multi-route grid with shared station anchors',()=>{
  const rows=items=>({heading:'',stops:items.map(([station,road,movement='',via=[]])=>({...stop(station,road,movement),...(via.length?{via:via.map(([road,movement])=>({road,movement}))}:{})}))});
  const zhong=['春梅里','花园里','公园头','金凤坛'].map(s=>[s,'中山路','直行']);
  const older=['陵海招待所','汕头一中'].map(s=>[s,'中山中路','直行']);
  const r1=route('1','1',rows([
    ...['东征纪念馆','新兴路','市政府','新华','外马路西'].map(s=>[s,'外马路','直行']),
    ['西堤','至平路','左转',[['海滨路','右转'],['至平路','右转'],['至平路','左转']]]]),
    rows([['西堤','至平路'],['外马路西','外马路','左转',[['海滨路','左转']]],...['新华','市政府','新兴路','东征纪念馆'].map(s=>[s,'外马路','直行'])]));
  const r2=route('2','2',rows([['汕头中旅','汕樟路'],['春梅里','中山路','右转'],...zhong.slice(1),
    ['小公园','国平路','右转',[['民族路','左转'],['升平路','左转'],['外马路','右转']]]]),
    rows([['小公园','国平路'],['金凤坛','中山路','右转',[['升平路','右转'],['民族路','左转']]],...zhong.slice(0,-1).reverse(),['汕头中旅','汕樟路','左转']]));
  const r3=route('3','3',rows([...older,...zhong,
    ['总工会','南海路','直行',[['民族路','左转'],['升平路','左转']]],['南海横路','南海横路','右转'],['外马路西','外马路','右转']]),
    rows([['外马路西','外马路'],['金凤坛','中山路','右转',[['升平路','左转'],['民族路','右转']]],...zhong.slice(0,-1).reverse(),older[1]]));
  const before=JSON.stringify([r1,r2,r3]),model=D.buildNetworkSchematic([r1,r2,r3]),c=model.components.find(c=>c.stations.some(s=>s.name==='金凤坛'));
  assert.equal(c.grid,true);
  const out=c.layers.find(l=>l.routeId==='3'&&l.direction==='outbound').chunk,back=c.layers.find(l=>l.routeId==='3'&&l.direction==='inbound').chunk;
  const v=(p,q)=>[Math.sign(Math.abs(q.x-p.x)<1e-6?0:q.x-p.x),Math.sign(Math.abs(q.y-p.y)<1e-6?0:q.y-p.y)];
  const a=out.segments.at(-1).points,b=back.segments[0].points;
  assert.deepEqual(v(a.at(-2),a.at(-1)),v(b[0],b[1]));
  const minzu=c.edges.filter(e=>e.road==='民族路'&&e.lanes.some(l=>l.routeId==='3'));
  assert.ok(minzu.length&&minzu.every(e=>e.lanes.find(l=>l.routeId==='3').directions.length===2));
  assert.equal(c.stations.filter(s=>s.name==='外马路西').length,1);
  assert.equal(c.stations.filter(s=>s.name==='金凤坛').length,1);
  assert.equal(JSON.stringify([r1,r2,r3]),before);
});

test('verified Wai Ma approach is reused across routes without completing missing connections',()=>{
  const outbound=[stop('公园头','中山路'),stop('金凤坛','中山路','直行'),{...stop('总工会','南海路','直行'),via:[
    {road:'民族路',movement:'左转'},{road:'升平路',movement:'左转'}]},stop('南海横路','南海横路','右转'),stop('外马路西','外马路','右转')];
  const inbound=[stop('外马路西','外马路'),{...stop('金凤坛','中山路','右转'),via:[
    {road:'升平路',movement:'左转'},{road:'民族路',movement:'右转'}]},stop('公园头','中山路','直行')];
  const ref=route('3','3',{heading:'',stops:outbound},{heading:'',stops:inbound});
  const forward=route('23','23',{heading:'',stops:[stop('南海横路','南海横路')]},{heading:'',stops:[stop('南海横路','南海横路'),stop('外马路西','外马路','右转'),stop('总工会','南海路','')]});
  const reverse=route('R','R',{heading:'',stops:[stop('外马路西','外马路'),stop('南海横路','南海横路','左转')]});
  const wrong=route('W','W',{heading:'',stops:[stop('南海横路','南海横路'),stop('外马路西','外马路','左转')]});
  const unknown=route('U','U',{heading:'',stops:[stop('南海横路','南海横路'),stop('外马路西','外马路','')]});
  const before=JSON.stringify([ref,forward,reverse,wrong,unknown]);
  const model=D.buildOverlay(ref),refLeg=model.layers.find(l=>l.direction==='outbound').chunk.segments.at(-1);
  const sameProfile=(seg,source,rev=false)=>{
    const points=rev?source.points.slice().reverse():source.points,roads=rev?source.edgeRoads.slice().reverse():source.edgeRoads;
    assert.deepEqual(seg.edgeRoads,roads);
    assert.ok([0,1,2,3].some(k=>points.map(p=>D.rotatePoint({x:p.x-points[0].x,y:p.y-points[0].y},k)).every((p,i)=>Math.hypot(p.x-(seg.points[i].x-seg.points[0].x),p.y-(seg.points[i].y-seg.points[0].y))<1e-6)),'use the same physical curve, up to rotation and translation');
  };
  for(const [r,key,rev] of [[forward,'inbound',false],[reverse,'outbound',true]]){
    const standalone=D.buildSingleRoute(r[key],r,key);
    sameProfile(standalone.chunks.find(c=>c.segments.length).segments[0],refLeg,rev);
    const overlay=D.buildOverlay(r);
    sameProfile(overlay.layers.find(l=>l.direction===key&&l.chunk.segments.length).chunk.segments[0],refLeg,rev);
    const singleNet=D.buildNetworkSchematic([r]).components.find(c=>c.layers.some(l=>l.chunk.segments.length));
    sameProfile(singleNet.layers.find(l=>l.chunk.segments.length).chunk.segments[0],refLeg,rev);
  }
  assert.equal(D.buildOverlay(forward).inbound.gaps,1,'unknown onward movement stays disconnected');
  assert.ok(D.buildOverlay(forward).layers.filter(l=>l.direction==='inbound').some(l=>l.chunk.stations.length===1&&l.chunk.stations[0].name==='总工会'));
  assert.equal(D.buildOverlay(wrong).layers[0].chunk.segments[0].points.length,3,'do not copy incompatible turns');
  assert.ok(D.buildOverlay(unknown).layers.every(l=>!l.chunk.segments.length),'do not invent a missing movement');
  const c=D.buildNetworkSchematic([forward,reverse,ref]).components.find(c=>c.routeIds.includes('3')&&c.routeIds.includes('23'));
  const s=c.layers.find(l=>l.routeId==='3'&&l.direction==='outbound').chunk.segments.at(-1);
  for(const [id,rev] of [['23',false],['R',true]]){
    const seg=c.layers.find(l=>l.routeId===id&&l.chunk.segments.length).chunk.segments[0];
    assert.deepEqual(seg.points,rev?s.points.slice().reverse():s.points);
    assert.deepEqual(seg.corridorIds,rev?s.corridorIds.slice().reverse():s.corridorIds);
  }
  assert.ok(c.edges.filter(e=>e.road==='外马路'&&e.lanes.some(l=>l.routeId==='3')).some(e=>e.lanes.some(l=>l.routeId==='23')&&e.lanes.some(l=>l.routeId==='R')));
  assert.equal(JSON.stringify([ref,forward,reverse,wrong,unknown]),before);
});

// Direction label metadata must survive saved snapshots and leave the original keys intact.
test('dual-end departures, dual loops and provisional directions are preserved',()=>{
  const C=require('../core.js'),D=require('../diagram.js');
  const r={...C.blankRoute(),id:'dispatch-test',number:'9',start:'花园宾馆',end:'总工会',dispatchMode:'bidirectional',inboundProvisional:true,outbound:{heading:'',stops:[{station:'花园宾馆',road:'衡山路',movement:''},{station:'仅甲方向的站',road:'衡山路',movement:'直行'},{station:'总工会',road:'南海路',movement:'左转'}]},inbound:{heading:'',stops:[{station:'总工会',road:'南海路',movement:''},{station:'花园宾馆',road:'衡山路',movement:'右转'}]}};
  const saved=C.validateRoute(r);assert.equal(saved.dispatchMode,'bidirectional');assert.equal(saved.inboundProvisional,true);assert.equal(C.directionLabel(saved,'outbound'),'往总工会方向');assert.equal(C.directionLabel(saved,'inbound'),'往花园宾馆方向');assert.equal(C.directionShort(saved,'inbound'),'B');assert.equal(D.stopServices(saved).outbound[2],'unknown');delete saved.inboundProvisional;assert.equal(D.stopServices(saved).outbound[2],'outbound-only');saved.dispatchMode='dual-loop';assert.equal(C.directionLabel(saved,'outbound'),'往总工会方向');assert.equal(C.directionLabel(saved,'inbound'),'往花园宾馆方向');assert.equal(C.directionLabel({},'inbound'),'回程');assert.equal(C.validateRoute(C.copyVersion(saved),{draft:true}).dispatchMode,'dual-loop');
});

test('Aotou schematic separates G15 and X053, marks only interior non-turn crossings, and preserves both directions',()=>{
  const D=require('../diagram.js');
  const out=[
    stop('中泰运动场北(泰山路)','泰山南路'),
    {...stop('澳头','南滨路','右转'),via:[{road:'G15',movement:'直行'},{road:'西澳路',movement:'右转'}]},
    stop('澳头村','澳头路','右转'),
    {...stop('华能电厂','北山湾路','右转'),via:[{road:'X053',movement:'右转'},{road:'X053',movement:'左转'}]},
    stop('汕头迎宾花园','北山湾路','直行')
  ];
  const r=route('aotou','8',{heading:'',stops:out},{heading:'',stops:C.reverseStopList(out).stops});
  const before=JSON.stringify(r),model=D.buildOverlay(r);
  assert.equal(model.exactReverse,true);
  for(const l of model.layers)assert.equal(l.chunk.aotouProfile,true);
  const a=model.layers[0].chunk;
  const edges=D.networkCorridors(model.layers.map(l=>({...l,routeId:r.id})));
  const local=edges.filter(e=>['G15','泰山南路'].includes(e.road));
  const bay=edges.filter(e=>['X053','北山湾路'].includes(e.road));
  assert.ok(local.length&&bay.length);
  for(const e of local)for(const f of bay){
    // The exact recorded corridor must not share endpoints or centerline.
    const near=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y)<1e-6;
    assert.ok(![e.a,e.b].some(p=>[f.a,f.b].some(q=>near(p,q))));
    if(e.a.y===e.b.y&&f.a.y===f.b.y)assert.ok(Math.abs(e.a.y-f.a.y)>=90);
  }
  const check=edges=>{
    const crossings=D.aotouCrossings(edges,[r.id]);
    assert.ok(crossings.some(c=>c.under==='G15'&&c.over==='澳头路'));
    assert.deepEqual(D.aotouCrossings(edges,[]),[]);
  };
  check(edges);
  for(const key of ['outbound','inbound']){
    const chunk=D.buildSingleRoute(r[key],r,key).chunks[0];
    assert.equal(chunk.aotouProfile,true);
    check(D.networkCorridors([{chunk,routeId:r.id,direction:key}]));
  }
  const net=D.buildNetworkSchematic([r]);check(net.components[0].edges);
  assert.equal(JSON.stringify(r),before);
  const changed=JSON.parse(before);changed.outbound.stops[3].via[1].movement='右转';
  assert.equal(D.buildRoute(changed.outbound).chunks[0].aotouProfile,undefined);
});

test('Xidi circuit shares Shangping and Wai Ma completely in both services without copying the distinct return detour',()=>{
  const D=require('../diagram.js');
  const terminal=()=>stop('西堤','至平路');
  const approach=()=>stop('外马路西','外马路');
  const going={...terminal(),movement:'左转',via:[
    {road:'商平路',movement:'右转'},{road:'至平路',movement:'左转'},{road:'至平路',movement:'右转'}
  ]};
  const back={...approach(),movement:'左转',via:[
    {road:'海滨路',movement:'左转'},{road:'至平路',movement:'左转'},{road:'商平路',movement:'右转'}
  ]};
  const one=route('xidi-1','1',{heading:'',stops:[stop('新华','外马路'),{...approach(),movement:'直行'},going]},
    {heading:'',stops:[terminal(),back,stop('新华','外马路','直行')]});
  const ten=route('xidi-10','10',{heading:'',stops:[stop('市二医院','外马路'),{...approach(),movement:'直行'},going]},
    {heading:'',stops:[terminal(),back,stop('市二医院','外马路','直行')]});
  const before=JSON.stringify([one,ten]);
  function check(layers,edges,ids){
    const arm=e=>e.lanes.some(l=>l.refs.some(ref=>ids.includes(ref.routeId)&&ref.stationIndex>0));
    const shang=edges.filter(e=>e.road==='商平路'&&arm(e));
    assert.ok(shang.length);
    for(const e of shang){
      assert.equal(e.lanes.length,ids.length);
      for(const l of e.lanes){assert.ok(ids.includes(l.routeId));assert.deepEqual(l.directions,[1,-1]);}
    }
    for(const r of ids){
      const out=layers.find(l=>l.direction==='outbound'&&l.routeId===r).chunk,back=layers.find(l=>l.direction==='inbound'&&l.routeId===r).chunk;
      assert.ok(out.verifiedXidiLoop&&back.verifiedXidiLoop);
      const legs=[out.segments.filter(s=>s.stationIndex===out.stations.at(-1).index),back.segments.filter(s=>s.stationIndex===back.stations[1].index)];
      const local=(ss,road)=>ss.flatMap(s=>s.points.slice(1).flatMap((p,i)=>s.edgeRoads[i]===road?[[s.points[i],p,s.corridorIds[i]]]:[]));
      for(const road of ['外马路','商平路']){
        const a=local(legs[0],road),b=local(legs[1],road).reverse().map(([p,q,id])=>[q,p,id]);
        assert.deepEqual(a,b,road+' centerline must reverse exactly');
      }
      assert.equal(local(legs[0],'海滨路').length,0);assert.ok(local(legs[1],'海滨路').length>0);
      for(const [j,leg] of legs.entries()){
        const dirs=[];for(const s of leg)for(let i=1;i<s.points.length;i++){
          const p=s.points[i-1],q=s.points[i],dx=q.x-p.x,dy=q.y-p.y;
          assert.ok(Math.abs(dx)<1e-7||Math.abs(dy)<1e-7,'no diagonal terminal approach');
          const d=Math.abs(dx)>Math.abs(dy)?[Math.sign(dx),0]:[0,Math.sign(dy)];
          if(!dirs.length||dirs.at(-1).some((v,k)=>v!==d[k]))dirs.push(d);
        }
        assert.equal(dirs.length,5);
        assert.deepEqual(dirs.slice(1).map((d,i)=>dirs[i][0]*d[1]-dirs[i][1]*d[0]),j?[-1,-1,1,-1]:[1,-1,1,-1]);
      }
    }
  }
  for(const r of [one,ten]){
    const m=D.buildOverlay(r),ls=m.layers.map(l=>({...l,routeId:r.id}));check(ls,D.networkCorridors(ls),[r.id]);
    for(const k of ['outbound','inbound'])assert.deepEqual(D.buildSingleRoute(r[k],r,k).chunks,ls.filter(l=>l.direction===k).map(l=>l.chunk));
    const c=D.buildNetworkSchematic([r]).components[0];check(c.layers,c.edges,[r.id]);
  }
  const c=D.buildNetworkSchematic([one,ten]).components[0];check(c.layers,c.edges,[one.id,ten.id]);
  const different=JSON.parse(JSON.stringify(one));different.inbound.stops[1].via[2].movement='左转';
  assert.ok(D.buildOverlay(different).layers.every(l=>!l.chunk.verifiedXidiLoop));
  assert.equal(JSON.stringify([one,ten]),before);
});

// Regression for the recorded 11-route diverging city and Queshi approaches.
test('route 11 shares only the verified bridge/road spans, retains both Wuqiao platforms and draws the Queshi loop without slanting',()=>{
  const D=require('../diagram.js');
  const out=[{"station":"光华路中","road":"光华路","movement":""},{"station":"光华路西","road":"光华路","movement":"直行"},{"station":"乌桥头","road":"同济直路","movement":"直行","via":[{"road":"光华桥","movement":"左转"}]},{"station":"福平路","road":"福平路","movement":"右转","via":[{"road":"同济桥","movement":"直行"},{"road":"同平路","movement":"直行"},{"road":"韩堤路","movement":"左转"}]},{"station":"金凤坛(民族路)","road":"民族路","movement":"右转","via":[{"road":"镇平路","movement":"左转"}]},{"station":"外马路西","road":"外马路","movement":"右转","via":[{"road":"升平路","movement":"左转"}]},{"station":"西堤","road":"至平路","movement":"右转","via":[{"road":"商平路","movement":"右转"},{"road":"至平路","movement":"左转"},{"road":"海滨路","movement":"右转"}]},{"station":"上人家","road":"南滨路","movement":"左转","via":[{"road":"海墘内街","movement":"左转"},{"road":"镇邦路","movement":"左转"},{"road":"西堤路","movement":"右转"},{"road":"永泰路","movement":"左转"},{"road":"礐石大桥","movement":"直行"}]},{"station":"蜈田村","road":"南滨路","movement":"直行"},{"station":"汽车渡口","road":"南滨路","movement":"直行"},{"station":"市三医院","road":"礐石海旁路","movement":"左转","via":[{"road":"礐石海旁路","movement":"右转"}]},{"station":"礐石风景区","road":"礐石海旁路","movement":"直行"},{"station":"轮渡码头","road":"南滨路","movement":"右转","via":[{"road":"礐石渡口路","movement":"左转"}]},{"station":"礐石中专","road":"南滨路","movement":"直行"},{"station":"九宫娘娘(白花尖大庙)","road":"南滨路","movement":"直行"},{"station":"礐石绿道","road":"焰峰路","movement":"右转"}];
  const back=[{"station":"礐石绿道","road":"焰峰路","movement":""},{"station":"九宫娘娘(白花尖大庙)","road":"南滨路","movement":"左转"},{"station":"礐石中专","road":"南滨路","movement":"直行"},{"station":"礐石风景区","road":"礐石海旁路","movement":"右转","via":[{"road":"礐石海旁路","movement":"左转"}]},{"station":"轮渡码头","road":"南滨路","movement":"左转","via":[{"road":"礐石渡口路","movement":"右转"}]},{"station":"汽车渡口","road":"南滨路","movement":"直行"},{"station":"蜈田村","road":"南滨路","movement":"直行"},{"station":"上人家","road":"南滨路","movement":"直行"},{"station":"西堤","road":"至平路","movement":"右转","via":[{"road":"礐石大桥","movement":"右转"},{"road":"安平路","movement":"直行"},{"road":"西堤路","movement":"右转"},{"road":"镇邦路","movement":"左转"},{"road":"海墘内街","movement":"右转"}]},{"station":"外马路西","road":"外马路","movement":"左转","via":[{"road":"海滨路","movement":"左转"},{"road":"至平路","movement":"左转"},{"road":"商平路","movement":"右转"}]},{"station":"金凤坛(环岛西北侧)","road":"镇平路","movement":"左转","via":[{"road":"升平路","movement":"左转"},{"road":"民族路","movement":"右转"}]},{"station":"乌桥头","road":"同平路","movement":"右转"},{"station":"光华路西","road":"光华路","movement":"右转","via":[{"road":"同济桥","movement":"直行"},{"road":"同济直路","movement":"直行"},{"road":"光华桥","movement":"直行"}]},{"station":"光华路中","road":"光华路","movement":"直行"}];
  const r=route('route11-test','11',{heading:'',stops:out},{heading:'',stops:back}),before=JSON.stringify(r);
  const check=(layers,edges,stations)=>{
    const a=layers.find(l=>l.direction==='outbound').chunk,b=layers.find(l=>l.direction==='inbound').chunk;
    assert.ok(a.verifiedRoute11&&b.verifiedRoute11);
    const routeEdges=edges.filter(e=>e.lanes.some(l=>l.routeId===r.id));
    for(const road of ['光华桥','同济直路','同济桥','民族路','升平路','礐石渡口路','礐石大桥','西堤路','镇邦路','海墘内街']){
      const matches=routeEdges.filter(e=>e.road===road);assert.ok(matches.length,road);
      assert.ok(matches.every(e=>e.lanes.some(l=>l.routeId===r.id&&new Set(l.refs.map(x=>x.direction)).size===2)),road+' should share its actual centerline');
    }
    for(const e of routeEdges.filter(e=>e.road==='礐石渡口路'))assert.equal(e.lanes.find(l=>l.routeId===r.id).directions.length,1,'both buses travel toward the ferry on the same road');
    for(const [road,k] of [['永泰路','outbound'],['安平路','inbound'],['韩堤路','outbound'],['福平路','outbound']]){
      const matches=routeEdges.filter(e=>e.road===road);assert.ok(matches.length,road);assert.ok(matches.every(e=>e.lanes.find(l=>l.routeId===r.id).refs.every(x=>x.direction===k)));
    }
    for(const name of ['汽车渡口','礐石中专']){
      const aa=a.stations.find(s=>s.name===name),bb=b.stations.find(s=>s.name===name);assert.deepEqual(aa.point,bb.point);
    }
    // Separate directional platforms on the same shared road, before and
    // after the shared ferry-road junctions, preserving all recorded turns.
    const st=(c,n)=>c.stations.find(s=>s.name===n);
    const A=st(a,'汽车渡口').point,C=st(a,'礐石中专').point;
    const len=Math.hypot(C.x-A.x,C.y-A.y),ux=(C.x-A.x)/len,uy=(C.y-A.y)/len;
    const along=p=>(p.x-A.x)*ux+(p.y-A.y)*uy,across=p=>-(p.x-A.x)*uy+(p.y-A.y)*ux;
    const ferryEdges=routeEdges.filter(e=>e.road==='礐石渡口路');
    const pts=ferryEdges.flatMap(e=>[e.a,e.b]),j=along(pts[0]);
    assert.ok(pts.every(p=>Math.abs(along(p)-j)<1e-6),'one straight crossroad');
    const so=st(a,'礐石风景区'),si=st(b,'礐石风景区'),fo=st(a,'轮渡码头'),fi=st(b,'轮渡码头');
    assert.ok([so,si,fo,fi].every(s=>s.separatePlatform));
    assert.ok(along(so.point)<j&&j<along(si.point),'scenic platforms on opposite sides of its junction');
    assert.ok(along(fi.point)<j&&j<along(fo.point),'ferry platforms on opposite sides of its junction');
    assert.equal(across(so.point),across(si.point),'shared shore centerline');
    assert.ok(Math.abs(across(fo.point))<1e-6&&Math.abs(across(fi.point))<1e-6);
    const inside=(p)=>along(p)>=-1e-6&&along(p)<=len+1e-6;
    for(const chunk of [a,b])for(const seg of chunk.segments)for(let i=1;i<seg.points.length;i++){
      const p=seg.points[i-1],q=seg.points[i];if(seg.edgeRoads[i-1]==='南滨路'&&inside(p)&&inside(q)&&Math.abs(across(p))<1e-6)assert.ok(Math.abs(across(q))<1e-6,'Nanbin is a continuous straight centerline');
    }
    // The two turns from Ferry Road onto Nanbin are opposite, no U-turn.
    for(const [chunk,stop,expected] of [[a,fo,1],[b,fi,-1]]){
      const leg=chunk.segments.filter(s=>s.stationIndex===stop.index),last=leg.at(-1);
      assert.equal(last.delta,expected);
      assert.equal(last.edgeRoads.at(-1),'南滨路');
      assert.equal(Math.sign(along(last.points.at(-1))-along(last.points.at(-2))),expected);
      const next=chunk.segments.find(s=>s.stationIndex===stop.index+1);
      assert.equal(Math.sign(along(next.points[1])-along(next.points[0])),expected);
    }
    const t= b.segments.find(s=>s.stationIndex===si.index).points[1];
    assert.ok(along(fo.point)<along(t)&&along(t)<len&&Math.abs(across(t))<1e-6,'school return turns at the junction between the two stops');
    const ua=a.stations.find(s=>s.name==='乌桥头'),ub=b.stations.find(s=>s.name==='乌桥头');
    assert.notEqual(ua.road,ub.road);assert.ok(Math.hypot(ua.point.x-ub.point.x,ua.point.y-ub.point.y)>46);
    assert.ok(a.stations.some(s=>s.name==='市三医院')&&!b.stations.some(s=>s.name==='市三医院'));
    for(const layer of layers){
      const chunk=layer.chunk;
      for(let i=1;i<chunk.segments.length;i++)assert.ok(Math.hypot(chunk.segments[i-1].points.at(-1).x-chunk.segments[i].points[0].x,chunk.segments[i-1].points.at(-1).y-chunk.segments[i].points[0].y)<1e-6,'continuous route geometry');
      for(const seg of chunk.segments)for(let i=1;i<seg.points.length;i++){
        const p=seg.points[i-1],q=seg.points[i];if(seg.edgeRoads[i-1]!=='安平路')assert.ok(Math.abs(p.x-q.x)<1e-6||Math.abs(p.y-q.y)<1e-6,'only the explicitly distinct schematic arm can have a taper');
      }
      if(stations)for(const st of chunk.stations){const marker=stations.find(s=>s.name===st.name&&s.road===st.road&&s.refs.some(ref=>ref.routeId===r.id&&ref.direction===layer.direction&&ref.index===st.index));assert.deepEqual(marker.point,st.point);}
    }
  };
  const m=D.buildOverlay(r),ls=m.layers.map(l=>({...l,routeId:r.id}));check(ls,D.networkCorridors(ls));
  for(const key of ['outbound','inbound'])assert.deepEqual(D.buildSingleRoute(r[key],r,key).chunks,ls.filter(l=>l.direction===key).map(l=>l.chunk));
  const net=D.buildNetworkSchematic([r]).components[0];check(net.layers,net.edges,net.stations);
  assert.equal(JSON.stringify(r),before);
  const changed=JSON.parse(before);changed.outbound.stops[3].via[0].movement='右转';
  assert.ok(D.buildOverlay(changed).layers.every(l=>l.chunk.segments.every(s=>!s.corridorIds?.some(id=>id?.startsWith('wuqiao:')))));
});

// Route 9's return circuit has a distinct Xin Hua / Li'an detour, but
// enters the very same Yuejin Road at a right angle before Gongren Wenhuagong.
test('Yuejin terminal loop keeps shared road straight and recorded turns in both directions',()=>{
  const D=require('../diagram.js');
  const r=route('yuejin-9','9',{heading:'',stops:[
    stop('大华路南','大华路'),stop('科技馆','海滨路','右转'),stop('广场轮渡','海滨路','直行'),{...stop('工人文化宫','跃进路','左转'),via:[{road:'同益路',movement:'右转'}]},
    stop('跃进路','跃进路','直行'),stop('总工会','南海路','右转')
  ]},{heading:'',stops:[
    stop('总工会','南海路'),stop('新华','外马路','右转'),stop('利安路','利安路','右转'),
    stop('工人文化宫','跃进路','左转'),{...stop('广场轮渡','海滨路','左转'),via:[{road:'同益路',movement:'右转'}]}
  ]});
  const before=JSON.stringify(r),same=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)<1e-6;
  function check(ls,edges,markers=[]){
    const o=ls.find(l=>l.routeId===r.id&&l.direction==='outbound').chunk,b=ls.find(l=>l.routeId===r.id&&l.direction==='inbound').chunk;
    assert.ok(o.verifiedYuejinLoop&&b.verifiedYuejinLoop);
    const palace=o.stations.find(s=>s.name==='工人文化宫');
    const out=o.segments.filter(s=>s.stationIndex>palace.index),back=b.segments.filter(s=>s.stationIndex<=4);
    const directions=ss=>{
      const ds=[];
      for(const s of ss)for(let i=1;i<s.points.length;i++){
        const p=s.points[i-1],q=s.points[i],dx=q.x-p.x,dy=q.y-p.y;
        assert.ok(Math.abs(dx)<1e-6||Math.abs(dy)<1e-6,'no slant');
        const u=[Math.sign(Math.abs(dx)<1e-6?0:dx),Math.sign(Math.abs(dy)<1e-6?0:dy)];
        if(!ds.length||u.some((v,k)=>v!==ds.at(-1)[k]))ds.push(u);
      }
      return ds;
    };
    const turns=ds=>ds.slice(1).map((u,i)=>ds[i][0]*u[1]-ds[i][1]*u[0]);
    assert.deepEqual(turns(directions(out)),[1]);assert.deepEqual(turns(directions(back)),[1,1,-1]);
    const outDirs=directions(out),backDirs=directions(back);
    assert.deepEqual(backDirs[0],outDirs.at(-1),'continue in same direction out of terminal');
    assert.deepEqual(backDirs.at(-1),outDirs[0].map(v=>v?-v:0),'return along common Yuejin road in reverse');
    assert.ok(same(palace.point,b.stations[3].point));
    assert.ok(same(o.stations.at(-1).point,b.stations[0].point));
    const common=edges.filter(e=>e.road==='跃进路'&&e.lanes.some(l=>l.routeId===r.id&&l.directions.length===2));
    assert.ok(common.length,'common road must be a shared corridor, not separate overlapping lines');
    for(const st of b.stations){
      const marker=markers.find(m=>m.name===st.name&&m.road===st.road);
      if(marker)assert.ok(same(marker.point,st.point),'network marker stays on its leg');
    }
  }
  const m=D.buildOverlay(r),ls=m.layers.map(l=>({...l,routeId:r.id}));check(ls,D.networkCorridors(ls));
  for(const key of ['outbound','inbound'])assert.deepEqual(D.buildSingleRoute(r[key],r,key).chunks,ls.filter(l=>l.direction===key).map(l=>l.chunk));
  const c=D.buildNetworkSchematic([r]).components[0];check(c.layers,c.edges,c.stations);
  const changed=JSON.parse(before);changed.inbound.stops[3].movement='右转';
  assert.ok(D.buildOverlay(changed).layers.every(l=>!l.chunk.verifiedYuejinLoop),'different recorded turn must not be corrected by the profile');
  const partial=JSON.parse(before);partial.inbound.stops[2].movement='';
  assert.ok(D.buildOverlay(partial).layers.every(l=>!l.chunk.verifiedYuejinLoop),'unknown turn must not be inferred');
  assert.equal(JSON.stringify(r),before);
});

test('confirmed old station names share one physical station only on Chao Shan Road',()=>{
  const D=require('../diagram.js'),tech='农业科技园',science='农业科学园',road='潮汕路';
  const rows=(name,road)=>({heading:'',stops:[stop('电视塔',road),stop(name,road,'直行'),stop('下岐',road,'直行')]});
  const back=(name,road)=>({heading:'',stops:[stop('下岐',road),stop(name,road,'直行'),stop('电视塔',road,'直行')]});
  const a=route('alias-13','13',rows(tech,road),back(science,road)),
    b=route('alias-42','42',rows(science,road),back(science,road)),
    c=route('alias-other-road','50',rows(science,'金凤路'),back(science,'金凤路'));
  const original=JSON.stringify([a,b,c]);
  assert.equal(C.canonicalStationName(science,road),tech);
  assert.equal(C.canonicalStationName(science,'金凤路'),science);
  assert.equal(C.canonicalStationName(science,''),science);
  assert.equal(D.stopServices(a).outbound[2],'both');
  assert.equal(D.stopServices(a).inbound[2],'both');
  const model=D.buildOverlay(a),out=model.layers.find(l=>l.direction==='outbound').chunk.stations[1],
    inbound=model.layers.find(l=>l.direction==='inbound').chunk.stations[1];
  assert.deepEqual(out.point,inbound.point);
  assert.equal(out.name,tech);assert.equal(inbound.name,science);
  const all=D.buildNetworkSchematic([a,b,c]),stations=all.components.flatMap(c=>c.stations),
    shared=stations.filter(s=>s.road===road&&[tech,science].includes(s.name)),
    other=stations.filter(s=>s.road==='金凤路'&&[tech,science].includes(s.name));
  assert.equal(shared.length,1);assert.equal(shared[0].name,tech);assert.deepEqual(shared[0].aliases,[science]);
  assert.equal(shared[0].refs.length,4);assert.ok(shared[0].refs.some(x=>x.routeId===a.id&&x.direction==='inbound'&&x.sourceName===science));
  assert.equal(other.length,1);assert.equal(other[0].name,science);assert.equal(other[0].aliases,undefined);
  assert.equal(JSON.stringify([a,b,c]),original,'preserve original input names and data');
});

test('network overlay uses the exact single-route source layers, not a rebuilt route',()=>{
  const outbound=[stop('起点','甲路'),stop('中途','乙路','左转'),stop('终点','乙路','直行')];
  const inbound=[stop('终点','乙路'),stop('另一个站','支路','右转'),stop('起点','甲路','右转')];
  const r=route('canonical','9',{heading:'',stops:outbound},{heading:'',stops:inbound});
  const before=JSON.stringify(r),single=D.buildOverlayWithTopology(r),network=D.buildOverlayNetworkSchematic([r]);
  const layers=network.components.flatMap(c=>c.layers);
  assert.equal(layers.length,single.layers.length);
  for(const l of layers){
    const src=single.layers[l.sourceLayer];
    assert.equal(l.direction,src.direction);
    assert.deepEqual(l.chunk.stations,src.chunk.stations);
    assert.deepEqual(l.chunk.segments.map(({corridorIds,...s})=>s),src.chunk.segments.map(({corridorIds,...s})=>s));
  }
  assert.equal(JSON.stringify(r),before);
});
test('network overlay joins a route with extra stops at the same anchors without adding a bend',()=>{
  const a=route('overlay-a','1',{heading:'',stops:[stop('甲','甲路'),stop('中途','甲路','直行'),stop('乙','甲路','直行')]});
  const b=route('overlay-b','2',{heading:'',stops:[stop('乙','甲路'),stop('甲','甲路','直行')]});
  const c=D.buildOverlayNetworkSchematic([a,b]).components[0];
  assert.equal(c.stations.length,3);
  assert.equal(c.stations.filter(s=>s.refs.length===2).length,2);
  assert.equal(c.edges.length,2);
  assert.ok(c.edges.every(e=>e.lanes.length===2&&e.lanes[0].directions[0]===-e.lanes[1].directions[0]));
  assert.equal(c.alignmentConflicts,0);
  for(const l of c.layers){
    const src=D.buildOverlay(l.routeId===a.id?a:b).layers[l.sourceLayer].chunk;
    assert.deepEqual(l.chunk.segments.map(s=>s.edgeRoads),src.segments.map(s=>s.edgeRoads));
    assert.deepEqual(l.chunk.segments.map(s=>s.points.length),src.segments.map(s=>s.points.length));
  }
});
test('incompatible common-station constraints are flagged without fabricating bends or merging different roads',()=>{
  const a=route('overlay-a','1',{heading:'',stops:[stop('甲','甲路'),stop('乙','甲路','直行'),stop('丙','甲路','直行')]});
  const b=route('overlay-b','2',{heading:'',stops:[stop('甲','甲路'),stop('丙','甲路','直行'),stop('乙','甲路','直行')]});
  const net=D.buildOverlayNetworkSchematic([a,b]),c=net.components[0];
  assert.ok(net.alignmentConflicts>0);
  assert.ok(c.stations.some(s=>s.alignmentConflict));
  for(const l of c.layers){
    const src=D.buildOverlay(l.routeId===a.id?a:b).layers[l.sourceLayer].chunk;
    assert.deepEqual(l.chunk.segments.map(s=>[s.stationIndex,s.delta,s.edgeRoads,s.points.length]),src.segments.map(s=>[s.stationIndex,s.delta,s.edgeRoads,s.points.length]));
    assert.ok(l.chunk.segments.every(s=>s.points.every(p=>Math.abs(p.y-s.points[0].y)<1e-6)||s.points.every(p=>Math.abs(p.x-s.points[0].x)<1e-6)));
  }
  const displays=D.overlayDisplayEdges(c.edges);
  assert.ok(displays.every(e=>e.lanes.length>0));
});

test('optional Jinfeng East short turn clips both directions, preserves data and draws a complete island loop',()=>{
  const out=[stop('公园头','中山路'),stop('金凤坛','中山路','直行'),stop('小公园','国平路','左转')];
  const r=route('ring','2',{heading:'',stops:out},{heading:'',stops:C.reverseStopList(out).stops});
  const before=JSON.stringify(r),v=D.applyRouteVariant(r,'jinfeng-east');
  assert.ok(D.routeVariantOptions(r).some(o=>o.id==='jinfeng-east'));
  assert.equal(v.end,'金凤坛东');
  assert.deepEqual(v.outbound.stops.map(s=>s.station),['公园头','金凤坛']);
  assert.deepEqual(v.inbound.stops.map(s=>s.station),['金凤坛','公园头']);
  assert.equal(D.variantSourceIndex(v,'inbound',1),2);
  const overlay=D.buildOverlay(v),ring=overlay.layers.flatMap(l=>l.chunk.segments).find(s=>s.roundaboutTurnback);
  assert.ok(ring&&ring.points.length>20);
  assert.deepEqual(ring.points[0],ring.points.at(-1));
  assert.equal(ring.movement,'环岛掉头');
  const network=D.buildOverlayNetworkSchematic([v]);
  assert.equal(network.components.flatMap(c=>c.layers).flatMap(l=>l.chunk.segments).filter(s=>s.roundaboutTurnback).length,1);
  assert.ok(network.components.flatMap(c=>c.edges).some(e=>e.road==='金凤坛环岛'));
  assert.equal(JSON.stringify(r),before);
  assert.equal(D.applyRouteVariant(r,'original'),r);
  const reverse=route('ring-reverse','18',r.inbound,r.outbound),v2=D.applyRouteVariant(reverse,'jinfeng-east');
  assert.equal(v2._diagramVariant.arrival,'inbound');
  assert.equal(v2.start,'金凤坛东');
});
test('11 scenic short-line keeps ferry return, two left turns and original station names',()=>{
  const out=[stop('汽车渡口','南滨路'),stop('市三医院','礐石海旁路','左转'),stop('礐石风景区','礐石海旁路','直行'),stop('轮渡码头','南滨路','右转'),stop('礐石中专','南滨路','直行')];
  const back=[stop('礐石中专','南滨路'),stop('礐石风景区','礐石海旁路','左转'),{...stop('轮渡码头','南滨路','左转'),via:[{road:'礐石渡口路',movement:'右转'}]},stop('汽车渡口','南滨路','直行')];
  const r=route('scenic','11',{heading:'',stops:out},{heading:'',stops:back}),before=JSON.stringify(r);
  const v=D.applyRouteVariant(r,'queshi-short');
  assert.deepEqual(v.outbound.stops.map(s=>s.station),['汽车渡口','市三医院','礐石风景区']);
  assert.deepEqual(v.inbound.stops.map(s=>s.station),['礐石风景区','轮渡码头','汽车渡口']);
  assert.deepEqual(C.stopSteps(v.inbound.stops[1]),[{road:'礐石渡口路',movement:'左转'},{road:'南滨路',movement:'左转'}]);
  assert.equal(D.variantSourceIndex(v,'inbound',2),3);
  assert.equal(JSON.stringify(r),before);
  assert.equal(D.applyRouteVariant(r,'original'),r);
});

test('network version scope is exact by default and comparison is explicit',()=>{
  const first={id:'old-2',number:'2',company:'公交总公司',period:'2013年资料'},second={id:'new-2',number:'2',period:'欣欣旅游网资料（年代待考）'},unlabelled={id:'none',number:'3'},same={id:'old-2-revision',familyId:'old-2',number:'2',company:'公交总公司',period:'2013年资料'};
  const routes=[first,second,unlabelled,same],before=JSON.stringify(routes);
  assert.deepEqual(C.selectNetworkVersions(routes,'period:2013年资料').map(r=>r.id),['old-2-revision']);
  assert.deepEqual(C.selectNetworkVersions(routes,'period:欣欣旅游网资料（年代待考）').map(r=>r.id),['new-2']);
  assert.deepEqual(C.selectNetworkVersions(routes,'period:').map(r=>r.id),['none']);
  assert.deepEqual(C.selectNetworkVersions(routes,'compare-all').map(r=>r.id),routes.map(r=>r.id));
  assert.deepEqual(C.selectNetworkVersions(routes,'compare-latest').map(r=>r.id),['old-2-revision','new-2','none']);
  assert.deepEqual(C.selectNetworkVersions(routes,'all'),[]);
  assert.deepEqual(C.selectNetworkVersions(routes,undefined),[]);
  assert.equal(JSON.stringify(routes),before);
});

test('2013 routes 2, 5 and 7 share the four arms of the Jinsha-Zhang Road crossroads',()=>{
  // Exact public route snapshot from the reported three-route case.
  const routes=require('./fixtures/network-2013-2-5-7.json'),before=JSON.stringify(routes),model=D.buildOverlayNetworkSchematic(routes);
  assert.equal(model.alignmentConflicts,0);
  assert.equal(model.junctionConflicts,0);
  assert.equal(model.stations,63);
  const layers=model.components.flatMap(c=>c.layers);
  const turns=layers.filter(l=>['import-20130504-2','import-20130504-5'].includes(l.routeId)).flatMap(l=>l.chunk.segments.filter(s=>s.edgeRoads.length===2&&s.edgeRoads.includes('汕樟路')&&s.edgeRoads.some(r=>['金砂中路','金砂西路'].includes(r))));
  assert.equal(turns.length,4);
  const junction=turns[0].points[1];
  const arms=new Set();
  for(const s of turns){
    assert.equal(s.points.length,3);
    assert.deepEqual(s.points[1],junction);
    for(const p of [s.points[0],s.points[2]]){
      const x=p.x-junction.x,y=p.y-junction.y;
      assert.ok((Math.abs(x)<1e-7)!==(Math.abs(y)<1e-7));
      arms.add(Math.abs(x)>1e-7?'x'+Math.sign(x):'y'+Math.sign(y));
      assert.ok(Math.hypot(x,y)>=48-1e-6);
    }
  }
  assert.deepEqual([...arms].sort(),['x-1','x1','y-1','y1']);
  // No new road, station, turn, or bend; single-route topology is retained.
  const singles=new Map(routes.map(r=>[r.id,D.buildOverlay(r)]));
  for(const l of layers){
    const src=singles.get(l.routeId).layers[l.sourceLayer].chunk;
    assert.deepEqual(l.chunk.stations.map(s=>[s.index,s.name,s.road]),src.stations.map(s=>[s.index,s.name,s.road]));
    assert.deepEqual(l.chunk.segments.map(s=>[s.stationIndex,s.delta,s.edgeRoads,s.points.length]),src.segments.map(s=>[s.stationIndex,s.delta,s.edgeRoads,s.points.length]));
    const rotated=D.rotateRouteChunk(src,l.overlayTransform.turn);
    l.chunk.segments.forEach((s,i)=>{
      const orig=rotated.segments[i];
      for(let j=1;j<s.points.length;j++){
        for(const axis of ['x','y']){
          const initial=orig.points[j][axis]-orig.points[j-1][axis],final=s.points[j][axis]-s.points[j-1][axis];
          assert.equal(Math.abs(initial)<1e-6?0:Math.sign(initial),Math.abs(final)<1e-6?0:Math.sign(final));
        }
      }
    });
  }
  assert.equal(JSON.stringify(routes),before);
});

test('confirmed junctions validate and round-trip independently of original route data',()=>{
  const routes=require('./fixtures/network-2013-2-5-7.json'),topology=C.defaultTopology(routes);
  assert.equal(topology.junctions.length,1);assert.equal(topology.junctions[0].arms.length,4);
  assert.equal(topology.separations.length,4);
  const p=C.validateProject({...C.blank(),routes,topology});
  assert.deepEqual(p.topology,topology);assert.deepEqual(p.routes,C.validateProject({...C.blank(),routes}).routes);
  assert.deepEqual(C.projectTopology({...p,topology:{junctions:[],separations:[]}}),{junctions:[],separations:[]});
  assert.throws(()=>C.validateTopology({...topology,junctions:[{...topology.junctions[0],shape:'y'}]}));
});
test('5 and 7 unrelated northern roads are actually separated, while shared stops remain merged',()=>{
  const routes=require('./fixtures/network-2013-2-5-7.json'),rs=routes.filter(r=>r.number!=='2'),topology=C.defaultTopology(rs),before=JSON.stringify(rs),model=D.buildOverlayNetworkSchematic(rs,topology);
  assert.equal(model.alignmentConflicts,0);assert.equal(model.separationConflicts,0);
  const c=model.components.find(c=>c.routeIds.length===2);
  assert.ok(c);assert.ok(c.stations.filter(s=>new Set(s.refs.map(r=>r.routeId)).size===2).length>=5);
  function distance(p,a,b){
    const x=b.x-a.x,y=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*x+(p.y-a.y)*y)/(x*x+y*y||1)));
    return Math.hypot(p.x-a.x-t*x,p.y-a.y-t*y);
  }
  const edges=(id,road)=>c.edges.filter(e=>e.road===road&&e.lanes.some(l=>l.routeId===id));
  for(const rule of topology.separations){
    const a=edges(rule.routeA,rule.roadA),b=edges(rule.routeB,rule.roadB);assert.ok(a.length&&b.length);
    for(const p of a)for(const q of b){
      const x=p.b.x-p.a.x,y=p.b.y-p.a.y,u=q.b.x-q.a.x,v=q.b.y-q.a.y,den=x*v-y*u,dx=q.a.x-p.a.x,dy=q.a.y-p.a.y;
      if(Math.abs(den)>1e-7){
        const m=(dx*v-dy*u)/den,n=(dx*y-dy*x)/den;
        assert.ok(m<0||m>1||n<0||n>1,'explicitly separated roads must not cross');
      }
      assert.ok(Math.min(distance(p.a,q.a,q.b),distance(p.b,q.a,q.b),distance(q.a,p.a,p.b),distance(q.b,p.a,p.b))>=24-1e-6);
    }
  }
  assert.equal(JSON.stringify(rs),before);
});
test('Y-shaped confirmation controls the real junction arms in single and network views',()=>{
  const r={...route('y-test','Y',{heading:'',stops:[stop('甲','甲路'),stop('乙','乙路','左转')]}),period:'测试'};
  const topology=C.validateTopology({junctions:[{id:'y',period:'测试',name:'三岔路',shape:'y',arms:[{slot:'front',angle:0,road:'甲路',station:'甲'},{slot:'right',angle:120,road:'乙路',station:'乙'},{slot:'left',angle:240,road:'丙路',station:''}]}],separations:[]});
  const one=D.buildOverlayWithTopology(r,topology),net=D.buildOverlayNetworkSchematic([r],topology);
  assert.equal(net.junctionStatus.length,1);
  const get=layers=>layers.flatMap(l=>l.chunk.segments).find(s=>s.confirmedJunctions?.length);
  for(const seg of [get(one.layers),get(net.components.flatMap(c=>c.layers))]){
    assert.ok(seg&&seg.points.length>3);
    const i=seg.confirmedJunctions[0].vertex,p=seg.points[i],a=seg.points[i-1],b=seg.points[i+1],x=a.x-p.x,y=a.y-p.y,u=b.x-p.x,v=b.y-p.y;
    assert.ok(Math.abs((x*u+y*v)/(Math.hypot(x,y)*Math.hypot(u,v))+.5)<1e-6);
  }
  const straight={...route('through','8',{heading:'',stops:[stop('前站','甲路'),stop('后站','甲路','直行')]}),period:'测试'};
  const straightTopo=C.validateTopology({junctions:[{id:'straight',period:'测试',name:'直路确认',shape:'straight',arms:[{slot:'front',angle:0,road:'甲路',station:'前站'},{slot:'back',angle:180,road:'甲路',station:'后站'}]}],separations:[]});
  const result=D.buildOverlayNetworkSchematic([straight],straightTopo);
  assert.equal(result.junctionStatus[0].id,'straight');assert.equal(result.stations,2);
  assert.equal(get(result.components.flatMap(c=>c.layers)).points.length,3);
});


test('every named road transition becomes an observation, including straight and multi-step changes',()=>{
  const a=route('road-auto','91',{heading:'',stops:[
    stop('甲','甲路'),
    {...stop('丁','丁路','直行'),via:[{road:'乙路',movement:'左转'},{road:'丙路',movement:'右转'}]},
    stop('戊','戊路',''),
    {...stop('己','己路','直行'),gapBefore:true},
    stop('庚','己路','右转'),
  ]});a.period='旧期资料';
  const before=JSON.stringify(a),events=C.junctionOccurrences([a]),topo=C.deriveTopology([a]);
  assert.deepEqual(events.map(e=>[e.from,e.to,e.kind]),[['甲路','乙路','turn'],['乙路','丙路','turn'],['丙路','丁路','straight'],['丁路','戊路','unknown']]);
  assert.equal(topo.occurrenceCount,4);assert.equal(topo.automatic.reduce((n,j)=>n+j.refs.length,0),4);
  assert.equal(events[0].arms[0].station,'甲');assert.equal(events[0].arms[1].station,'');
  assert.equal(events[1].arms[0].neighbor,'甲路');assert.equal(events[1].arms[1].neighbor,'丁路');
  assert.equal(events[2].arms[1].station,'丁');
  const road=topo.roads.find(r=>r.road==='乙路');
  assert.equal(road.links.length,1);assert.equal(road.links[0].a.kind,'junction');assert.equal(road.links[0].b.kind,'junction');
  const model=D.buildOverlayWithTopology(a,topo);
  assert.equal(model.layers.flatMap(l=>l.chunk.segments).flatMap(s=>s.autoJunctions||[]).filter(m=>m.sourceKey).length,3);
  assert.equal(JSON.stringify(a),before);
});

test('same-road bracket qualifiers share identity and geometry, different roads or non-road qualifiers do not',()=>{
  const a=route('road-qualified','91',{heading:'',stops:[stop('起点','甲路'),stop('绿茵庄南（珠江路）','珠江路','右转'),stop('终点','珠江路','直行')]},{heading:'',stops:[stop('终点','珠江路'),stop('绿茵庄南','珠江路','直行'),stop('起点','甲路','左转')]});
  const before=JSON.stringify(a);
  assert.equal(C.stationIdentity('绿茵庄南（珠江路）','珠江路'),C.stationIdentity('绿茵庄南','珠江路'));
  assert.equal(C.stationIdentity('龙湖宾馆(金环路)','金环南路'),C.stationIdentity('龙湖宾馆','金环南路'));
  assert.notEqual(C.stationIdentity('龙湖宾馆(金环路)','珠江路'),C.stationIdentity('龙湖宾馆','珠江路'));
  assert.notEqual(C.stationIdentity('客运中心(北)','珠江路'),C.stationIdentity('客运中心','珠江路'));
  assert.notEqual(C.stationIdentity('龙祥(下蓬)','汕樟北路'),C.stationIdentity('龙祥','汕樟北路'));
  const m=D.buildOverlayWithTopology(a),p=m.layers.find(l=>l.direction==='outbound').chunk.stations[1],q=m.layers.find(l=>l.direction==='inbound').chunk.stations[1];
  assert.deepEqual(p.point,q.point);assert.equal(D.stopServices(a).outbound[2],'both');assert.equal(D.stopServices(a).inbound[2],'both');
  const network=D.buildOverlayNetworkSchematic([a]),st=network.components.flatMap(c=>c.stations).find(s=>s.road==='珠江路'&&s.name.includes('绿茵庄南'));
  assert.equal(st.refs.length,2);assert.ok(st.aliases.includes('绿茵庄南'));assert.equal(JSON.stringify(a),before);
});

test('junction matching is reverse-aware, period-scoped and does not merge repeated road pairs by name alone',()=>{
  const a=route('junction-a','1',{heading:'',stops:[stop('甲','甲路'),stop('乙(乙路)','乙路','左转')]},{heading:'',stops:[stop('乙','乙路'),stop('甲','甲路','右转')]});
  a.period='2013';
  const b=route('junction-b','2',{heading:'',stops:[stop('另一个甲','甲路'),stop('另一个乙','乙路','左转')]});b.period='2013';
  const c=route('junction-c','3',a.outbound,a.inbound);c.period='2017';
  const t=C.deriveTopology([a,b,c]),g=t.automatic.find(g=>g.refs.some(r=>r.routeId===a.id));
  assert.equal(g.refs.length,2);assert.equal(g.period,'2013');assert.equal(g.align,true);
  assert.equal(t.automatic.length,3);
  assert.ok(t.automatic.find(j=>j.refs.some(r=>r.routeId===b.id)).refs.every(r=>r.routeId===b.id));
  const before=JSON.stringify([a,b,c]),m=D.buildOverlayNetworkSchematic([a,b],t);
  assert.ok(m.autoJunctionStatus.find(j=>j.id===g.id).refs===2);
  assert.equal(JSON.stringify([a,b,c]),before);
});

test('three independently observed road-pair transitions identify a multi-road junction',()=>{
  const a=route('triangle-a','1',{heading:'',stops:[stop('甲','甲路'),stop('乙','乙路','左转')]});
  const b=route('triangle-b','2',{heading:'',stops:[stop('甲','甲路'),stop('丙','丙路','直行')]});
  const c=route('triangle-c','3',{heading:'',stops:[stop('乙','乙路'),stop('丙','丙路','左转')]});
  const t=C.deriveTopology([a,b,c]);
  assert.equal(t.automatic.length,1);assert.equal(t.automatic[0].shape,'t');
  assert.equal(t.automatic[0].arms.length,3);assert.equal(t.automatic[0].refs.length,3);
  assert.equal(t.automatic[0].stationCount,3);assert.equal(t.automatic[0].conflict,false);
  const model=D.buildOverlayNetworkSchematic([a,b,c],t);
  assert.equal(model.autoJunctionStatus.length,1);assert.equal(model.autoJunctionStatus[0].locations,1);
});

test('confirmed automatic source bindings survive movement and station-index edits and round-trip',()=>{
  const a=route('auto-save','1',{heading:'',stops:[stop('甲','甲路'),stop('乙','乙路','')]});a.period='2013';
  const j=C.deriveTopology([a]).automatic[0],source=j.refs[0].sourceKey,
    manual={junctions:[{id:'manual-1',period:'2013',name:'甲乙路口',shape:'bend',arms:[{slot:'front',angle:0,road:'甲路',station:'甲'},{slot:'back',angle:90,road:'乙路',station:'乙'}],sourceRefs:[source]}],separations:[]};
  const checked=C.validateTopology(manual);assert.deepEqual(checked,manual);
  const old=a.outbound.stops.slice();a.outbound.stops=[stop('新首站','甲路'),{...old[0],movement:'直行'},{...old[1],movement:'左转'}];
  const t=C.deriveTopology([a],checked);assert.equal(t.automatic.length,1);assert.equal(t.automatic[0].refs[0].sourceKey,source);assert.equal(t.automatic[0].manualId,'manual-1');
  const m=D.buildOverlayWithTopology(a,t);
  assert.ok(m.layers.flatMap(l=>l.chunk.segments).some(s=>s.confirmedJunctions?.some(j=>j.id==='manual-1')));
});

test('actual 2013 2/5/7 snapshot maps every recorded road-change step to its source vertex',()=>{
  const routes=require('./fixtures/network-2013-2-5-7.json'),t=C.deriveTopology(routes),events=C.junctionOccurrences(routes);
  const known=events.filter(e=>e.delta!==null),m=D.buildOverlayNetworkSchematic(routes,t);
  assert.equal(t.occurrenceCount,events.length);
  assert.equal(t.automatic.reduce((n,j)=>n+j.refs.length,0),events.length);
  const marks=m.components.flatMap(c=>c.layers).flatMap(l=>l.chunk.segments.flatMap(s=>(s.autoJunctions||[]).filter(j=>j.sourceKey).map(j=>({j,s}))));
  assert.equal(new Set(marks.map(x=>x.j.sourceKey)).size,known.length);
  const ref=new Map(known.map(e=>[e.sourceKey,e]));
  for(const {j,s} of marks){const e=ref.get(j.sourceKey);assert.equal(s.edgeRoads[j.vertex-1],e.from);assert.equal(s.edgeRoads[j.vertex],e.to)}
  assert.equal(m.alignmentConflicts,0);assert.equal(m.separationConflicts,0);assert.equal(m.autoJunctionConflicts,0);
});

test('confirmed junction is shared with unselected routes by road-scoped station identity, but not another period or ambiguous junction',()=>{
  const make=(id,number,a,b,road='甲路',period='2013')=>({...route(id,number,{heading:'',stops:[stop(a,road),stop(b,'乙路','右转')]},{heading:'',stops:[stop(b,'乙路'),stop(a,road,'左转')]}),period});
  const a=make('shared-a','1','甲(甲路)','乙'),b=make('shared-b','2','甲','乙远'),c=make('shared-c','3','甲','乙远','甲路','2017'),d=make('shared-d','4','甲','乙远','丙路'),e=make('shared-e','5','甲远','乙远');
  const j={id:'shared-j',period:'2013',shape:'bend',name:'甲乙路口',arms:[{slot:'front',angle:0,road:'甲路',station:'甲(甲路)'},{slot:'back',angle:270,road:'乙路',station:'乙'}],sourceRefs:[C.junctionOccurrences([a])[0].sourceKey]};
  const all=[a,b,c,d,e],before=JSON.stringify(all),t=C.deriveTopology(all,{junctions:[j],separations:[]});
  const refs=t.automatic.flatMap(g=>g.refs),bRefs=refs.filter(x=>x.routeId===b.id);
  assert.equal(bRefs.length,2);assert.ok(bRefs.every(x=>x.manualId===j.id&&!x.manualMatch.turnConflict));
  assert.ok(refs.filter(x=>[c.id,d.id,e.id].includes(x.routeId)).every(x=>!x.manualId));
  const model=D.buildOverlayWithTopology(b,t);
  assert.ok(model.layers.flatMap(l=>l.chunk.segments).some(s=>s.confirmedJunctions?.some(m=>m.id===j.id)));
  const competing={...j,id:'another-j',sourceRefs:[],arms:[j.arms[0],{...j.arms[1],station:'别站'}]};
  const ambiguous=C.matchJunctionEvent([j,competing],C.junctionOccurrences([b])[0]);
  assert.equal(ambiguous.match,null);assert.deepEqual(new Set(ambiguous.ambiguous),new Set([j.id,competing.id]));
  assert.equal(JSON.stringify(all),before);
});

test('through-service inherits registered straight junction when its stop pair brackets proven adjacent anchors',()=>{
  const make=(id,names,period='2013')=>({...route(id,id,{heading:'',stops:names.map((n,i)=>stop(n,'甲路',i?'直行':''))}),period});
  const local=make('local',['甲','乙','丙']),express=make('express',['甲','丙']),old=make('old',['甲','丙'],'2000');
  const j={id:'shared-through',period:'2013',name:'甲乙间路口',shape:'straight',arms:[{slot:'front',angle:0,road:'甲路',station:'甲'},{slot:'back',angle:180,road:'甲路',station:'乙'}]};
  const t=C.deriveTopology([local,express,old],{junctions:[j],separations:[]});
  const marks=r=>D.buildOverlayWithTopology(r,t).layers.flatMap(l=>l.chunk.segments.flatMap(s=>s.confirmedJunctions||[]));
  assert.ok(marks(local).some(m=>m.id===j.id));assert.ok(marks(express).some(m=>m.id===j.id));assert.equal(marks(old).length,0);assert.equal(express.outbound.stops.length,2);
});

test('junction picker exposes every recorded leg, including unplotted stops and intermediate steps',()=>{
  const r=route('loc-route','8',{heading:'',stops:[stop('甲',''),stop('乙','甲路'),{...stop('丙','丙路','左转'),via:[{road:'乙路',movement:'右转'}]},stop('丁','')]});
  const locs=C.junctionPickLocations(r);
  assert.deepEqual(locs.map(l=>[l.stationIndex,l.stepIndex,l.beforeStation,l.afterStation]),[[2,1,'甲','乙'],[3,1,'乙','丙'],[3,2,'乙','丙'],[4,1,'丙','丁']]);
  assert.equal(locs[0].delta,null);assert.equal(locs[1].from,'甲路');assert.equal(locs[1].to,'乙路');
  assert.ok(locs[1].sourceKey);assert.ok(locs[2].sourceKey);assert.equal(locs[3].to,'');
  assert.equal(r.outbound.stops.length,4);
});

test('manually picked straight road position persists and is shared with the reverse and other lines',()=>{
  const make=(id,names)=>({...route(id,id,{heading:'',stops:names.map((n,i)=>stop(n,'甲路',i?'直行':''))}),period:'2013'});
  const a=make('source',['甲','乙']),b=make('another',['乙','甲']),loc=C.junctionPickLocations(a)[0];loc.fraction=.25;
  const j={id:'picked',period:'2013',name:'甲乙间路口',shape:'straight',arms:[{slot:'front',angle:0,road:'甲路',station:'甲'},{slot:'back',angle:180,road:'甲路',station:'乙'}],locations:[loc]};
  const topo=C.validateTopology({junctions:[j],separations:[]});assert.equal(topo.junctions[0].locations[0].fraction,.25);
  assert.equal(C.locationMatch(topo.junctions[0].locations[0],C.junctionPickLocations(b)[0]).fraction,.75);
  const t=C.deriveTopology([a,b],topo);
  for(const [r,expected] of [[a,.25],[b,.75]]){
    const m=D.buildOverlayWithTopology(r,t),s=m.layers[0].chunk.segments[0],p=s.points[s.confirmedJunctions[0].vertex],start=s.points[0],end=s.points.at(-1);
    assert.equal(s.confirmedJunctions[0].id,'picked');assert.ok(Math.abs(Math.hypot(p.x-start.x,p.y-start.y)/Math.hypot(end.x-start.x,end.y-start.y)-expected)<1e-6);
  }
});

test('junction picked before entering roads round-trips without modifying stations and later matches its recorded road change',()=>{
  const r={...route('pending-loc','12',{heading:'',stops:[stop('甲',''),stop('乙',''),stop('丙','')]}),period:'2013'};
  const loc=C.junctionPickLocations(r)[0],j={id:'pending-j',period:'2013',name:'甲乙之间',shape:'bend',arms:[{slot:'front',angle:0,road:'甲路',station:'甲'},{slot:'back',angle:270,road:'乙路',station:'乙'}],locations:[loc]};
  const p=C.validateProject({...C.blank(),routes:[r],topology:{junctions:[j],separations:[]}});
  assert.equal(p.routes[0].outbound.stops[0].road,'');assert.equal(p.topology.junctions[0].locations[0].afterStation,'乙');
  const later={...r,outbound:{heading:'',stops:[stop('甲','甲路'),stop('乙','乙路','右转'),stop('丙','乙路','直行')]}};
  const e=C.junctionOccurrences([later])[0];
  assert.equal(C.matchJunctionEvent(p.topology.junctions,e).match.id,j.id);
  assert.ok(D.buildOverlayWithTopology(later,C.deriveTopology([later],p.topology)).layers.some(l=>l.chunk.segments.some(s=>s.confirmedJunctions?.some(m=>m.id===j.id))));
});

test('local repair finds both 2013 routes on Shanzhang Road even with no existing station/junction conflict',()=>{
  const routes=require('./fixtures/network-2013-1-2.json'),t=C.deriveTopology(routes,{junctions:[],separations:[]}),m=D.buildOverlayNetworkSchematic(routes,t);
  assert.equal(m.components.length,2);
  const locs=C.junctionRepairCandidates(routes,['汕樟路'],'2013年资料');
  assert.deepEqual(new Set(locs.map(l=>l.number)),new Set(['1','2']));
  assert.ok(locs.some(l=>l.number==='1'&&l.from==='长平路'&&l.to==='汕樟路'));
  assert.ok(locs.some(l=>l.number==='2'&&l.from==='金砂中路'&&l.to==='汕樟路'));
  assert.ok(locs.some(l=>l.number==='2'&&l.to==='中山路'));
  assert.equal(C.junctionRepairCandidates(routes,['汕樟路'],'别的时期').length,0);
});

test('explicit local junction registers a through point on the incoming road of a turn and aligns only confirmed routes',()=>{
  const a={...route('repair-a','1',{heading:'',stops:[stop('甲站','共同路'),stop('甲终点','甲路','右转')]}),period:'2013'};
  const b={...route('repair-b','2',{heading:'',stops:[stop('乙站','共同路'),stop('乙终点','乙路','左转')]}),period:'2013'};
  const c={...route('repair-c','3',{heading:'',stops:[stop('丙站','共同路'),stop('丙终点','丙路','左转')]}),period:'2013'};
  const routes=[a,b,c],before=JSON.stringify(routes),locs=[a,b].map(r=>({...C.junctionPickLocations(r)[0],passageRoad:'共同路',fraction:.5}));
  const j={id:'local-repair',period:'2013',name:'共同路局部路口',shape:'straight',arms:[{slot:'front',angle:0,road:'共同路',station:''},{slot:'back',angle:180,road:'共同路',station:''}],locations:locs};
  const t=C.deriveTopology(routes,C.validateTopology({junctions:[j],separations:[]}));
  assert.ok(!t.automatic.some(g=>g.refs.some(e=>e.manualId===j.id))); // original turns were not falsely reclassified
  for(const r of [a,b]){
    const s=D.buildOverlayWithTopology(r,t).layers[0].chunk.segments[0],m=s.confirmedJunctions.find(m=>m.id===j.id);
    assert.ok(m);assert.equal(s.edgeRoads[m.vertex-1],'共同路');assert.equal(s.edgeRoads[m.vertex],'共同路');
    assert.equal(s.edgeRoads.at(-1),r.outbound.stops[1].road);
  }
  const m=D.buildOverlayNetworkSchematic(routes,t);assert.ok(m.components.some(c=>c.routeIds.includes(a.id)&&c.routeIds.includes(b.id)&&!c.routeIds.includes('repair-c')));
  assert.ok(m.junctionStatus.some(v=>v.id===j.id&&v.locations===1));assert.equal(JSON.stringify(routes),before);
});

test('a nearby map tap snaps to the exact finite crossing, not one road projection',()=>{
  const edges=[
    {a:{x:0,y:40},b:{x:100,y:40},road:'甲路',lanes:[]},
    {a:{x:60,y:0},b:{x:60,y:100},road:'乙路',lanes:[]},
    {a:{x:0,y:44},b:{x:48,y:44},road:'并行短路',lanes:[]},
    {a:{x:66,y:60},b:{x:66,y:100},road:'未延伸道路',lanes:[]}
  ];
  const hit=D.snapNetworkCrossing(edges,{x:64,y:43},12);
  assert.deepEqual(hit.point,{x:60,y:40});
  assert.deepEqual(new Set(hit.edges.map(e=>e.road)),new Set(['甲路','乙路']));
  assert.equal(D.snapNetworkCrossing(edges,{x:80,y:40},8),null);
  assert.equal(D.snapNetworkCrossing(edges,{x:60,y:40},12,()=>false),null);
  const end=D.snapNetworkCrossing([{a:{x:0,y:0},b:{x:10,y:0},road:'A'},{a:{x:10,y:0},b:{x:10,y:20},road:'B'}],{x:11,y:1},3);
  assert.deepEqual(end.point,{x:10,y:0});
});
test('explicit passage at an existing road endpoint stays at that vertex after rebuilding',()=>{
  const r=route('end-pick','9',{heading:'',stops:[stop('甲','甲路'),stop('乙','甲路','直行')]});
  const loc=C.junctionPickLocations(r)[0];
  for(const fraction of [0,1]){
    const rule={id:'endpoint',period:C.periodKey(r),name:'端点',shape:'straight',arms:[{slot:'front',angle:0,road:'甲路',station:'甲'},{slot:'back',angle:180,road:'甲路',station:'乙'}],locations:[{...loc,passageRoad:'甲路',fraction}]};
    const t=C.validateTopology({junctions:[rule],separations:[]}),model=D.buildOverlayWithTopology(r,C.deriveTopology([r],t));
    const seg=model.layers.flatMap(l=>l.chunk.segments).find(s=>s.confirmedJunctions?.length);
    assert.ok(seg);assert.equal(seg.confirmedJunctions[0].vertex,fraction===0?0:seg.points.length-1);
    assert.ok(seg.points.every((p,i)=>i===0||Math.hypot(p.x-seg.points[i-1].x,p.y-seg.points[i-1].y)>0));
  }
});
