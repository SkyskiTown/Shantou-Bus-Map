const test=require('node:test'),assert=require('node:assert/strict'),C=require('../core.js');
const fixture={elements:[{type:'way',id:1,nodes:[10,11,12],geometry:[{lat:23.37,lon:116.7},{lat:23.37,lon:116.701},{lat:23.37,lon:116.702}],tags:{highway:'primary',name:'测试甲路'}},{type:'way',id:2,nodes:[11,13],geometry:[{lat:23.37,lon:116.701},{lat:23.371,lon:116.701}],tags:{highway:'secondary',name:'测试乙路'}},{type:'way',id:3,nodes:[21,22],geometry:[{lat:23.37,lon:116.701},{lat:23.369,lon:116.701}],tags:{highway:'secondary',name:'测试丙路',bridge:'yes'}}]};
test('OSM conversion preserves names, axis alignment and shared actual node keys',()=>{const p=C.osmToProject(fixture);assert.equal(p.roads.length,3);assert.equal(p.roads[0].name,'测试甲路');const g=C.graph(p);assert.ok(C.shortest(g,'osm:10','osm:13'));assert.equal(C.shortest(g,'osm:10','osm:22'),null);for(const r of p.roads)for(let i=1;i<r.nodes.length;i++)assert.ok(r.nodes[i].x===r.nodes[i-1].x||r.nodes[i].y===r.nodes[i-1].y);assert.equal(p.meta.license,'ODbL 1.0')});
test('manual roads snap to existing vertices and produce connected paths',()=>{let p=C.blank();p.roads.push(C.manualRoad(p,'测试横路',[{x:0,y:0},{x:4,y:0}],'a'));p.roads.push(C.manualRoad(p,'测试竖路',[{x:2,y:0},{x:2,y:4}],'b'));const g=C.graph(p);const a=C.nearestNode(g,0,0),b=C.nearestNode(g,2,4);assert.equal(C.routePath(g,[a.key,b.key]).length,7);p.stops.push({id:'s1',name:'测试站',key:a.key});p.routes.push({id:'r1',name:'测试线路',direction:'单向',color:'#ff0033',waypoints:[a.key,b.key],stopIds:['s1']});assert.deepEqual(C.validate(JSON.parse(JSON.stringify(p))),p)});
test('rejects invalid and diagonal road payloads and invalid references',()=>{assert.throws(()=>C.validate({version:1,roads:[],routes:[],stops:[{id:'s',name:'x',key:'unknown'}]}));assert.throws(()=>C.validate({version:1,roads:[{id:'a',name:'x',nodes:[{key:'a',x:1,y:1},{key:'b',x:2,y:2}]}],stops:[],routes:[]}));assert.throws(()=>C.osmToProject({elements:[],remark:'timed out'}))});
test('route loop and discontinuity',()=>{const g=C.graph(C.osmToProject(fixture));assert.deepEqual(C.routePath(g,['osm:10','osm:13','osm:10']).at(-1),'osm:10');assert.equal(C.routePath(g,['osm:10','osm:22']),null)});

test('whole named corridors are straight, aligned and retain shared junctions',()=>{
  const input=C.osmToProject({elements:[
    {type:'way',id:1,nodes:[1,2,3],geometry:[{lat:23.37,lon:116.70},{lat:23.371,lon:116.705},{lat:23.372,lon:116.71}],tags:{name:'金砂东路',highway:'primary'}},
    {type:'way',id:2,nodes:[2,4,5],geometry:[{lat:23.371,lon:116.705},{lat:23.374,lon:116.706},{lat:23.377,lon:116.707}],tags:{name:'东厦南路',highway:'primary'}}
  ]});
  input.stops.push({id:'s',name:'旧站',key:'osm:1'});
  input.routes.push({id:'r',name:'旧线路',direction:'单向',color:'#123456',waypoints:['osm:1','osm:5'],stopIds:['s']});
  const p=C.schematize(input);
  assert.equal(p.meta.layout,'direction-audited-v4');
  for(const r of p.roads.filter(r=>r.name)){
    assert.ok(r.nodes.every(n=>r.schematicAxis==='h'?n.y===r.schematicTrack:n.x===r.schematicTrack));
    assert.equal(r.schematicTrack%p.meta.gridSpacing,0);
  }
  assert.ok(C.routePath(C.graph(p),p.routes[0].waypoints));
  assert.equal(C.schematize(p),p);
});

test('real initial map: all names and genuine junctions survive corridor straightening',()=>{
  const fs=require('node:fs'),path=require('node:path'),file=path.join(__dirname,'../data/initial.json');
  if(!fs.existsSync(file))return;
  const old=JSON.parse(fs.readFileSync(file,'utf8')),p=C.schematize(old);
  const named=v=>new Set(v.roads.filter(r=>r.name).map(r=>r.name));
  assert.deepEqual(named(p),named(old));assert.ok(named(p).size>=100);
  for(const r of p.roads.filter(r=>r.name)){
    assert.ok(r.schematicAxis==='h'||r.schematicAxis==='v');
    assert.ok(r.nodes.every(n=>r.schematicAxis==='h'?n.y===r.schematicTrack:n.x===r.schematicTrack));
    assert.equal(r.schematicTrack%p.meta.gridSpacing,0);
  }
  for(const [name,rs] of C.namedRoads(p).filter(([name])=>name!=='未命名道路')){
    assert.ok(rs.some(r=>r.nodes.some(n=>n.x!==r.nodes[0].x||n.y!==r.nodes[0].y)),name+' is collapsed');
  }
  const before=C.graph(old),after=C.graph(p),counts=new Map();
  for(const r of old.roads)for(const k of new Set(r.nodes.filter(n=>n.key.startsWith('osm:')).map(n=>n.key)))counts.set(k,(counts.get(k)||0)+1);
  for(const [k,n] of counts)if(n>1)assert.ok(after.nodes.has(k),'lost shared OSM junction '+k);
  const cmp=g=>{const labels=new Map();let idx=0;for(const k of g.nodes.keys()){if(labels.has(k))continue;const q=[k];labels.set(k,idx);while(q.length){for(const e of g.adj.get(q.pop())||[])if(!labels.has(e.to)){labels.set(e.to,idx);q.push(e.to)}}idx++}return labels};
  const a=cmp(before),b=cmp(after),forward=new Map(),reverse=new Map();
  for(const [k,v] of a)if(k.startsWith('osm:')&&b.has(k)){const w=b.get(k);if(forward.has(v))assert.equal(forward.get(v),w,'component split');else forward.set(v,w);if(!reverse.has(w))reverse.set(w,v);}
  // Same-name schematic continuity can merge disconnected source fragments;
  // no original connected component may split.
  assert.ok(new Set(b.values()).size<=new Set(a.values()).size);
  assert.equal(p.meta.continuity.namedRoads,named(old).size);
  assert.ok(p.meta.continuity.internalGaps>0);
  for(const [name,rs] of C.namedRoads(p).filter(([n])=>n!=='未命名道路')){
    assert.equal(rs.length,1,name+' must be a single editable road');
    const r=rs[0],axis=r.schematicAxis==='h'?'x':'y';
    for(let i=1;i<r.nodes.length;i++)assert.ok(r.nodes[i][axis]-r.nodes[i-1][axis]>=0&&r.nodes[i][axis]-r.nodes[i-1][axis]<=1,name+' has an internal gap or discontinuity');
  }
  const shown=p.roads.filter(r=>r.name&&!r.sourceUnconnected||r.schematicContinuity),vg=C.graph({roads:shown}),vc=cmp(vg);
  assert.equal(new Set(vc.values()).size,1,'default shown grid should be one connected network');
  assert.equal(shown.filter(r=>r.name).length+p.meta.continuity.unconnectedNames.length,named(old).size);
  const road=p.roads.find(r=>r.name==='金砂西路');assert.ok(road.schematicGapRanges.length);
  const [lo,hi]=road.schematicGapRanges[0],mid=Math.floor((lo+hi)/2);
  const anchor=road.nodes.find(n=>n.x===mid);assert.ok(anchor,'the former gap needs a selectable node');
  const only=C.graph({roads:[road]});assert.ok(C.shortest(only,road.nodes[0].key,road.nodes.at(-1).key));
});

test('direction audit covers every real road and rejects clear orientation regressions',()=>{
  const source=require('../data/initial.json'),p=C.schematize(source);
  const rows=C.directionAudit(source,p),byName=new Map(rows.map(r=>[r.name,r]));
  assert.equal(rows.length,187);
  const expected={天山北路:'h',华山北路:'h',天山南路:'v',天山路:'v',华山南路:'v',东厦北路:'v',金新北路:'v',湾津西一街:'h',汕北大道:'v',金鸿公路:'v',金洲大桥:'v',东海岸大道:'h',津溪大桥:'h',外砂河大桥:'h',泰兴三街:'h',鄱阳湖路:'h',友谊路:'v',金砂东路:'h',长平路:'h',黄河路:'h',泰山南路:'v',金环南路:'v'};
  for(const [name,axis] of Object.entries(expected))assert.equal(byName.get(name)?.axis,axis,name);
  for(const r of rows)if(r.review==='geographic-axis')assert.equal(r.axis,r.geographicAxis,r.name);
  for(const r of rows)if(r.review==='corridor-exception')assert.ok(['津溪大桥','泰兴三街'].includes(r.name),r.name+' unexplained direction exception');
  assert.equal(new Set(rows.map(r=>r.name)).size,rows.length);
});
