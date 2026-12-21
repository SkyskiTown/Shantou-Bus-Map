"""Convert a licensed province extract to Overpass-style road JSON using exact OSM boundaries.
Requires osmium-tool, pyosmium and shapely. Never substitutes fabricated geometries.
"""
import json, re, subprocess, sys
from pathlib import Path
import osmium
from shapely.geometry import shape, mapping, LineString
from shapely.ops import unary_union

SOURCE=Path(sys.argv[1]).resolve()
WORK=Path(sys.argv[2]).resolve()
WORK.mkdir(parents=True,exist_ok=True)
IDS={3283307,3283308}

def run(*args):
    subprocess.run(['osmium',*map(str,args)],check=True)

boundary_pbf=WORK/'boundaries.osm.pbf'
run('getid','--add-referenced',SOURCE,*['r'+str(i) for i in sorted(IDS)],'-o',boundary_pbf,'--overwrite')
config=WORK/'export-config.json'
config.write_text(json.dumps({'attributes':{'id':True,'type':True}}))
export=WORK/'boundary-all.geojson'
run('export','--geometry-types=polygon','--config',config,'-o',export,'--overwrite',boundary_pbf)
features=json.loads(export.read_text())['features']
found={int(f['properties']['@id']):shape(f['geometry']) for f in features if f['properties'].get('@type')=='relation' and int(f['properties']['@id']) in IDS}
if found.keys()!=IDS: raise RuntimeError(f'Expected both district boundary polygons; found {list(found)}')
union=unary_union(list(found.values()))
if union.is_empty or not union.is_valid: raise RuntimeError('District boundary geometry is invalid')
boundary=WORK/'districts.geojson'
boundary.write_text(json.dumps({'type':'Feature','geometry':mapping(union),'properties':{'source':'OSM relations 3283307, 3283308'}}))
local=WORK/'districts.osm.pbf'
run('extract','--polygon',boundary,'--strategy','complete_ways','--output',local,'--overwrite',SOURCE)

bus_ways=set()
class Bus(osmium.SimpleHandler):
    def relation(self,r):
        if r.tags.get('type')=='route' and r.tags.get('route')=='bus':
            bus_ways.update(m.ref for m in r.members if m.type=='w')
Bus().apply_file(str(local))
print('Bus-route way references:',len(bus_ways))
major=re.compile(r'^(trunk|primary|secondary|tertiary)(_link)?$')
elements=[]
class Roads(osmium.SimpleHandler):
    def way(self,w):
        tags=dict(w.tags)
        h=tags.get('highway','')
        if not h or not (major.fullmatch(h) or w.id in bus_ways):return
        if len(w.nodes)<2 or any(not n.location.valid() for n in w.nodes):return
        coords=[(n.lon,n.lat) for n in w.nodes]
        if not LineString(coords).intersects(union):return
        elements.append({'type':'way','id':w.id,'nodes':[n.ref for n in w.nodes], 'geometry':[{'lat':y,'lon':x} for x,y in coords],'tags':{k:v for k,v in tags.items() if k in {'highway','name','name:zh','name:zh-Hans','oneway','bridge','tunnel'}}})
Roads().apply_file(str(local),locations=True,idx='flex_mem')
if not elements: raise RuntimeError('No matching roads extracted')
raw=WORK/'roads.json'
raw.write_text(json.dumps({'generator':'Geofabrik Guangdong PBF / osmium','provider':'https://download.geofabrik.de/asia/china/guangdong.html','elements':elements},ensure_ascii=False))
print('Selected road way count:',len(elements),'named roads:',len({w['tags'].get('name') for w in elements if w['tags'].get('name')}))
print(raw)
