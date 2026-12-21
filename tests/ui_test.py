"""Real browser acceptance test for the route-only editor."""
import json, re
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    browser=p.chromium.launch(headless=True)
    context=browser.new_context(viewport={"width":1366,"height":950},accept_downloads=True)
    page=context.new_page()
    errors=[]
    page.on("pageerror",lambda error: errors.append(str(error)))
    page.goto("http://127.0.0.1:8765/")
    page.wait_for_function("document.getElementById('route-count').textContent==='0'")
    assert page.locator("select,input[type=radio],input[type=checkbox]").count()==0
    assert page.locator("#number").input_value()==""
    assert page.locator("#outbound-rows .station-row").count()==2
    assert page.locator("#inbound-rows .station-row").count()==2
    page.click("#tab-analysis");assert page.locator("#empty-analysis").is_visible()
    page.click("#back-entry")
    page.fill("#number","测试1路");page.fill("#start","甲站");page.fill("#end","丙站")
    page.fill("#outbound-heading","向东");page.fill("#inbound-heading","向南")
    def fill_row(direction,i,station,road,description):
        row=page.locator(f"#{direction}-rows .station-row").nth(i)
        row.locator('[data-field=station]').fill(station)
        row.locator('[data-field=road]').fill(road)
        row.locator('[data-field=movement]').fill(description)
    fill_row("outbound",0,"甲站","甲路","起点")
    fill_row("outbound",1,"乙站","乙路","从甲路左转进入乙路")
    page.locator('button.add-bottom[data-direction=outbound]').click()
    fill_row("outbound",2,"丙站","丙路","直行")
    fill_row("inbound",0,"丙站","丙路","首站")
    fill_row("inbound",1,"另一个甲站","甲路","左转")
    # Draft restoration and form field fidelity.
    page.reload()
    assert page.locator("#number").input_value()=="测试1路"
    assert page.locator("#outbound-rows .station-row").count()==3
    assert page.locator("#inbound-rows .station-row").nth(1).locator('[data-field=station]').input_value()=="另一个甲站"
    page.screenshot(path="/tmp/shantou-route-entry-test.png",full_page=True)
    page.click("#save-route")
    assert page.locator("#route-count").inner_text()=="1"
    assert page.locator("#form-title").inner_text()=="编辑 测试1路 线路"
    page.click("#tab-analysis")
    assert page.locator("#analysis-roads tr").count()==3
    assert page.locator("#analysis-roads").inner_text().count("纵向（南北向）")==2
    assert page.locator("#analysis-roads").inner_text().count("横向（东西向）")==1
    page.screenshot(path="/tmp/shantou-route-analysis-test.png",full_page=True)
    with page.expect_download() as d:
        page.click("#export")
    exported=json.load(open(d.value.path(),encoding="utf-8"))
    assert len(exported['routes'])==1
    r=exported["routes"][0]
    assert len(r['outbound']['stops'])==3 and len(r['inbound']['stops'])==2
    assert r['inbound']['stops'][1]['station']=="另一个甲站"
    assert r['outbound']['stops'][1]['movement']=="从甲路左转进入乙路"
    page.click("#new-route")
    assert page.locator("#number").input_value()==""
    page.fill("#number","测试2路");page.fill("#start","乙站");page.fill("#end","丁站")
    fill_row("outbound",0,"乙站","乙路","")
    fill_row("outbound",1,"丁站","丁路","先左转，再右转，最后进入丁路")
    page.click("#save-new")
    assert page.locator("#route-count").inner_text()=="2"
    assert page.locator("#number").input_value()==""
    page.locator(".route-item").first.click()
    assert page.locator("#number").input_value()=="测试1路"
    page.reload()
    assert page.locator("#route-count").inner_text()=="2"
    assert page.locator("#number").input_value()=="测试1路"
    page.click("#tab-analysis")
    assert "先左转，再右转，最后进入丁路" in page.locator("#analysis-issues").inner_text()
    # Editing route data is preserved and all fields are actual text controls.
    page.click("#tab-entry")
    page.set_viewport_size({"width":390,"height":844})
    page.screenshot(path="/tmp/shantou-route-mobile-test.png",full_page=True)
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    assert not errors,errors
    # Independent fresh browser must have zero routes and no seed road map.
    fresh=browser.new_context().new_page()
    fresh.goto("http://127.0.0.1:8765/")
    assert fresh.locator("#route-count").inner_text()=="0"
    browser.close()
print("PASS: blank start, independent two-way free-text entry, row add, draft persistence, save/edit, analysis, export, mobile layout")
