const test=require('node:test'),assert=require('node:assert/strict'),M=require('../baidu-map.js');
const points=[{lng:116.7,lat:23.35},{lng:116.72,lat:23.37},{lng:116.73,lat:23.38}];
const stop=(station,road='金砂路')=>({station,road});
const line=(name,names,path=points)=>({name,path,stations:names.map((name,i)=>({name,position:points[i%points.length]}))});
test('exact bus number excludes other numbered services and preserves numbered platforms',()=>{
  assert.ok(M.lineMatches('2路','2路（华新—金砂）'));
  assert.ok(M.lineMatches('2','2路'));
  for(const name of ['12路','K2路','2路快线','20路','夜2路'])assert.equal(M.lineMatches('2',name),false);
  assert.equal(M.norm('汕头站①'),M.norm('汕头站（1）'));
  assert.notEqual(M.base('汕头站①'),M.base('汕头站②'));
});
test('matches both actual directions regardless of search result order',()=>{
  const route={number:'2',outbound:{stops:['甲','乙','丙'].map(n=>stop(n))},inbound:{stops:['丙','乙','甲'].map(n=>stop(n))}};
  const f=line('2路(甲—丙)',['甲','乙','丙']),b=line('2路(丙—甲)',['丙','乙','甲'],[...points].reverse());
  const out=M.matchDirections(route,[b,f]);
  assert.equal(out.outbound.line,f);assert.equal(out.inbound.line,b);
  assert.ok(out.outbound.complete&&out.inbound.complete);
});
test('changed stops and aliases never become verified historical geometry',()=>{
  const r=['甲','金砂公园','旧站','丙'].map(n=>stop(n));
  const m=M.compare(r,line('2路',['甲','金砂公园(汕头侨中)','新站','丙']));
  assert.equal(m.complete,false);assert.equal(m.usable,true);
  assert.deepEqual(m.missing,['旧站']);assert.deepEqual(m.additional,['新站']);
  assert.equal(m.pairs[1].alias,true);
  const d=M.compare([stop('汕头站①'),stop('丙')],line('2路',['汕头站②','丙']));
  assert.equal(d.usable,false);
});
test('same-name different roads stay distinct; same road and station merge only nearby coordinates',()=>{
  const marker=(name,road,position,id)=>({name,road,position,id,label:id,color:'#123456'});
  const list=[marker('甲','金砂路',points[0],'1'),marker('甲','金砂路',{lng:116.7001,lat:23.3501},'2'),marker('甲','长平路',points[0],'3'),marker('乙','金砂路',points[0],'4'),marker('甲','金砂路',points[2],'5')];
  const gs=M.stationGroups(list);
  assert.equal(gs.length,4);assert.equal(gs[0].routes.length,2);assert.equal(gs[0].conflict,true);assert.equal(gs[1].conflict,false);assert.equal(gs[3].conflict,true);
});
test('no provider path or unmatched direction means no approximate path',()=>{
  const r={number:'2',outbound:{stops:[stop('甲'),stop('乙')]},inbound:{stops:[stop('乙'),stop('甲')]}};
  assert.equal(M.matchDirections(r,[line('2路',['甲','乙'],[])]).outbound,null);
  assert.equal(M.matchDirections(r,[line('12路',['甲','乙'])]).outbound,null);
  assert.equal(M.matchDirections(r,[line('2路',['甲','其他'])]).outbound,null);
});
