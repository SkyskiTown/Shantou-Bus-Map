/* Orthogonal road network core. OSM node IDs preserve real connectivity. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.GridCore=api})(typeof self!=='undefined'?self:this,function(){
'use strict';
const QUERY='[out:json][timeout:150];rel(id:3283307,3283308);map_to_area->.a;rel(area.a)["type"="route"]["route"="bus"]->.b;(way(area.a)["highway"~"^(trunk|primary|secondary|tertiary)(_link)?$"];way(r.b)(area.a)["highway"];);out body geom;';
const ENDPOINTS=['https://overpass.private.coffee/api/interpreter'];
const blank=()=>({version:1,meta:{title:'汕头公交线网',source:'用户自定义',gridMeters:50,notice:'网格位置仅为示意，不可用于导航。'},roads:[],stops:[],routes:[]});
const pointKey=(x,y)=>`${x},${y}`;
function axial(a,b,prefix,horizontalFirst=true){let x=a.x,y=a.y;const out=[a]; const walk=(axis,target)=>{while((axis==='x'?x:y)!==target){if(axis==='x')x+=Math.sign(target-x);else y+=Math.sign(target-y);out.push({x,y,key:`${prefix}:${x},${y}`})}};if(horizontalFirst){walk('x',b.x);walk('y',b.y)}else{walk('y',b.y);walk('x',b.x)}if(out.length===1){if(a.key!==b.key)out.push(b)}else out[out.length-1]=b;return out;}
function osmToProject(osm,gridMeters=50){if(!osm||!Array.isArray(osm.elements))throw Error('不是有效的 Overpass JSON');if(osm.remark)throw Error('OSM 返回不完整：'+osm.remark);const data=blank(); const ways=osm.elements.filter(w=>w.type==='way'&&Array.isArray(w.nodes)&&Array.isArray(w.geometry)&&w.geometry.length===w.nodes.length&&w.geometry.length>1&&w.tags?.highway);if(!ways.length)throw Error('没有取得道路数据');const coords=ways.flatMap(w=>w.geometry);if(coords.some(p=>!p||!Number.isFinite(p.lat)||!Number.isFinite(p.lon)))throw Error('OSM 道路坐标不完整');let lat0=Infinity,lon0=Infinity,latMax=-Infinity;for(const p of coords){lat0=Math.min(lat0,p.lat);lon0=Math.min(lon0,p.lon);latMax=Math.max(latMax,p.lat);}const cos=Math.cos((lat0+latMax)/2*Math.PI/180);const origin={lat:latMax,lon:lon0};const occupied=new Map();const project=(node,p)=>{const key='osm:'+node;if(occupied.has(key))return occupied.get(key);const pt={key,x:Math.round((p.lon-lon0)*111320*cos/gridMeters),y:Math.round((latMax-p.lat)*111320/gridMeters)};occupied.set(key,pt);return pt};
for(const w of ways){const id='osm-way:'+w.id;const pts=w.nodes.map((n,i)=>project(n,w.geometry[i]));let nodes=[pts[0]];for(let j=1;j<pts.length;j++){const a=pts[j-1],b=pts[j],canonical=a.key<b.key;const e=canonical?axial(a,b,'edge:'+a.key+':'+b.key,Math.abs(b.x-a.x)>=Math.abs(b.y-a.y)):axial(b,a,'edge:'+b.key+':'+a.key,Math.abs(b.x-a.x)>=Math.abs(b.y-a.y)).reverse();nodes.push(...e.slice(1))}if(nodes.length>1)data.roads.push({id,name:w.tags['name:zh-Hans']||w.tags['name:zh']||w.tags.name||'',kind:w.tags.highway,nodes,source:'OpenStreetMap',osmId:w.id,oneway:w.tags.oneway||'no',bridge:w.tags.bridge||'',tunnel:w.tags.tunnel||''});}
data.meta={title:'汕头公交线网',source:'OpenStreetMap contributors',sourceUrl:'https://www.openstreetmap.org/copyright',license:'ODbL 1.0',scope:'金平区、龙湖区；主要道路及 OSM 已收录公交途经道路',downloadedAt:osm.osm3s?.timestamp_osm_base||new Date().toISOString(),gridMeters,origin,notice:'地理道路自动转换为严格直角网格；保留 OSM 节点连接关系。并非官方公交线网，道路、路名及公交关系可能不完整。网格位置可能重叠，不可用于导航。'};return validate(data);}
function validate(p){if(!p||p.version!==1||!Array.isArray(p.roads)||!Array.isArray(p.stops)||!Array.isArray(p.routes))throw Error('无效的线网 JSON 格式');if(p.roads.length>50000||p.stops.length>100000||p.routes.length>10000)throw Error('数据量过大');if(p.meta&&typeof p.meta!=='object')throw Error('无效的地图信息');const ids=new Set(),keys=new Map();const text=(s)=>typeof s==='string'&&s.length<=500;for(const r of p.roads){if(!r||!text(r.id)||!r.id||ids.has(r.id)||!text(r.name)||!Array.isArray(r.nodes)||r.nodes.length<2||r.nodes.length>500000)throw Error('道路格式或 ID 无效');ids.add(r.id);let prev;for(const n of r.nodes){if(!n||!text(n.key)||!n.key||!Number.isInteger(n.x)||!Number.isInteger(n.y)||Math.abs(n.x)>200000||Math.abs(n.y)>200000)throw Error('网格节点无效');const old=keys.get(n.key);if(old&&(old.x!==n.x||old.y!==n.y))throw Error('同一节点坐标不一致');keys.set(n.key,n);if(prev&&(prev.x!==n.x&&prev.y!==n.y))throw Error('道路含非直角线段');prev=n;}}
const stopIds=new Set();for(const s of p.stops){if(!s||!text(s.id)||!s.id||ids.has(s.id)||!text(s.name)||!s.name.trim()||!keys.has(s.key))throw Error('站点无效或不在道路上');ids.add(s.id);stopIds.add(s.id)}for(const r of p.routes){if(!r||!text(r.id)||!r.id||ids.has(r.id)||!text(r.name)||!r.name.trim()||!/^#[\da-fA-F]{6}$/.test(r.color)||!Array.isArray(r.waypoints)||r.waypoints.length<2||r.waypoints.some(k=>!keys.has(k))||!Array.isArray(r.stopIds)||r.stopIds.some(id=>!stopIds.has(id)))throw Error('线路格式无效');ids.add(r.id)}return p;}
function graph(data){const nodes=new Map(),adj=new Map(),edges=new Map();function connect(a,b,r){nodes.set(a.key,a);nodes.set(b.key,b);if(a.key===b.key)return;const k=a.key<b.key?a.key+'|'+b.key:b.key+'|'+a.key;const w=Math.max(.001,Math.abs(a.x-b.x)+Math.abs(a.y-b.y));if(!edges.has(k))edges.set(k,{key:k,a,b,roadId:r.id});function add(x,y){if(!adj.has(x.key))adj.set(x.key,[]);if(!adj.get(x.key).some(e=>e.to===y.key))adj.get(x.key).push({to:y.key,w,key:k})}add(a,b);add(b,a);}
for(const r of data.roads){for(let i=1;i<r.nodes.length;i++)connect(r.nodes[i-1],r.nodes[i],r)}return {nodes,adj,edges};}
function shortest(g,start,end){if(!g.nodes.has(start)||!g.nodes.has(end))return null;if(start===end)return [start];const dist=new Map([[start,0]]),prev=new Map();const heap=[];const push=(e)=>{heap.push(e);let i=heap.length-1;while(i>0){let p=(i-1)>>1;if(heap[p][0]<=e[0])break;heap[i]=heap[p];i=p}heap[i]=e};const pop=()=>{const v=heap[0],last=heap.pop();if(heap.length){let i=0;while(i*2+1<heap.length){let j=i*2+1;if(j+1<heap.length&&heap[j+1][0]<heap[j][0])j++;if(heap[j][0]>=last[0])break;heap[i]=heap[j];i=j}heap[i]=last}return v};push([0,start]);while(heap.length){const [d,u]=pop();if(d!==dist.get(u))continue;if(u===end){const path=[end];while(path[0]!==start)path.unshift(prev.get(path[0]));return path}for(const e of g.adj.get(u)||[]){const nd=d+e.w;if(nd<(dist.get(e.to)??Infinity)){dist.set(e.to,nd);prev.set(e.to,u);push([nd,e.to])}}}return null;}
function routePath(g,waypoints){let path=[];for(let i=1;i<waypoints.length;i++){const s=shortest(g,waypoints[i-1],waypoints[i]);if(!s)return null;path.push(...(i===1?s:s.slice(1)))}return path;}
function namedRoads(data){const groups=new Map();for(const r of data.roads){const n=r.name||'未命名道路';if(!groups.has(n))groups.set(n,[]);groups.get(n).push(r)}return [...groups.entries()].sort((a,b)=>a[0].localeCompare(b[0],'zh-CN'));}
function nearestNode(g,x,y,max=Infinity){let best=null,dist=max*max;for(const n of g.nodes.values()){const d=(n.x-x)**2+(n.y-y)**2;if(d<=dist){dist=d;best=n}}return best;}
function manualRoad(data,name,points,id){if(!name.trim()||points.length<2)throw Error('请输入路名，并至少绘制两个点');const g=graph(data),byPos=new Map();for(const node of g.nodes.values())if(!byPos.has(pointKey(node.x,node.y)))byPos.set(pointKey(node.x,node.y),node);const existing=(p)=>byPos.get(pointKey(p.x,p.y))||{...p,key:'grid:'+pointKey(p.x,p.y)};let nodes=[existing(points[0])];for(let i=1;i<points.length;i++){const a=nodes[nodes.length-1],b=existing(points[i]);if(a.x===b.x&&a.y===b.y)continue;nodes.push(...axial(a,b,id,true).slice(1).map(existing))}if(nodes.length<2)throw Error('道路长度过短');return {id,name:name.trim(),kind:'custom',source:'用户自定义',nodes};}
// Layout a whole named corridor on ONE shared grid row or column.
// OSM node identity remains authoritative for connectivity, even at coincident pixels.
function schematize(input){
  if(input.meta?.layout==='strict-corridor-v2'||!input.roads.some(r=>r.id.startsWith('osm-way:')))return input;
  validate(input);
  const spacing=6;
  const families=[
    ['h','金砂西路','金砂中路','金砂东路','金砂东路辅路'],
    ['h','长平路','长平东路'],
    ['h','中山中路','中山东路','中山东路辅道'],
    ['h','金凤西路','金凤中路','金凤东路','金凤路','金凤中路辅路','金凤东路辅路','金凤大桥','大港河桥'],
    ['v','东厦南路','东厦北路'],['v','金新南路','金新北路'],
    ['v','华山南路','华山北路'],['v','天山南路','天山路','天山北路'],
    ['v','嵩山路','嵩山南路','嵩山北路'],['v','泰山南路','泰山中路','泰山北路','泰山长江高架桥','泰山长平高架桥'],
    ['v','金环南路','金环北路','金环高架桥'],['v','龙眼南路','龙眼北路'],
    ['v','韶山路','韶山南路'],['v','西港路','西港路辅路','西港路铺路'],
    ['h','中阳大道快速路','中阳大道辅道','中阳隧道'],
    ['h','东海岸大道'],['h','金鸿公路'],['h','汕北大道'],['h','金津大桥'],
    ['h','黄河路','黄河高架桥'],['h','杏花路','杏花桥']
  ];
  const aliases=new Map();for(const [axis,...names] of families)for(const n of names)aliases.set(n,{name:names[0],axis});
  const references=new Set([...input.stops.map(s=>s.key),...input.routes.flatMap(r=>r.waypoints),...input.roads.filter(r=>!r.id.startsWith('osm-way:')).flatMap(r=>r.nodes.map(n=>n.key))]);
  const groups=new Map(),membership=new Map(),oldNodes=new Map(),retained=new Map();
  for(const r of input.roads){
    const osm=r.id.startsWith('osm-way:'),alias=aliases.get(r.name),group=osm&&r.name?(alias?.name||r.name):null;
    // Discard the former stair-step interpolation; keep all genuine nodes,
    // editable user vertices and referenced nodes.
    const pts=r.nodes.filter((n,i)=>!osm||n.key.startsWith('osm:')||references.has(n.key)||i===0||i===r.nodes.length-1);
    retained.set(r.id,pts);
    let item=group&&groups.get(group);
    if(group&&!item){item={name:group,axis:alias?.axis,pts:new Map(),priority:0};groups.set(group,item)}
    if(item)item.priority=Math.max(item.priority, /trunk|primary/.test(r.kind)?3:/secondary/.test(r.kind)?2:1);
    for(const n of pts){
      oldNodes.set(n.key,n);
      if(item){item.pts.set(n.key,n);if(!membership.has(n.key))membership.set(n.key,new Set());membership.get(n.key).add(item);}
    }
  }
  const median=values=>{const a=values.slice().sort((x,y)=>x-y),i=Math.floor(a.length/2);return a.length%2?a[i]:(a[i-1]+a[i])/2};
  for(const item of groups.values()){
    const ps=[...item.pts.values()],mx=ps.reduce((s,n)=>s+n.x,0)/ps.length,my=ps.reduce((s,n)=>s+n.y,0)/ps.length;
    let xx=0,yy=0,xy=0;for(const n of ps){xx+=(n.x-mx)**2;yy+=(n.y-my)**2;xy+=(n.x-mx)*(n.y-my)}
    if(!item.axis){const angle=.5*Math.atan2(2*xy,xx-yy);item.axis=mx>370&&my>200?(angle<0?'h':'v'):(Math.abs(angle)<=Math.PI/4?'h':'v')}
    item.anchor=median(ps.map(n=>item.axis==='h'?n.y:n.x));
  }
  function tracks(axis){
    const a=[...groups.values()].filter(g=>g.axis===axis).sort((l,r)=>l.anchor-r.anchor||r.priority-l.priority||l.name.localeCompare(r.name,'zh-CN'));
    let previous=null;
    for(const g of a){
      g.track=previous?previous.track+spacing*Math.max(1,Math.round((g.anchor-previous.anchor)/12)):0;
      previous=g;
    }
    // Monotone interpolation for points not sitting on a named perpendicular road.
    const anchors=[];for(const g of a){let p=anchors.at(-1);if(p&&p.src===g.anchor){p.values.push(g.track);p.dst=median(p.values)}else anchors.push({src:g.anchor,dst:g.track,values:[g.track]})}
    return val=>{
      if(!anchors.length)return Math.round(val);
      let i=anchors.findIndex(p=>p.src>=val);
      if(i===0)return Math.round(anchors[0].dst-(anchors[0].src-val)*.5);
      if(i===-1){const l=anchors.at(-1);return Math.round(l.dst+(val-l.src)*.5)}
      const l=anchors[i-1],r=anchors[i];return Math.round(l.dst+(val-l.src)*(r.dst-l.dst)/(r.src-l.src));
    };
  }
  const mapX=tracks('v'),mapY=tracks('h');
  const placed=new Map();
  for(const n of oldNodes.values()){
    const options=[...(membership.get(n.key)||[])].sort((a,b)=>b.priority-a.priority||Math.abs(a.anchor-(a.axis==='h'?n.y:n.x))-Math.abs(b.anchor-(b.axis==='h'?n.y:n.x))||a.name.localeCompare(b.name,'zh-CN'));
    placed.set(n.key,{key:n.key,x:options.find(g=>g.axis==='v')?.track??mapX(n.x),y:options.find(g=>g.axis==='h')?.track??mapY(n.y)});
  }
  // Make very short named features visible rather than collapsing them to a point.
  for(const item of groups.values()){
    const points=[...item.pts.values()].map(n=>placed.get(n.key));
    if(points.length>1&&points.every(n=>(item.axis==='h'?n.x:n.y)===(item.axis==='h'?points[0].x:points[0].y)))item.shortEnd=points.at(-1).key;
  }
  const junctions=new Set(), occurrences=new Map();
  for(const pts of retained.values())for(const n of new Set(pts.map(n=>n.key))){if(occurrences.has(n))junctions.add(n);else occurrences.set(n,true)}
  const roads=[],links=new Map(),edgeIds=new Map();
  function expanded(pts,id){
    const out=[pts[0]];
    for(let i=1;i<pts.length;i++){
      const a=pts[i-1],b=pts[i],forward=a.key<b.key,pair=forward?a.key+'|'+b.key:b.key+'|'+a.key;
      if(!edgeIds.has(pair))edgeIds.set(pair,edgeIds.size+1);const prefix='s2:'+edgeIds.get(pair);
      const h=Math.abs(a.x-b.x)>=Math.abs(a.y-b.y);
      const ns=forward?axial(a,b,prefix,h):axial(b,a,prefix,h).reverse();
      out.push(...ns.slice(1));
    }
    // Preserve short ways connecting separate OSM identities even at the same point.
    if(out.length===1)out.push({...out[0]});
    return out;
  }
  for(const r of input.roads){
    const item=r.id.startsWith('osm-way:')&&r.name?groups.get(aliases.get(r.name)?.name||r.name):null;
    let pts=retained.get(r.id).map(n=>placed.get(n.key));
    if(item){
      pts=pts.map(n=>{
        const x=item.axis==='v'?item.track:n.x+(item.shortEnd===n.key?2:0),y=item.axis==='h'?item.track:n.y+(item.shortEnd===n.key?2:0);
        if(x===n.x&&y===n.y)return n;
        const point={key:'track:'+item.name+':'+n.key,x,y};
        if(!links.has(point.key))links.set(point.key,{id:'join:'+point.key,name:'',kind:'schematic_join',source:'OpenStreetMap',schematicJoin:true,nodes:expanded([n,point],'join:'+point.key)});
        return point;
      });
    }else if(r.id.startsWith('osm-way:')){
      // Keep only real junctions, endpoints and referenced vertices for unnamed connectors.
      // A long connector needs one deliberate right-angle turn, not repeated stair steps.
      pts=pts.filter((n,i)=>i===0||i===pts.length-1||references.has(n.key)||membership.has(n.key)||junctions.has(n.key));
    }
    roads.push({...r, ...(item?{schematicAxis:item.axis,schematicTrack:item.track}:{}),nodes:expanded(pts,r.id)});
  }
  // Some separate OSM lanes of a tiny named street can each collapse independently.
  // Give a wholly collapsed name a short visible schematic segment, never a new intersection.
  const byName=new Map();for(const r of roads)if(r.schematicAxis&&r.name){if(!byName.has(r.name))byName.set(r.name,[]);byName.get(r.name).push(r)}
  for(const rs of byName.values())if(rs.every(r=>r.nodes.every(n=>n.x===r.nodes[0].x&&n.y===r.nodes[0].y))){
    const r=rs[0],n=r.nodes.at(-1),end={key:'short:'+r.id,x:n.x+(r.schematicAxis==='h'?2:0),y:n.y+(r.schematicAxis==='v'?2:0)};
    r.nodes.push(...expanded([n,end],r.id).slice(1));
  }
  roads.push(...links.values());
  const p={...input,roads,meta:{...input.meta,layout:'strict-corridor-v2',gridSpacing:spacing,gridMeters:null,sourceRoadCount:input.roads.length,focus:{x:mapX(284),y:mapY(220)},notice:'严格井字形示意图：具名道路按整条道路对齐统一网格，保留原始连接关系。道路走向、跨线位置和距离经过简化；视觉交叉不一定是实际路口，不可用于导航。'}};
  return validate(p);
}

return {QUERY,ENDPOINTS,blank,axial,osmToProject,schematize,validate,graph,shortest,routePath,namedRoads,nearestNode,manualRoad,pointKey};});
