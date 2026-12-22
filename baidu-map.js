/* Compare user records with live, non-persisted Baidu bus results. Never
 * invent geometry or replace historical records with current services. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;else root.BaiduRouteMatch=api;
})(typeof self!=='undefined'?self:this,function(){
'use strict';
const norm=v=>String(v||'').replace(/[①②③④⑤⑥⑦⑧⑨⑩]/g,c=>'('+('①②③④⑤⑥⑦⑧⑨⑩'.indexOf(c)+1)+')').normalize('NFKC').replace(/\s+/g,'').toUpperCase();
const base=v=>norm(v).replace(/\((?!\d+\))[^()]+\)$/,'');
function routeNumber(v){return norm(v).replace(/路$/,'')}
function lineMatches(number,name){
  const n=routeNumber(number),s=norm(name);
  if(!n||!s)return false;
  return [n,n+'路'].some(p=>s===p||s.startsWith(p+'('));
}
const coords=p=>p&&Number.isFinite(p.lng)&&Number.isFinite(p.lat)&&Math.abs(p.lng)<=180&&Math.abs(p.lat)<=90;
function meters(a,b){
  const x=(a.lng-b.lng)*Math.cos((a.lat+b.lat)*Math.PI/360),y=a.lat-b.lat;
  return 111195*Math.hypot(x,y);
}
function compare(record,provider){
  const rows=record.filter(r=>norm(r.station)),stations=provider.stations||[];
  const rn=rows.map(r=>norm(r.station)),pn=stations.map(s=>norm(s.name)),rb=rn.map(base),pb=pn.map(base);
  const counts=a=>{const m=new Map();for(const s of a)m.set(s,(m.get(s)||0)+1);return m};
  const rc=counts(rb),pc=counts(pb),n=rows.length,m=stations.length;
  const match=(i,j)=>{
    if(rn[i]===pn[j])return 5;
    // Descriptive aliases only; numbered platforms remain distinct.
    if(rb[i]&&rb[i]===pb[j]&&rc.get(rb[i])===1&&pc.get(pb[j])===1)return 2;
    return 0;
  };
  const dp=Array.from({length:n+1},()=>new Uint16Array(m+1));
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--){
    const w=match(i,j);
    dp[i][j]=Math.max(dp[i+1][j],dp[i][j+1],w?dp[i+1][j+1]+w:0);
  }
  const pairs=[];let i=0,j=0;
  while(i<n&&j<m){
    const w=match(i,j);
    if(w&&dp[i][j]===dp[i+1][j+1]+w){pairs.push({recordIndex:i,providerIndex:j,alias:w!==5,record:rows[i],station:stations[j]});i++;j++}
    else if(dp[i+1][j]>=dp[i][j+1])i++;else j++;
  }
  const matched=new Set(pairs.map(p=>p.recordIndex));
  const unused=new Set(pairs.map(p=>p.providerIndex));
  const endpoints=pairs.filter(p=>(p.recordIndex===0&&p.providerIndex===0)||(p.recordIndex===n-1&&p.providerIndex===m-1)).length;
  const complete=n>0&&n===m&&pairs.length===n&&pairs.every(p=>!p.alias);
  return {pairs,complete,score:dp[0][0]+endpoints*5,recordCount:n,
    missing:rows.filter((_,k)=>!matched.has(k)).map(r=>r.station),
    additional:stations.filter((_,k)=>!unused.has(k)).map(s=>s.name),
    // Do not use any path if a direction cannot be identified from its ordered stops.
    usable:n>=2&&pairs.length>=2&&(pairs.length/n>=.45||endpoints===2)&&
      (provider.path||[]).length>=2&&(provider.path||[]).every(coords)};
}
function matchDirections(route,lines){
  const keys=['outbound','inbound'];
  const candidates=lines.filter(l=>lineMatches(route.number,l.name));
  const lists=keys.map(k=>candidates.map((l,i)=>({line:l,index:i,...compare(route[k]?.stops||[],l)}))
    .filter(c=>c.usable).sort((a,b)=>b.score-a.score));
  // Choose distinct directions jointly, rather than guessing from provider order.
  let best=[null,null],score=-1;
  for(const a of [null,...lists[0]])for(const b of [null,...lists[1]]){
    if(a&&b&&a.index===b.index)continue;
    const total=(a?.score||0)+(b?.score||0);
    if(total>score){score=total;best=[a,b]}
  }
  return Object.fromEntries(keys.map((k,i)=>[k,best[i]]));
}
function stationGroups(matches,threshold=120){
  const groups=[],byKey=new Map();
  for(const m of matches){
    if(!coords(m.position))continue;
    const key=JSON.stringify([norm(m.road),norm(m.name)]);
    if(!byKey.has(key))byKey.set(key,[]);
    const siblings=byKey.get(key);
    // No road name: do not merge unrelated records based on a common name.
    let g=norm(m.road)&&siblings.find(s=>s.points.every(p=>meters(p,m.position)<=threshold));
    if(!g){g={name:m.name,road:m.road,position:m.position,points:[],routes:[],conflict:false};siblings.push(g);groups.push(g)}
    g.points.push(m.position);
    if(!g.routes.some(r=>r.id===m.id))g.routes.push({id:m.id,label:m.label,color:m.color});
    if(norm(m.road)&&siblings.length>1)for(const s of siblings)s.conflict=true;
  }
  return groups;
}
return {norm,base,lineMatches,compare,matchDirections,stationGroups,coords,meters};
});
