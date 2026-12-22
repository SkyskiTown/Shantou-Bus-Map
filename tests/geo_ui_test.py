"""Mock the official provider interface, never contact Baidu or AMap or use real credentials."""
import json
from urllib.parse import parse_qs,urlsplit
from playwright.sync_api import sync_playwright, expect

MOCK = """
(()=>{
 const el=()=>document.getElementById('provider-map');
 class Point{constructor(lng,lat){Object.assign(this,{lng,lat})}}
 class Size{constructor(width,height){Object.assign(this,{width,height})}}
 class Map{constructor(){el().dataset.initialized='yes'}centerAndZoom(){}enableScrollWheelZoom(){}enableDragging(){}enablePinchToZoom(){}addControl(){}
 clearOverlays(){el().replaceChildren()} addOverlay(o){const div=document.createElement('div');div.className=o.type;div.dataset.path=JSON.stringify(o.path||[]);div.dataset.color=o.options?.strokeColor||'';div.dataset.style=o.options?.strokeStyle||'';div.dataset.texture=String(!!o.options?.strokeTexture);el().append(div)}
 setViewport(p){el().dataset.viewport=p.length}}
 class Polyline{constructor(path,options){Object.assign(this,{type:'mock-polyline',path,options})}}
 class Marker{constructor(p,options){Object.assign(this,{type:'mock-marker',path:[p],options})}setLabel(){}addEventListener(){}}
 class Icon{} class Label{setStyle(){}} class NavigationControl{} class ScaleControl{}
 const route=(name,stations,reverse)=>{
   const pts=stations.map((s,i)=>new Point(116.70+(reverse?stations.length-1-i:i)*.01,23.35+(reverse?stations.length-1-i:i)*.01));
   return {name,company:'甲公司',getNumBusStations:()=>stations.length,getBusStation:i=>({name:stations[i],position:pts[i]}),getPath:()=>pts}
 };
 class BusLineSearch{
   setGetBusListCompleteCallback(cb){this.list=cb}setGetBusLineCompleteCallback(cb){this.line=cb}
   getBusList(n){
     const is2=n==='2路',num=n.replace('路',''),a=is2?['甲','乙','丙']:['丁','现行新增站','戊'];
     const result=[route(num+'路(回程)',[...a].reverse(),true),route(num+'路(去程)',a,false),route('12路(去程)',a,false)];
     this.list({getNumBusList:()=>result.length,getBusListItem:i=>result[i]});
   }
   getBusLine(item){this.line(item)}
 }
 window.BMap={Point,Size,Map,Polyline,Marker,Icon,Label,NavigationControl,ScaleControl,BusLineSearch};
 // A provider loaded in this frame cannot access editor-origin storage or DOM.
 try{parent.document;el().dataset.parentAccess='yes'}catch(e){el().dataset.parentAccess='blocked'}
 try{localStorage.length;el().dataset.storageAccess='yes'}catch(e){el().dataset.storageAccess='blocked'}
 window.geoBaiduReady();
})();
"""

AMAP_MOCK = """
(()=>{
 const el=()=>document.getElementById('provider-map');
 class LngLat{constructor(lng,lat){Object.assign(this,{lng,lat})}getLng(){return this.lng}getLat(){return this.lat}}
 class Map{constructor(id,options){el().dataset.mapMode=options.viewMode}addControl(){}
 clearMap(){el().replaceChildren()}
 add(o){const div=document.createElement('div');div.className=o.type;div.dataset.path=JSON.stringify(o.options.path||[]);div.dataset.color=o.options.strokeColor||'';div.dataset.style=o.options.strokeStyle||'';div.dataset.arrow=String(!!o.options.showDir);el().append(div)}
 setFitView(){el().dataset.fit='yes'}}
 class Polyline{constructor(options){Object.assign(this,{type:'mock-polyline',options})}}
 class Marker{constructor(options){Object.assign(this,{type:'mock-marker',options})}setLabel(){}on(){}}
 class Pixel{} class ToolBar{} class Scale{}
 const route=(name,names,reverse)=>{
   const stops=names.map((name,i)=>({name,location:new LngLat(116.60+(reverse?names.length-1-i:i)*.01,23.30+(reverse?names.length-1-i:i)*.01)}));
   return {name,company:'甲公司',via_stops:stops,path:stops.map(s=>s.location)}
 };
 class LineSearch{
   constructor(opts){if(opts.city!=='汕头市'||opts.extensions!=='all')throw Error('incorrect search options')}
   search(n,cb){
     const a=n==='2路'?['甲','乙','丙']:['丁','现行新增站','戊'];
     cb('complete',{info:'OK',lineInfo:[route(n+'(回程)',[...a].reverse(),true),route(n+'(去程)',a,false),route('12路(去程)',a,false)]});
   }
 }
 window.AMap={Map,Polyline,Marker,Pixel,ToolBar,Scale,LineSearch,plugin:(plugins,cb)=>cb()};
 el().dataset.securityValid=String(window._AMapSecurityConfig?.securityJsCode==='mock-amap-security');
 try{parent.document;el().dataset.parentAccess='yes'}catch(e){el().dataset.parentAccess='blocked'}
 try{localStorage.length;el().dataset.storageAccess='yes'}catch(e){el().dataset.storageAccess='blocked'}
 window.geoAmapReady();
})();
"""

def route(id,number,period,stops):
    def direction(names):
        return {"heading":"","stops":[{"station":n,"road":"金砂路","movement":"" if i==0 else "直行"} for i,n in enumerate(names)]}
    return {"id":id,"number":number,"period":period,"company":"甲公司","start":stops[0],"end":stops[-1],"outbound":direction(stops),"inbound":direction(stops[::-1])}

with sync_playwright() as p:
    browser=p.chromium.launch(headless=True)
    context=browser.new_context(viewport={"width":1366,"height":950})
    requests=[]
    def handle(r):
        requests.append(r.request.url)
        assert parse_qs(urlsplit(r.request.url).query)["ak"]==["fake-test-map-AK"]
        r.fulfill(status=200,content_type="application/javascript",body=MOCK)
    context.route("https://api.map.baidu.com/api?**",handle)
    amap_requests=[]
    def handle_amap(r):
        amap_requests.append(r.request.url)
        assert parse_qs(urlsplit(r.request.url).query)["key"]==["mock-amap-key"]
        assert "mock-amap-security" not in r.request.url
        r.fulfill(status=200,content_type="application/javascript",body=AMAP_MOCK)
    context.route("https://webapi.amap.com/maps?**",handle_amap)
    page=context.new_page()
    page.goto("http://127.0.0.1:8765/")
    year=page.evaluate("new Date().getFullYear()")
    data={"format":"shantou-bus-route-records","version":1,"routes":[route("r2","2",str(year),["甲","乙","丙"]),route("r4","4","2018年版",["丁","旧站","戊"])]}
    page.evaluate("(data)=>localStorage.setItem('shantou-bus-route-records-v1',JSON.stringify(data))",data)
    page.reload()
    page.click("#tab-diagram")
    expect(page.locator("#diagram-geo")).to_have_attribute("aria-pressed","true")
    expect(page.locator("#geo-direction")).to_have_value("both")
    assert not requests
    expect(page.locator("#geo-provider")).to_have_value("amap")
    expect(page.locator("#geo-security")).to_be_visible()
    page.select_option("#geo-provider","baidu")
    expect(page.locator("#geo-security")).to_be_hidden()
    before=page.evaluate("localStorage.getItem('shantou-bus-route-records-v1')")
    page.fill("#geo-ak","fake-test-map-AK")
    page.click("#geo-connect")
    frame=page.frame_locator("#geo-map iframe")
    expect(page.locator("#geo-status")).to_contain_text("现行站序相符 2 个方向",timeout=30000)
    expect(page.locator("#geo-status")).to_contain_text("现行参考 2 个方向")
    expect(frame.locator("#provider-map")).to_have_attribute("data-parent-access","blocked")
    expect(frame.locator("#provider-map")).to_have_attribute("data-storage-access","blocked")
    expect(frame.locator(".mock-polyline[data-style=solid]")).to_have_count(2)
    expect(frame.locator(".mock-polyline[data-style=dashed]")).to_have_count(2)
    expect(frame.locator(".mock-polyline[data-texture=true]")).to_have_count(4)
    expect(page.locator("#geo-results")).to_contain_text("旧站")
    expect(page.locator("#geo-results")).to_contain_text("现行新增站")
    assert page.locator("#geo-ak").input_value()==""
    assert page.evaluate("localStorage.getItem('shantou-bus-route-records-v1')")==before
    assert not page.evaluate("JSON.stringify(localStorage).includes('fake-test-map-AK')")
    page.uncheck("#geo-references")
    expect(frame.locator(".mock-polyline")).to_have_count(2)
    page.select_option("#geo-direction","outbound")
    expect(frame.locator(".mock-polyline")).to_have_count(1)
    page.select_option("#network-route","saved:r4")
    expect(frame.locator(".mock-polyline")).to_have_count(0)
    page.check("#geo-references")
    expect(frame.locator(".mock-polyline[data-style=dashed]")).to_have_count(1)
    page.click("#diagram-network")
    expect(page.locator("#diagram-canvas")).to_be_visible()
    page.click("#diagram-geo")
    expect(page.locator("#geo-map")).to_be_visible()
    page.click("#geo-disconnect")
    expect(page.locator("#geo-map iframe")).to_have_count(0)
    assert len(requests)==1
    page.reload()
    page.click("#tab-diagram")
    expect(page.locator("#geo-map iframe")).to_have_count(0)
    assert len(requests)==1
    expect(page.locator("#geo-provider")).to_have_value("amap")
    assert not amap_requests
    page.fill("#geo-ak","mock-amap-key")
    page.click("#geo-connect")
    expect(page.locator("#geo-status")).to_contain_text("安全密钥")
    assert not amap_requests
    page.fill("#geo-security","mock-amap-security")
    page.click("#geo-connect")
    frame=page.frame_locator("#geo-map iframe")
    expect(page.locator("#geo-status")).to_contain_text("现行站序相符 2 个方向",timeout=30000)
    expect(page.locator("#geo-status")).to_contain_text("现行参考 2 个方向")
    expect(frame.locator("#provider-map")).to_have_attribute("data-security-valid","true")
    expect(frame.locator("#provider-map")).to_have_attribute("data-map-mode","2D")
    expect(frame.locator("#provider-map")).to_have_attribute("data-parent-access","blocked")
    expect(frame.locator("#provider-map")).to_have_attribute("data-storage-access","blocked")
    expect(frame.locator(".mock-polyline[data-style=solid]")).to_have_count(2)
    expect(frame.locator(".mock-polyline[data-style=dashed]")).to_have_count(2)
    expect(frame.locator(".mock-polyline[data-arrow=true]")).to_have_count(4)
    expect(page.locator("#geo-results")).to_contain_text("高德现行新增或未匹配站")
    assert page.locator("#geo-ak").input_value()=="" and page.locator("#geo-security").input_value()==""
    assert not page.evaluate("JSON.stringify(localStorage).includes('mock-amap-')")
    assert page.evaluate("localStorage.getItem('shantou-bus-route-records-v1')")==before
    page.select_option("#geo-direction","inbound")
    expect(frame.locator(".mock-polyline")).to_have_count(2)
    page.select_option("#network-route","saved:r2")
    expect(frame.locator(".mock-polyline[data-style=solid]")).to_have_count(1)
    page.click("#geo-fit")
    expect(frame.locator("#provider-map")).to_have_attribute("data-fit","yes")
    page.select_option("#geo-provider","baidu")
    expect(page.locator("#geo-map iframe")).to_have_count(0)
    expect(page.locator("#geo-security")).to_be_hidden()
    assert page.locator("#geo-ak").input_value()==""
    assert len(amap_requests)==1 and len(requests)==1
    browser.close()
print("Baidu and AMap mock browser checks passed.")
