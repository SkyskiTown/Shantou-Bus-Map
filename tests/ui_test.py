"""Local Chromium integration test. Requires playwright and browser executable."""
import json, os
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1280,'height':800},accept_downloads=True)
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    if os.path.exists('data/initial.json'):
        page.goto('http://127.0.0.1:8765/')
        page.wait_for_function("document.getElementById('roadCount').textContent==='187' || +document.getElementById('roadCount').textContent>=100")
        assert page.evaluate("data.meta.layout === 'strict-corridor-v2'")
        assert page.evaluate("data.roads.filter(r=>r.name).every(r=>r.nodes.every(n=>r.schematicAxis==='h'?n.y===r.schematicTrack:n.x===r.schematicTrack))")
        assert page.evaluate("corridorRuns(data.roads).length>100")
        page.screenshot(path='/tmp/shantou-real-grid-test.png')
        page.click('#showConnections')
        assert page.locator('#showConnections').is_checked()
        page.click('#showConnections')
        page.fill('#search','金砂东路')
        page.locator('.result').first.click()
        assert page.locator('#editName').input_value()=='金砂东路'
        page.screenshot(path='/tmp/shantou-real-road-test.png')
        page.click('#rename')
        assert page.locator('#saveState').inner_text()=='已自动保存'
        page.reload()
        page.wait_for_function("document.getElementById('saveState').textContent==='本地数据已载入'")
        assert page.evaluate("data.meta.layout==='strict-corridor-v2'")
        page.evaluate("localStorage.clear()")
        page.click('#centerMap')
        assert not errors,errors
    page.route('**/data/initial.json', lambda route: route.fulfill(status=404, body='not available in fixture'))
    page.goto('http://127.0.0.1:8765/')
    page.locator('#empty').wait_for(state='visible')
    page.locator('[data-mode="road"]').click()
    assert page.locator('#empty').is_hidden()
    b=page.locator('#map').bounding_box();cx=b['x']+b['width']/2;cy=b['y']+b['height']/2
    page.fill('#roadName','测试横路')
    page.mouse.click(cx-60,cy);page.mouse.click(cx+60,cy)
    page.click('#commitRoad');assert page.locator('#roadCount').inner_text()=='1'
    page.fill('#roadName','测试竖路');page.mouse.click(cx,cy);page.mouse.click(cx,cy-60);page.click('#commitRoad');assert page.locator('#roadCount').inner_text()=='2'
    page.locator('[data-mode="stop"]').click();page.fill('#stopName','测试起点');page.mouse.click(cx-60,cy);page.click('#commitStop');assert page.locator('#stopCount').inner_text()=='1'
    page.fill('#stopName','测试终点');page.mouse.click(cx,cy-60);page.click('#commitStop');assert page.locator('#stopCount').inner_text()=='2'
    page.locator('[data-mode="route"]').click();page.fill('#routeName','测试1路');page.mouse.click(cx-60,cy);page.mouse.click(cx,cy-60);page.click('#commitRoute');assert page.locator('#routeCount').inner_text()=='1'
    page.click('#editPath');assert '已选 2 个途经点' in page.locator('#draftInfo').inner_text();page.click('#commitRoute');assert page.locator('#routeCount').inner_text()=='1'
    page.click('#undo');page.click('#redo');assert page.locator('#routeCount').inner_text()=='1'
    with page.expect_download() as d: page.click('#export')
    export=d.value.path();data=json.load(open(export));assert len(data['roads'])==2 and len(data['stops'])==2 and len(data['routes'])==1
    page.reload();page.wait_for_function("document.getElementById('routeCount').textContent==='1'");assert page.locator('#stopCount').inner_text()=='2'
    page.locator('[data-tab="roads"]').click();page.fill('#search','测试横路');assert page.locator('.result').count()==1;page.locator('.result').click();assert page.locator('#editName').input_value()=='测试横路'
    page.screenshot(path='/tmp/shantou-ui-test.png')
    # Desktop and mobile layout; app data is fixture only, never part of deliverable.
    page.set_viewport_size({'width':390,'height':844});page.screenshot(path='/tmp/shantou-mobile-test.png')
    assert page.locator('#map').bounding_box()['width']>300
    assert not errors,errors
    print('PASS: road/stop/route creation, editing, undo/redo, export, reload persistence, search and responsive layout')
    browser.close()
