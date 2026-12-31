"""Real browser acceptance test for the route-only editor."""
import json
import base64
import hashlib
import re
from urllib.parse import urlsplit
import io
import math
import struct
import wave
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    context = browser.new_context(viewport={"width": 1366, "height": 950}, accept_downloads=True)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto("http://127.0.0.1:8765/")
    page.wait_for_function("document.getElementById('route-count').textContent==='0'")

    def draw_network(page, only=None, clear=False):
        # A network tab is intentionally lightweight until explicit selection.
        if page.locator("#network-picker").get_attribute("open") is None:
            page.click("#network-picker-summary")
        if clear and page.locator("#network-clear").is_enabled():
            page.click("#network-clear")
        if only is None:
            if page.locator("#network-select-all").is_enabled():
                page.click("#network-select-all")
        else:
            if page.locator("#network-clear").is_enabled():
                page.click("#network-clear")
            page.locator("#network-route-list input[type=checkbox]").nth(only).check()
        page.click("#network-apply")
        expect(page.locator("#diagram-canvas [data-network-schematic=true] svg")).to_have_count(1, timeout=30000)
        expect(page.locator("#network-cancel")).to_be_disabled(timeout=30000)

    def rows(direction):
        return page.locator(f"#{direction}-rows .station-row")

    def set_count(direction, count, enter=True):
        field = page.locator(f"#{direction}-stop-count")
        field.fill(str(count))
        if enter:
            field.press("Enter")
        else:
            expect(rows(direction)).to_have_count(count)

    def fill_row(direction, i, station, road, movement=""):
        row = rows(direction).nth(i)
        row.locator('[data-field=station]').fill(station)
        row.locator('[data-field=road]').fill(road)
        row.locator('[data-field=movement]').select_option(movement)

    assert page.locator("#outbound-heading, #inbound-heading, .apply-count").count() == 0
    assert page.get_by_role("button", name="应用", exact=True).count() == 0
    assert page.locator("textarea:visible, input[type=radio]:visible, input[type=checkbox]:visible:not(#sidebar-show-virtual):not(#outbound-show-virtual):not(#inbound-show-virtual):not(#inbound-provisional)").count() == 0
    for selector in ["#sidebar-show-virtual","#outbound-show-virtual","#inbound-show-virtual"]:
        expect(page.locator(selector)).to_be_checked()
    assert page.locator("#number").input_value() == ""
    assert rows("outbound").count() == 2 and rows("inbound").count() == 2
    assert page.locator('#outbound-stop-count').input_value() == "2"
    assert rows("outbound").nth(1).locator("select option").all_text_contents() == [
        "未选择", "直行", "左转", "右转", "掉头"
    ]
    # Bulk count creates the exact row count, leaves the other direction alone,
    # and persists even before any of the new rows are filled.
    outbound_count = page.locator("#outbound-stop-count")
    outbound_count.click()
    assert outbound_count.evaluate("(el) => el.selectionStart === 0 && el.selectionEnd === el.value.length")
    page.keyboard.type("22")
    assert outbound_count.input_value() == "22"
    assert rows("outbound").count() == 22
    assert rows("inbound").count() == 2
    page.reload()
    assert page.locator('#outbound-stop-count').input_value() == "22"
    assert rows("outbound").count() == 22
    set_count("outbound", 3, enter=False)
    assert rows("outbound").count() == 3
    # Full-width pasted digits work too; deleting the text doesn't delete rows.
    page.locator("#outbound-stop-count").fill("２２")
    assert rows("outbound").count() == 22
    page.locator("#outbound-stop-count").fill("")
    assert rows("outbound").count() == 22
    set_count("outbound", 3, enter=False)
    set_count("inbound", 0)
    assert rows("inbound").count() == 0
    set_count("inbound", 2, enter=False)
    assert rows("inbound").count() == 2
    set_count("outbound", 501)
    assert rows("outbound").count() == 3
    assert page.locator("#outbound-stop-count").input_value() == "3"

    page.click("#tab-analysis")
    assert page.locator("#empty-analysis").is_visible()
    page.click("#back-entry")
    page.fill("#number", "测试1路")
    page.fill("#start", "甲站")
    page.fill("#end", "丙站")
    fill_row("outbound", 0, "甲站", "甲路")
    fill_row("outbound", 1, "乙站", "乙路", "左转")
    fill_row("outbound", 2, "丙站", "丙路", "直行")
    fill_row("inbound", 0, "丙站", "丙路")
    fill_row("inbound", 1, "另一个甲站", "甲路", "右转")

    # Refuse to truncate filled data unless the user confirms; no other rows change.
    dialogs = []
    def dismiss_truncation(dialog):
        dialogs.append(dialog.message)
        dialog.dismiss()
    page.on("dialog", dismiss_truncation)
    page.locator("#outbound-stop-count").fill("2")
    assert rows("outbound").count() == 3
    assert "当前 3 行" in page.locator("#outbound-count-feedback").inner_text()
    page.locator("#outbound-stop-count").press("Enter")
    page.remove_listener("dialog", dismiss_truncation)
    assert dialogs and "已填写" in dialogs[0]
    assert rows("outbound").count() == 3
    assert page.locator("#outbound-stop-count").input_value() == "3"
    assert rows("outbound").nth(2).locator('[data-field=station]').input_value() == "丙站"
    page.locator('button.add-bottom[data-direction=outbound]').click()
    assert rows("outbound").count() == 4
    assert page.locator("#outbound-stop-count").input_value() == "4"
    rows("outbound").nth(3).locator('[data-action=delete]').click()
    assert rows("outbound").count() == 3
    assert page.locator("#outbound-stop-count").input_value() == "3"

    # Draft restoration and selected movement fidelity.
    page.reload()
    assert page.locator("#number").input_value() == "测试1路"
    assert page.locator("#outbound-stop-count").input_value() == "3"
    assert rows("outbound").nth(1).locator('[data-field=movement]').input_value() == "左转"
    assert rows("inbound").nth(1).locator('[data-field=station]').input_value() == "另一个甲站"
    page.screenshot(path="/tmp/shantou-route-entry-test.png", full_page=True)
    page.click("#save-route")
    assert page.locator("#route-count").inner_text() == "1"
    assert page.locator("#form-title").inner_text() == "编辑 测试1路 线路"

    page.click("#tab-analysis")
    assert page.locator("#analysis-roads tr").count() == 3
    assert page.locator("#analysis-roads").inner_text().count("横纵待定") == 3
    assert page.locator("#analysis-relations").inner_text().count("左/右转") == 2
    assert "直行" in page.locator("#analysis-relations").inner_text()
    page.screenshot(path="/tmp/shantou-route-analysis-test.png", full_page=True)
    with page.expect_download() as d:
        page.click("#export")
    exported = json.load(open(d.value.path(), encoding="utf-8"))
    assert len(exported["routes"]) == 1
    r = exported["routes"][0]
    assert len(r["outbound"]["stops"]) == 3 and len(r["inbound"]["stops"]) == 2
    assert r["outbound"]["heading"] == r["inbound"]["heading"] == ""
    assert r["inbound"]["stops"][1]["station"] == "另一个甲站"
    assert r["outbound"]["stops"][1]["movement"] == "左转"
    assert r["outbound"]["stops"][1]["road"] == "乙路"

    page.click("#new-route")
    assert page.locator("#number").input_value() == ""
    page.fill("#number", "测试2路")
    page.fill("#start", "乙站")
    page.fill("#end", "丁站")
    fill_row("outbound", 0, "乙站", "乙路")
    fill_row("outbound", 1, "丁站", "丁路")
    page.click("#save-new")
    assert page.locator("#route-count").inner_text() == "2"
    assert page.locator("#number").input_value() == ""
    page.locator(".route-item").first.click()
    assert page.locator("#number").input_value() == "测试1路"
    page.reload()
    assert page.locator("#route-count").inner_text() == "2"
    assert page.locator("#number").input_value() == "测试1路"
    page.click("#tab-analysis")
    assert "未填写" in page.locator("#analysis-issues").inner_text()

    page.click("#tab-entry")
    page.set_viewport_size({"width": 390, "height": 844})
    page.screenshot(path="/tmp/shantou-route-mobile-test.png", full_page=True)
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    assert not errors, errors

    # A fresh browser has no route or seed data.
    fresh = browser.new_context().new_page()
    fresh.goto("http://127.0.0.1:8765/")
    assert fresh.locator("#route-count").inner_text() == "0"

    # Reproduce the reported 16/2 count restored by the old browser draft.
    blank_row = {"station": "", "road": "", "movement": ""}
    old_empty = {
        "format": exported["format"], "version": exported["version"], "routes": [],
        "draft": {
            "id": "", "number": "", "start": "", "end": "",
            "outbound": {"heading": "", "stops": [dict(blank_row) for _ in range(16)]},
            "inbound": {"heading": "", "stops": [dict(blank_row) for _ in range(2)]},
        },
    }
    fresh.evaluate("(data) => localStorage.setItem('shantou-bus-route-records-v1', JSON.stringify(data))", old_empty)
    fresh.reload()
    assert fresh.locator("#outbound-stop-count").input_value() == "2"
    assert fresh.locator("#inbound-stop-count").input_value() == "2"
    assert fresh.locator("#outbound-rows .station-row").count() == 2
    assert fresh.locator("#inbound-rows .station-row").count() == 2
    fresh.locator("#outbound-stop-count").fill("16")
    fresh.reload()
    assert fresh.locator("#outbound-stop-count").input_value() == "16"
    assert fresh.locator("#outbound-rows .station-row").count() == 16
    # The upgrade doesn't remove filled stations from the old draft.
    old_empty["draft"]["outbound"]["stops"][8] = {"station": "第九站", "road": "测试路", "movement": "直行"}
    fresh.evaluate("(data) => localStorage.setItem('shantou-bus-route-records-v1', JSON.stringify(data))", old_empty)
    fresh.reload()
    assert fresh.locator("#outbound-stop-count").input_value() == "9"
    assert fresh.locator("#outbound-rows .station-row").nth(8).locator('[data-field=station]').input_value() == "第九站"

    # V5 free text and hidden legacy heading are preserved when opening/saving/exporting.
    old = json.loads(json.dumps(exported))
    legacy = "先左转，再右转，最后进入乙路"
    old["routes"][0]["outbound"]["heading"] = "向东"
    old["routes"][0]["outbound"]["stops"][1]["movement"] = legacy
    old["draft"] = old["routes"][0]
    fresh.evaluate("(data) => localStorage.setItem('shantou-bus-route-records-v1', JSON.stringify(data))", old)
    fresh.reload()
    assert fresh.locator("#outbound-heading").count() == 0
    assert fresh.locator("#outbound-rows .station-row").nth(1).locator("select").input_value() == legacy
    assert fresh.locator(".legacy-movement").count() == 1
    fresh.locator(".legacy-movement summary").click()
    assert fresh.locator(".legacy-movement p").inner_text() == legacy
    fresh.click("#save-route")
    preserved = fresh.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1'))")
    assert preserved["routes"][0]["outbound"]["heading"] == "向东"
    assert preserved["routes"][0]["outbound"]["stops"][1]["movement"] == legacy
    # Multi-turn route: one destination station, three ordered driving steps.
    multictx = browser.new_context(viewport={"width": 1366, "height": 950},accept_downloads=True)
    multi = multictx.new_page()
    multi.goto("http://127.0.0.1:8765/")
    multi.fill("#number", "多次转弯测试")
    multi.fill("#start", "甲站")
    multi.fill("#end", "乙站")
    all_rows = multi.locator("#outbound-rows .station-row")
    all_rows.nth(0).locator('[data-field=station]').fill("甲站")
    all_rows.nth(0).locator('[data-field=road]').fill("甲路")
    all_rows.nth(1).locator('[data-field=station]').fill("乙站")
    all_rows.nth(1).locator('[data-field=movement]').select_option("左转")
    all_rows.nth(1).locator('[data-field=road]').fill("乙路")
    assert all_rows.nth(0).locator(".add-step").count()==0
    all_rows.nth(1).locator(".add-step").click()
    steps = all_rows.nth(1).locator(".travel-step")
    assert steps.count()==2
    assert steps.nth(0).locator('[data-field=road]').input_value()=="乙路"
    steps.nth(1).locator('[data-field=movement]').select_option("右转")
    steps.nth(1).locator('[data-field=road]').fill("丙路")
    all_rows.nth(1).locator(".add-step").click()
    assert steps.count()==3
    steps.nth(2).locator('[data-field=movement]').select_option("直行")
    steps.nth(2).locator('[data-field=road]').fill("丁路")
    assert all_rows.count()==2
    assert multi.locator("#outbound-stop-count").input_value()=="2"
    assert multi.locator("#inbound-stop-count").input_value()=="2"
    assert steps.nth(1).locator('[data-field=road]').input_value()=="丙路"
    multi.reload()
    assert steps.count()==3
    assert steps.nth(0).locator('[data-field=movement]').input_value()=="左转"
    assert steps.nth(1).locator('[data-field=movement]').input_value()=="右转"
    assert steps.nth(2).locator('[data-field=road]').input_value()=="丁路"
    # Extra blank step can be removed without changing either station count or data.
    all_rows.nth(1).locator(".add-step").click()
    assert steps.count()==4
    steps.nth(3).locator(".step-delete").click()
    assert steps.count()==3
    assert steps.nth(2).locator('[data-field=road]').input_value()=="丁路"
    multi.click("#tab-diagram")
    # Both directions are the initial selection, even when only one has data.
    assert multi.locator("#diagram-direction").input_value()=="both"
    assert multi.locator("#diagram-canvas [data-overlay=true] svg").count()==1
    assert "回程暂无完整站点" in multi.locator("#diagram-note").inner_text()
    multi.select_option("#diagram-direction","outbound")
    assert multi.locator("#diagram-canvas .diagram-station").count()==2
    assert multi.locator("#diagram-canvas .diagram-segment").count()==3
    assert multi.locator("#diagram-canvas .diagram-segment .direction-arrow").count()==3
    line_color=multi.locator("#diagram-canvas .route-line").first.get_attribute("stroke")
    assert all(c==line_color for c in multi.locator("#diagram-canvas .route-line").evaluate_all("(els) => els.map(e=>e.getAttribute('stroke'))"))
    assert "左转" in multi.locator("#diagram-details").inner_text()
    multi.click("#diagram-plus")
    assert multi.locator("#diagram-scale").inner_text()=="125%"
    initial_points=multi.locator("#diagram-canvas .diagram-segment polyline").first.get_attribute("points")
    initial_arrow=multi.locator("#diagram-canvas .direction-arrow").first.get_attribute("points")
    original_storage=multi.evaluate("localStorage.getItem('shantou-bus-route-records-v1')")
    multi.click("#diagram-rotate-right")
    assert multi.locator("#diagram-angle").inner_text()=="90°"
    assert multi.locator("#diagram-canvas .diagram-segment polyline").first.get_attribute("points")!=initial_points
    assert multi.locator("#diagram-canvas .direction-arrow").first.get_attribute("points")!=initial_arrow
    assert multi.locator("#diagram-scale").inner_text()=="125%"
    multi.click("#diagram-rotate-left")
    assert multi.locator("#diagram-angle").inner_text()=="0°"
    assert multi.locator("#diagram-canvas .diagram-segment polyline").first.get_attribute("points")==initial_points
    multi.click("#diagram-rotate-left")
    assert multi.locator("#diagram-angle").inner_text()=="270°"
    multi.click("#diagram-rotate-reset")
    assert multi.locator("#diagram-angle").inner_text()=="0°"
    assert multi.evaluate("localStorage.getItem('shantou-bus-route-records-v1')")==original_storage
    # Real browser wheel events emulate Chromium's trackpad pinch and
    # two-finger horizontal/vertical pan. Mouse drag works independently.
    canvas=multi.locator("#diagram-canvas")
    stage=multi.locator("#diagram-stage")
    canvas.scroll_into_view_if_needed()
    bounds=canvas.bounding_box()
    cx=bounds["x"]+bounds["width"]/2
    cy=bounds["y"]+bounds["height"]/2
    state=lambda:stage.evaluate("(el)=>{const m=new DOMMatrixReadOnly(getComputedStyle(el).transform);return {x:m.e,y:m.f,z:m.a}}")
    old=state()
    multi.mouse.move(cx,cy)
    multi.keyboard.down("Control")
    multi.mouse.wheel(0,-65)
    multi.keyboard.up("Control")
    multi.wait_for_function("(old)=>new DOMMatrixReadOnly(getComputedStyle(document.querySelector('#diagram-stage')).transform).a>old",arg=old["z"])
    zoomed=state()
    assert zoomed["z"]>old["z"]
    # Pointer-centered zoom: the same scene point remains under the cursor.
    ax=bounds["width"]/2-1
    ay=bounds["height"]/2-1
    assert abs(zoomed["x"]+(ax-old["x"])*zoomed["z"]/old["z"]-ax)<2
    assert abs(zoomed["y"]+(ay-old["y"])*zoomed["z"]/old["z"]-ay)<2
    multi.mouse.wheel(65,48)
    multi.wait_for_function("(old)=>{const m=new DOMMatrixReadOnly(getComputedStyle(document.querySelector('#diagram-stage')).transform);return m.e<old.x-5&&m.f<old.y-5}",arg=zoomed)
    panned=state()
    assert abs(panned["z"]-zoomed["z"])<.0001
    multi.mouse.move(cx,cy)
    multi.mouse.down()
    multi.mouse.move(cx+60,cy+40,steps=6)
    multi.mouse.up()
    dragged=state()
    assert abs(dragged["x"]-panned["x"]-60)<2
    assert abs(dragged["y"]-panned["y"]-40)<2
    # Zoom out by pinching the other way; fit recovers a displaced view.
    multi.mouse.move(cx,cy)
    multi.keyboard.down("Control")
    multi.mouse.wheel(0,65)
    multi.keyboard.up("Control")
    multi.wait_for_function("(old)=>new DOMMatrixReadOnly(getComputedStyle(document.querySelector('#diagram-stage')).transform).a<old",arg=dragged["z"])
    multi.click("#diagram-fit")
    fitted=state()
    assert fitted["z"]<=1.0001
    assert multi.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    assert multi.evaluate("window.innerWidth")==1366
    multi.select_option("#diagram-direction","inbound")
    assert multi.locator("#diagram-canvas svg").count()==0
    multi.select_option("#diagram-direction","both")
    assert multi.locator("#diagram-canvas svg").count()==1
    assert "回程暂无完整站点" in multi.locator("#diagram-note").inner_text()
    multi.select_option("#diagram-direction","outbound")
    multi.click("#tab-network")
    assert multi.locator("#network").is_visible()
    assert not multi.locator("#diagram").is_visible()
    assert not multi.locator("#route-sidebar").is_visible()
    assert multi.locator("#network #network-controls").is_visible()
    assert not multi.locator("#line-controls").is_visible()
    assert multi.locator("#tab-network").get_attribute("aria-current")=="page"
    assert "勾选上方线路" in multi.locator("#diagram-canvas").inner_text()
    multi.click("#tab-diagram")
    assert multi.locator("#diagram").is_visible()
    assert not multi.locator("#network").is_visible()
    assert multi.locator("#route-sidebar").is_visible()
    assert multi.locator("#diagram #line-controls").is_visible()
    assert not multi.locator("#network-controls").is_visible()
    assert multi.locator("#tab-diagram").get_attribute("aria-current")=="page"
    multi.screenshot(path="/tmp/shantou-route-diagram-test.png",full_page=True)
    multi.click("#tab-entry")
    multi.screenshot(path="/tmp/shantou-route-multi-step-test.png",full_page=True)
    multi.set_viewport_size({"width": 390, "height": 844})
    assert multi.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    multi.screenshot(path="/tmp/shantou-route-multi-step-mobile-test.png",full_page=True)
    multi.click("#save-route")
    assert multi.locator("#route-count").inner_text()=="1"
    assert steps.count()==3
    with multi.expect_download() as d:
        multi.click("#export")
    many=json.load(open(d.value.path(),encoding="utf-8"))
    destination=many["routes"][0]["outbound"]["stops"][1]
    assert destination["station"]=="乙站"
    assert destination["via"]==[{"road":"乙路","movement":"左转"},{"road":"丙路","movement":"右转"}]
    assert destination["road"]=="丁路" and destination["movement"]=="直行"
    assert len(many["routes"][0]["outbound"]["stops"])==2
    multi.click("#tab-analysis")
    assert multi.locator("#analysis-roads tr").count()==4
    assert multi.locator("#analysis-relations tr").count()==3
    assert "乙路" in multi.locator("#analysis-roads").inner_text()
    assert "丙路" in multi.locator("#analysis-roads").inner_text()
    multi.click("#open-diagram")
    assert multi.locator("#tab-network").get_attribute("aria-current")=="page"
    assert multi.get_by_role("button",name="全网线路图",exact=True).count()==1
    assert multi.locator("#diagram-canvas svg").count()==0
    draw_network(multi)
    assert multi.locator("#diagram-canvas [data-network-schematic=true] svg").count()==1
    assert multi.locator("#diagram-canvas .network-node, #diagram-canvas .network-edge").count()==0
    assert multi.locator("#diagram-canvas .network-station").count()==2
    assert multi.locator("#diagram-canvas .network-corridor").count()==6
    assert multi.locator("#diagram-canvas .direction-arrow").count()==6
    assert "4 条道路" in multi.locator("#diagram-summary").inner_text()
    assert multi.locator("#diagram-canvas .route-line").first.get_attribute("stroke")==line_color
    # Every road name is attached to its own physical road edge, including
    # the road before a turn and a straight transition to a differently named road.
    def check_road_labels(page):
        roads=page.locator("#diagram-canvas .network-road-label").evaluate_all("(els)=>els.map(e=>e.getAttribute('data-road'))")
        assert set(roads)=={"甲路","乙路","丙路","丁路"},roads
        assert page.locator("#diagram-canvas .network-road-label .road-label-leader").count()==len(roads)
        anchors=page.locator("#diagram-canvas .network-road-label").evaluate_all("""els=>els.map(e=> {
          const road=e.dataset.road,p=[+e.dataset.anchorX,+e.dataset.anchorY];
          const lines=Array.from(document.querySelectorAll('.network-corridor')).filter(g=>g.dataset.road===road).flatMap(g=>Array.from(g.querySelectorAll('polyline')));
          const d=(a,b)=>{const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((p[0]-a.x)*dx+(p[1]-a.y)*dy)/(dx*dx+dy*dy||1)));return Math.hypot(p[0]-a.x-t*dx,p[1]-a.y-t*dy)};
          return lines.some(line=>{const pts=Array.from(line.points);return pts.slice(1).some((b,i)=>d(pts[i],b)<.003)});
        })""")
        assert all(anchors),anchors
        boxes=page.locator("#diagram-canvas .network-road-label text").evaluate_all("(els)=>els.map(e=>{const r=e.getBBox();return [r.x,r.y,r.width,r.height]})")
        assert all(not(a[0]<b[0]+b[2] and a[0]+a[2]>b[0] and a[1]<b[1]+b[3] and a[1]+a[3]>b[1]) for i,a in enumerate(boxes) for b in boxes[:i]),boxes
    check_road_labels(multi)
    before_path=multi.locator("#diagram-canvas .route-line").first.get_attribute("points")
    multi.click("#diagram-rotate-right")
    assert multi.locator("#diagram-angle").inner_text()=="90°"
    assert multi.locator("#diagram-canvas .route-line").first.get_attribute("points")!=before_path
    assert multi.locator("#diagram-canvas .network-station").count()==2
    assert multi.locator("#diagram-canvas .network-corridor").count()==6
    check_road_labels(multi)
    multi.click("#diagram-fit")
    assert multi.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    multi.click("#diagram-rotate-reset")
    assert multi.locator("#diagram-angle").inner_text()=="0°"
    assert multi.locator("#diagram-canvas .route-line").first.get_attribute("points")==before_path
    assert multi.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    multi.screenshot(path="/tmp/shantou-route-network-mobile-test.png",full_page=True)
    multi.set_viewport_size({"width":1366,"height":950})
    multi.screenshot(path="/tmp/shantou-route-network-test.png",full_page=True)
    # Another line sharing the destination station and road, plus a new road.
    multi.click("#tab-entry")
    multi.click("#new-route")
    multi.fill("#number","共线测试")
    multi.fill("#start","乙站")
    multi.fill("#end","丙站")
    all_rows.nth(0).locator('[data-field=station]').fill("乙站")
    all_rows.nth(0).locator('[data-field=road]').fill("丁路")
    all_rows.nth(1).locator('[data-field=station]').fill("丙站")
    all_rows.nth(1).locator('[data-field=road]').fill("戊路")
    all_rows.nth(1).locator('[data-field=movement]').select_option("右转")
    multi.click("#save-route")
    multi.click("#tab-diagram")
    multi.click("#tab-network")
    assert multi.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    assert multi.locator("#network #diagram-canvas").is_visible()
    draw_network(multi)
    assert "5 条道路" in multi.locator("#diagram-summary").inner_text()
    assert multi.locator("#diagram-canvas .network-station").count()==3
    assert multi.locator("#diagram-canvas .network-station[data-route-count=\"2\"]").count()==1
    assert multi.locator("#diagram-canvas .network-fragment").count()==1
    assert "2 条线路" in multi.locator("#diagram-summary").inner_text()
    draw_network(multi, only=1)
    assert "2 条道路" in multi.locator("#diagram-summary").inner_text()
    assert multi.locator("#diagram-canvas .network-station").count()==2
    # Bidirectional reverse copying preserves list length and all turning steps;
    # a filled direction is never overwritten.
    copying=browser.new_context(viewport={"width":390,"height":844}).new_page()
    copying.goto("http://127.0.0.1:8765/")
    assert copying.locator("#outbound-stop-count").input_value()=="2"
    assert copying.locator("#inbound-stop-count").input_value()=="2"
    copying.click("#copy-to-inbound")
    assert copying.locator("#inbound-stop-count").input_value()=="2"
    copying.fill("#number","反向复制测试")
    copying.fill("#start","甲站")
    copying.fill("#end","丙站")
    copying.fill("#outbound-stop-count","4")
    out=copying.locator("#outbound-rows .station-row")
    inbound=copying.locator("#inbound-rows .station-row")
    out.nth(0).locator('[data-field=station]').fill("甲站")
    out.nth(0).locator('[data-field=road]').fill("甲路")
    out.nth(1).locator('[data-field=station]').fill("乙站")
    out.nth(1).locator('[data-field=road]').fill("乙路")
    out.nth(1).locator('[data-field=movement]').select_option("左转")
    out.nth(1).locator(".add-step").click()
    out.nth(1).locator(".travel-step").nth(1).locator('[data-field=road]').fill("丙路")
    out.nth(1).locator(".travel-step").nth(1).locator('[data-field=movement]').select_option("右转")
    out.nth(1).locator(".add-step").click()
    out.nth(1).locator(".travel-step").nth(2).locator('[data-field=road]').fill("丁路")
    out.nth(1).locator(".travel-step").nth(2).locator('[data-field=movement]').select_option("直行")
    out.nth(2).locator('[data-field=station]').fill("丙站")
    out.nth(2).locator('[data-field=road]').fill("丁路")
    out.nth(2).locator('[data-field=movement]').select_option("掉头")
    copying.click("#copy-to-inbound")
    assert copying.locator("#outbound-stop-count").input_value()=="4"
    assert copying.locator("#inbound-stop-count").input_value()=="4"
    assert [inbound.nth(i).locator('[data-field=station]').input_value() for i in range(4)]==["丙站","乙站","甲站",""]
    assert inbound.nth(0).locator('[data-field=movement]').input_value()==""
    assert inbound.nth(1).locator('[data-field=movement]').input_value()=="掉头"
    rev_steps=inbound.nth(2).locator(".travel-step")
    assert rev_steps.count()==3
    assert [rev_steps.nth(i).locator('[data-field=road]').input_value() for i in range(3)]==["丙路","乙路","甲路"]
    assert [rev_steps.nth(i).locator('[data-field=movement]').input_value() for i in range(3)]==["直行","左转","右转"]
    assert copying.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    copying.reload()
    assert copying.locator("#inbound-stop-count").input_value()=="4"
    assert rev_steps.count()==3
    inbound.nth(0).locator('[data-field=station]').fill("丙站改")
    out.nth(0).locator('[data-field=road]').fill("")
    copying.click("#copy-to-outbound")
    assert out.nth(2).locator('[data-field=station]').input_value()=="丙站"
    assert inbound.nth(0).locator('[data-field=station]').input_value()=="丙站改"
    assert out.nth(0).locator('[data-field=road]').input_value()=="甲路"
    # Explicitly rename the corresponding outbound station to test shared geometry below.
    out.nth(2).locator('[data-field=station]').fill("丙站改")
    assert [out.nth(1).locator(".travel-step").nth(i).locator('[data-field=movement]').input_value() for i in range(3)]==["左转","右转","直行"]
    copying.screenshot(path="/tmp/shantou-route-reverse-copy-test.png",full_page=True)
    copying.click("#save-route")
    assert copying.locator("#route-count").inner_text()=="1"
    copied=copying.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes[0]")
    assert len(copied["outbound"]["stops"])==3 and len(copied["inbound"]["stops"])==3
    assert copied["outbound"]["stops"][1]["via"]==[{"road":"乙路","movement":"左转"},{"road":"丙路","movement":"右转"}]
    assert copied["inbound"]["stops"][2]["via"]==[{"road":"丙路","movement":"直行"},{"road":"乙路","movement":"左转"}]
    # A route copied in reverse has opposing arrows on each shared road edge.
    copying.click("#tab-diagram")
    copying.click("#tab-diagram")
    assert copying.locator("#diagram-direction").input_value()=="both"
    assert copying.locator("#diagram-canvas .overlay-direction[data-direction=outbound] .direction-arrow").count()==4
    assert copying.locator("#diagram-canvas .overlay-direction[data-direction=inbound] .direction-arrow").count()==4
    copying.select_option("#diagram-direction","outbound")
    color_out=copying.locator("#diagram-canvas .route-line").first.get_attribute("stroke")
    copying.select_option("#diagram-direction","inbound")
    assert copying.locator("#diagram-canvas .route-line").first.get_attribute("stroke")==color_out
    # Overlay directions in a single SVG: each has four arrows, all are the same
    # route color, shared stations use one marker, and rotation preserves both.
    copying.reload()
    copying.click("#tab-diagram")
    assert copying.locator("#diagram-direction").input_value()=="both"
    overlay=copying.locator("#diagram-canvas [data-overlay=true]")
    assert overlay.locator("svg").count()==1
    assert overlay.locator('.overlay-direction[data-direction=outbound] .direction-arrow').count()==4
    assert overlay.locator('.overlay-direction[data-direction=inbound] .direction-arrow').count()==4
    assert overlay.locator('.overlay-station[data-shared=true]').count()==3
    # Reverse paths actually use the same geometry, not two offset lanes.
    path_out=overlay.locator('.overlay-lines[data-direction=outbound] .route-line').evaluate_all("(els)=>els.map(e=>e.getAttribute('points').split(' '))")
    path_back=overlay.locator('.overlay-lines[data-direction=inbound] .route-line').evaluate_all("(els)=>els.map(e=>e.getAttribute('points').split(' '))")
    assert path_back==[list(reversed(points)) for points in reversed(path_out)]
    assert set(overlay.locator(".route-line").evaluate_all("(els)=>els.map(e=>e.getAttribute('stroke'))"))=={color_out}
    assert overlay.locator('.overlay-direction[data-direction=inbound] .route-line').first.get_attribute("stroke-dasharray")=="20 9"
    assert "原路返回" in copying.locator("#diagram-note").inner_text()
    assert "去程" in copying.locator("#diagram-details").inner_text() and "回程" in copying.locator("#diagram-details").inner_text()
    before=overlay.locator(".direction-arrow").first.get_attribute("points")
    copying.click("#diagram-rotate-right")
    assert overlay.locator(".direction-arrow").count()==8
    assert overlay.locator(".direction-arrow").first.get_attribute("points")!=before
    copying.click("#diagram-rotate-reset")
    copying.click("#diagram-fit")
    copying.screenshot(path="/tmp/shantou-route-overlay-mobile-test.png",full_page=True)
    assert copying.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    assert copying.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes[0]")==copied
    copying.click("#tab-network")
    draw_network(copying)
    lanes=copying.locator("#diagram-canvas .network-route-lane")
    assert lanes.count()>0
    assert all(v=="1,-1" for v in lanes.evaluate_all("(els)=>els.map(e=>e.dataset.directions)"))
    assert copying.locator("#diagram-canvas .direction-arrow").count()==2*lanes.count()
    assert copying.locator("#diagram-canvas .network-station").count()==3
    # A second route shares a road link and receives its own color, also in the single-line view.
    copying.click("#tab-entry")
    copying.click("#new-route")
    copying.fill("#number","共用道路2")
    copying.fill("#start","乙站")
    copying.fill("#end","丙站改")
    out.nth(0).locator('[data-field=station]').fill("乙站")
    out.nth(0).locator('[data-field=road]').fill("丁路")
    out.nth(1).locator('[data-field=station]').fill("丙站改")
    out.nth(1).locator('[data-field=road]').fill("丁路")
    out.nth(1).locator('[data-field=movement]').select_option("掉头")
    copying.click("#save-route")
    copying.click("#tab-diagram")
    copying.click("#tab-network")
    draw_network(copying)
    lanes=copying.locator("#diagram-canvas .network-route-lane")
    colors=lanes.evaluate_all("(els)=>[...new Set(els.map(e=>e.querySelector('.route-line').getAttribute('stroke')))]")
    assert len(colors)==2 and color_out in colors
    assert copying.locator("#diagram-canvas .network-corridor[data-lane-count=\"2\"]").count()>0
    assert copying.locator("#diagram-canvas .network-station[data-route-count=\"2\"]").count()==2
    assert copying.locator("#diagram-canvas .network-station").count()==3
    # Both colors share actual endpoints, then fan out along their common corridor.
    for edge in copying.locator("#diagram-canvas .network-corridor[data-lane-count=\"2\"]").all():
        paths=edge.locator(".route-line").evaluate_all("(els)=>els.map(e=>e.getAttribute('points').split(' '))")
        assert paths[0][0]==paths[1][0] and paths[0][-1]==paths[1][-1] and paths[0]!=paths[1]
    draw_network(copying, only=1)
    color_second=copying.locator("#diagram-canvas .route-line").first.get_attribute("stroke")
    assert color_second!=color_out
    copying.click("#tab-diagram")
    copying.select_option("#diagram-route",index=2)
    copying.select_option("#diagram-direction","outbound")
    assert copying.locator("#diagram-canvas .route-line").first.get_attribute("stroke")==color_second
    assert copying.locator("#diagram-canvas .direction-arrow").count()==1
    # Partial reverse: not every outbound stop is served on the return.
    # The same road/station identities must still use exactly one SVG marker
    # and the line must traverse those actual marker coordinates.
    partial=browser.new_context(viewport={"width":1366,"height":950}).new_page()
    def ps(name,road,move=""):
        return {"station":name,"road":road,"movement":move}
    partial_route={"id":"partial-overlap","number":"部分重合测试","start":"甲","end":"丁",
        "outbound":{"heading":"","stops":[ps("甲","甲路"),ps("仅去程","甲路","直行"),ps("乙","甲路","直行"),ps("丁","甲路","直行")]},
        "inbound":{"heading":"","stops":[ps("丁","甲路"),ps("乙","甲路","直行"),ps("仅回程","甲路","直行"),ps("甲","甲路","直行")]}}
    partial_data={"format":"shantou-bus-route-records","version":1,"routes":[partial_route],"draft":partial_route,"draftRevision":2}
    partial.add_init_script("localStorage.setItem('shantou-bus-route-records-v1',"+json.dumps(json.dumps(partial_data,ensure_ascii=False))+")")
    partial.goto("http://127.0.0.1:8765/")
    partial.click("#tab-diagram")
    partial.click("#tab-diagram")
    o=partial.locator("#diagram-canvas [data-overlay=true]")
    assert o.locator(".overlay-station").count()==5
    assert o.locator(".overlay-station[data-shared=true]").count()==3
    assert o.locator('.overlay-station[data-station-name="仅去程"][data-stop-service="outbound-only"] .single-stop-ring').count()==1
    assert o.locator('.overlay-station[data-station-name="仅回程"][data-stop-service="inbound-only"] .single-stop-ring').count()==1
    assert partial.locator('#diagram-details .single-stop-tag[data-stop-service="outbound-only"]').count()==1
    assert partial.locator('#diagram-details .single-stop-tag[data-stop-service="inbound-only"]').count()==1
    assert "单向停靠" in partial.locator("#diagram-legend").inner_text()
    for name in ["甲","乙","丁"]:
        assert o.locator('.overlay-station[data-station-name="'+name+'"]').count()==1
    for direction in ["outbound","inbound"]:
        points=o.locator('.overlay-lines[data-direction='+direction+'] .route-line').evaluate_all("(els)=>els.flatMap(e=>Array.from(e.points,p=>[p.x,p.y]))")
        markers=o.locator(".overlay-station[data-shared=true] > circle:first-of-type").evaluate_all("(els)=>els.map(e=>[e.cx.baseVal.value,e.cy.baseVal.value])")
        assert all(p in points for p in markers)
        assert len(set(p[1] for p in points))==1
    separate=o.locator('.overlay-station[data-shared=false] > circle:first-of-type').evaluate_all("(els)=>els.map(e=>[e.cx.baseVal.value,e.cy.baseVal.value])")
    assert separate[0]!=separate[1]
    partial.click("#diagram-rotate-right")
    assert o.locator(".overlay-station[data-shared=true]").count()==3
    partial.click("#diagram-rotate-reset")
    partial.screenshot(path="/tmp/shantou-route-partial-overlap-test.png",full_page=True)
    partial.select_option("#diagram-direction","inbound")
    assert partial.locator('.diagram-station[data-station-name="仅回程"][data-stop-service="inbound-only"] .single-stop-ring').count()==1
    partial.click("#tab-network")
    draw_network(partial)
    assert partial.locator('.network-station[data-station-name="仅回程"][data-stop-service="inbound-only"] .single-stop-ring').count()==1
    # Partial historical road entry cannot establish one-way service even if
    # both source lists contain named stops.
    missing_data=json.loads(json.dumps(partial_data))
    missing_data["routes"][0]["inbound"]["stops"][0]["road"]=""
    missing_data["draft"]=missing_data["routes"][0]
    missing=browser.new_context(viewport={"width":1366,"height":950}).new_page()
    missing.add_init_script("localStorage.setItem('shantou-bus-route-records-v1',"+json.dumps(json.dumps(missing_data,ensure_ascii=False))+")")
    missing.goto("http://127.0.0.1:8765/")
    missing.click("#tab-diagram")
    assert missing.locator(".overlay-station .single-stop-ring").count()==0
    missing.click("#tab-network")
    draw_network(missing)
    assert missing.locator(".network-station .single-stop-ring").count()==0


    # Mobile terminal overlap regression: two different approaches to the
    # same station, but the return must render only its recorded two left turns.
    terminal_route={"id":"terminal-approach","number":"1","start":"外马路西","end":"西堤",
        "outbound":{"heading":"","stops":[ps("外马路西","外马路"),{**ps("西堤","至平路","左转"),"via":[{"road":"海滨路","movement":"右转"},{"road":"至平路","movement":"右转"},{"road":"至平路","movement":"左转"}]}]},
        "inbound":{"heading":"","stops":[ps("西堤","至平路"),{**ps("外马路西","外马路","左转"),"via":[{"road":"海滨路","movement":"左转"}]}]}}
    terminal_data={"format":"shantou-bus-route-records","version":1,"routes":[terminal_route],"draft":terminal_route,"draftRevision":2}
    terminal=browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True).new_page()
    terminal.add_init_script("localStorage.setItem('shantou-bus-route-records-v1',"+json.dumps(json.dumps(terminal_data,ensure_ascii=False))+")")
    terminal.goto("http://127.0.0.1:8765/")
    terminal.click("#tab-diagram")
    def rendered_dirs(direction):
        return terminal.locator('.overlay-lines[data-direction="'+direction+'"] .route-line').evaluate_all("""els=>{
            const dirs=[]; for(const el of els){const p=Array.from(el.points);
            for(let i=1;i<p.length;i++){const dx=p[i].x-p[i-1].x,dy=p[i].y-p[i-1].y;
            if(Math.abs(dx)<.001&&Math.abs(dy)<.001)continue;
            if(Math.abs(dx)>.001&&Math.abs(dy)>.001)throw Error('unexpected diagonal');
            const d=Math.abs(dx)>Math.abs(dy)?[Math.sign(dx),0]:[0,Math.sign(dy)];
            if(!dirs.length||dirs.at(-1).toString()!==d.toString())dirs.push(d);}}return dirs
        }""")
    go,back=rendered_dirs("outbound"),rendered_dirs("inbound")
    assert len(back)==3 and back[0]==go[-1]
    assert all(a[0]*b[1]-a[1]*b[0]==-1 for a,b in zip(back,back[1:]))
    terminal.screenshot(path="/tmp/shantou-route-terminal-approach-test.png",full_page=True)

    # All unrelated fragments remain in one SVG and the range selector can isolate one.
    isolated=browser.new_context(viewport={"width":1366,"height":950}).new_page()
    def net_route(rid,stops):
        return {"id":rid,"number":rid,"start":stops[0]["station"],"end":stops[-1]["station"],"outbound":{"heading":"","stops":stops},"inbound":{"heading":"","stops":[]}}
    fixtures=[net_route("甲线",[ps("甲","甲路"),ps("乙","甲路","直行")]),net_route("乙线",[ps("乙","甲路"),ps("丙","乙路","左转")]),net_route("独立线",[ps("另站","甲路"),ps("另终点","甲路","直行")])]
    dataset={"format":"shantou-bus-route-records","version":1,"routes":fixtures,"draft":fixtures[0],"draftRevision":2}
    isolated.add_init_script("localStorage.setItem('shantou-bus-route-records-v1',"+json.dumps(json.dumps(dataset,ensure_ascii=False))+")")
    isolated.goto("http://127.0.0.1:8765/")
    # Open the top-level network directly, without selecting a route or opening a line diagram.
    initial_draft=isolated.evaluate("localStorage.getItem('shantou-bus-route-records-v1')")
    isolated.click("#tab-network")
    assert isolated.locator("#network").is_visible()
    assert isolated.locator("#diagram-canvas svg").count()==0
    assert isolated.locator("#network-route-list input:checked").count()==0
    assert not isolated.locator("#route-sidebar").is_visible()
    assert isolated.evaluate("localStorage.getItem('shantou-bus-route-records-v1')")==initial_draft
    # Apply an arbitrary subset, then search without discarding the selection.
    isolated.locator("#network-route-list input[type=checkbox]").nth(0).check()
    isolated.locator("#network-route-list input[type=checkbox]").nth(2).check()
    isolated.fill("#network-search","不存在的线路")
    expect(isolated.locator("#network-picker-summary")).to_contain_text("已选 2 条")
    isolated.check("#network-selected-only")
    isolated.fill("#network-search","")
    expect(isolated.locator("#network-route-list input:checked")).to_have_count(2)
    isolated.click("#network-apply")
    expect(isolated.locator("#diagram-canvas .network-station")).to_have_count(4)
    isolated.click("#tab-entry")
    isolated.click("#tab-network")
    expect(isolated.locator("#network-picker-summary")).to_contain_text("已选 2 条")
    expect(isolated.locator("#diagram-canvas .network-station")).to_have_count(4)
    isolated.click("#network-picker-summary")
    isolated.uncheck("#network-selected-only")
    draw_network(isolated)
    assert isolated.locator("#diagram-canvas svg").count()==1
    assert isolated.locator("#diagram-canvas .network-fragment").count()==2
    assert isolated.locator("#diagram-canvas .network-station").count()==5
    assert isolated.locator("#diagram-canvas .network-station[data-route-count=\"2\"]").count()==1
    isolated.select_option("#network-component","1")
    assert isolated.locator("#diagram-canvas .network-fragment").count()==1
    assert isolated.locator("#diagram-canvas .network-station").count()==2
    isolated.select_option("#network-component","all")
    # Route number circles are deduplicated per selected line and stay in light mode.
    shared_station=isolated.locator('.network-station[data-station-name="乙"]')
    expect(shared_station.locator(".network-stop-route")).to_have_count(2)
    assert set(shared_station.locator(".network-stop-route").evaluate_all("(els)=>els.map(e=>e.dataset.routeNumber)"))=={"甲线","乙线"}
    isolated.uncheck("#network-show-routes")
    expect(isolated.locator(".network-stop-route")).to_have_count(0)
    isolated.check("#network-show-routes")
    expect(shared_station.locator(".network-stop-route")).to_have_count(2)
    isolated.select_option("#network-detail","light")
    assert isolated.locator("#diagram-canvas .network-fast-lane").count()>0
    assert isolated.locator("#diagram-canvas .network-fast-arrows").count()>0
    assert isolated.locator("#diagram-canvas .network-station").count()==5
    assert isolated.locator("#diagram-canvas .network-road-label").count()==0
    expect(shared_station.locator(".network-stop-route")).to_have_count(2)
    expect(isolated.locator(".network-station-label")).to_have_count(5)
    assert isolated.locator(".network-fast-badge-circles").count()>0
    isolated.select_option("#network-detail","full")
    assert isolated.locator("#diagram-canvas .network-road-label").count()>0
    isolated.click("#diagram-fit")
    isolated.screenshot(path="/tmp/shantou-route-whole-network-test.png",full_page=True)

    # Real reported 2013 three-route screenshot: the same four-arm junction
    # is rendered from the worker's model in the mobile viewport.
    crossing=browser.new_context(viewport={"width":390,"height":844}).new_page()
    exact_routes=json.loads((Path(__file__).parent/"fixtures"/"network-2013-2-5-7.json").read_text(encoding="utf-8"))
    cross_data={"format":"shantou-bus-route-records","version":1,"routes":exact_routes,"draft":exact_routes[0],"draftRevision":2}
    crossing.add_init_script("if (!localStorage.getItem('shantou-bus-route-records-v1')) localStorage.setItem('shantou-bus-route-records-v1',"+json.dumps(json.dumps(cross_data,ensure_ascii=False))+")")
    crossing.goto("http://127.0.0.1:8765/")
    crossing.click("#tab-network")
    draw_network(crossing)
    expect(crossing.locator("#diagram-summary")).to_contain_text("3 条线路")
    expect(crossing.locator("#diagram-summary")).to_contain_text("63 个站点")
    expect(crossing.locator("#diagram-canvas")).to_contain_text("金砂公园")
    turns=crossing.evaluate("""() => networkModel.components.flatMap(c=>c.layers)
      .filter(l=>['import-20130504-2','import-20130504-5'].includes(l.routeId))
      .flatMap(l=>l.chunk.segments.filter(s=>s.edgeRoads.length===2&&s.edgeRoads.includes('汕樟路')&&s.edgeRoads.some(r=>['金砂中路','金砂西路'].includes(r))))
      .map(s=>s.points[1])""")
    assert len(turns)==4 and all(p==turns[0] for p in turns), turns
    assert crossing.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    # Turn on confirmed junction markers, then edit a road junction record.
    crossing.check("#network-show-junctions")
    expect(crossing.locator(".network-junction")).to_have_count(1)
    crossing.check("#network-show-auto")
    assert crossing.locator(".auto-junction-marker").count()>20
    assert crossing.evaluate("networkModel.autoJunctionStatus.reduce((n,j)=>n+j.refs,0)")==69
    stored_routes=crossing.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes")
    crossing.click("#tab-topology")
    expect(crossing.locator("#topology-period")).to_have_value("2013年资料")
    expect(crossing.locator("#topology-maps .workbench-map-card")).to_have_count(3)
    expect(crossing.locator("#topology-route-list input:checked")).to_have_count(3)
    expect(crossing.locator("#separation-list [data-separation-id]")).to_have_count(4)
    expect(crossing.locator("#topology-auto-summary")).to_contain_text("69 次道路变化")
    expect(crossing.locator("#topology-auto-list [data-auto-junction-id]")).to_have_count(28)
    crossing.select_option("#topology-rel-road","金砂中路")
    expect(crossing.locator("#topology-road-relations")).to_contain_text("相邻关系")
    expect(crossing.locator("#topology-road-relations")).to_contain_text("金砂公园")
    crossing.locator("#topology-list [data-junction-id]").click()
    expect(crossing.locator("#topology-arms [data-arm]")).to_have_count(4)
    expect(crossing.locator('[data-arm=front] [data-arm-station]')).to_have_value("金砂公园")
    expect(crossing.locator('[data-arm=left] [data-arm-station]')).to_have_value("金砂乡(汕樟路)")
    crossing.click("#topology-new")
    crossing.fill("#topology-name","测试直路")
    crossing.select_option("#topology-shape","straight")
    expect(crossing.locator("#topology-arms [data-arm]")).to_have_count(2)
    for slot,station in [("front","国际大酒店"),("back","金砂公园")]:
        crossing.locator(f'[data-arm={slot}] [data-arm-road]').fill("金砂中路")
        crossing.locator(f'[data-arm={slot}] [data-arm-station]').fill(station)
    crossing.click("#topology-save")
    expect(crossing.locator("#topology-list [data-junction-id]")).to_have_count(2)
    saved_topology=crossing.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).topology")
    assert len(saved_topology["junctions"])==2
    assert crossing.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes")==stored_routes
    crossing.click("#topology-back-network")
    expect(crossing.locator(".network-junction")).to_have_count(2,timeout=30000)
    crossing.reload()
    crossing.click("#tab-topology")
    expect(crossing.locator("#topology-list [data-junction-id]")).to_have_count(2)
    # An automatic entry is editable, contains exact source steps and can be
    # confirmed without re-entering the roads or original stop names.
    crossing.fill("#topology-auto-search","大华路 × 金砂西路")
    expect(crossing.locator("#topology-auto-list [data-auto-junction-id]")).to_have_count(1)
    crossing.locator("#topology-auto-list [data-auto-junction-id]").click()
    expect(crossing.locator("#topology-auto-evidence")).to_contain_text("原始行驶步骤（2）")
    expect(crossing.locator("#topology-auto-evidence")).to_contain_text("大华路中")
    crossing.click("#topology-auto-confirm")
    expect(crossing.locator("#topology-name")).to_have_value("大华路 × 金砂西路")
    expect(crossing.locator("#topology-shape")).to_have_value("bend")
    crossing.click("#topology-save")
    expect(crossing.locator("#topology-list [data-junction-id]")).to_have_count(3)
    assert crossing.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).topology.junctions.find(j=>j.name==='大华路 × 金砂西路').sourceRefs.length")==2
    assert crossing.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes")==stored_routes
    crossing.reload()
    crossing.click("#tab-topology")
    expect(crossing.locator("#topology-list [data-junction-id]")).to_have_count(3)
    crossing.fill("#topology-auto-search","大华路 × 金砂西路")
    expect(crossing.locator("#topology-auto-list [data-auto-junction-id]")).to_contain_text("已归入确认路口")
    assert crossing.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    crossing.close()

    # Independently display two source routes, click stations from each to
    # register a shared junction, and propagate it to a third unselected route.
    review=browser.new_context(viewport={"width":390,"height":844}).new_page()
    sources=[net_route("workbench-a",[ps("甲(甲路)","甲路"),ps("乙","乙路","右转")]),
             net_route("workbench-b",[ps("甲","甲路"),ps("乙远","乙路","右转")]),
             net_route("workbench-c",[ps("甲","甲路"),ps("乙更远","乙路","右转")])]
    for i,r in enumerate(sources):
        r.update(number=str(i+1),company="公交总公司",period="2013年资料")
    review_data={"format":"shantou-bus-route-records","version":1,"routes":sources,"draft":sources[0],"draftRevision":2}
    review.add_init_script("if (!localStorage.getItem('shantou-bus-route-records-v1')) localStorage.setItem('shantou-bus-route-records-v1',"+json.dumps(json.dumps(review_data,ensure_ascii=False))+")")
    review_errors=[]
    review.on("pageerror",lambda e:review_errors.append(str(e)))
    review.goto("http://127.0.0.1:8765/")
    before_routes=review.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes")
    review.click("#tab-topology")
    review.locator('[data-workbench-route="workbench-a"]').check()
    review.locator('[data-workbench-route="workbench-b"]').check()
    expect(review.locator("#topology-maps .workbench-map-card")).to_have_count(2)
    expect(review.locator("#topology-maps svg")).to_have_count(2)
    review.click("#topology-workbench-add")
    review.select_option("#topology-shape","bend")
    review.select_option("#topology-pick-slot","front")
    a=review.locator('[data-review-id="workbench-a"]')
    b=review.locator('[data-review-id="workbench-b"]')
    a.locator('[data-station-name="甲(甲路)"]').click()
    expect(review.locator('[data-arm="front"] [data-arm-road]')).to_have_value("甲路")
    expect(review.locator('[data-arm="front"] [data-arm-station]')).to_have_value("甲(甲路)")
    expect(review.locator("#topology-pick-slot")).to_have_value("back")
    b.locator('[data-review-station="乙远"]').click()
    expect(review.locator('[data-arm="back"] [data-arm-station]')).to_have_value("乙远")
    expect(review.locator('[data-arm="back"] [data-arm-road]')).to_have_value("乙路")
    review.locator('[data-arm="back"] [data-arm-angle]').fill("270")
    expect(review.locator("#topology-rule-impact")).to_contain_text("3 条线路")
    review.click("#topology-save")
    expect(review.locator("#topology-list [data-junction-id]")).to_have_count(1)
    assert review.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes")==before_routes
    assert review.evaluate("""() => resolvedTopology().automatic.flatMap(g=>g.refs).some(r=>r.routeId==='workbench-c'&&r.manualId)""")
    review.click("#tab-network")
    draw_network(review,only=2)
    expect(review.locator("#diagram-summary")).to_contain_text("1 条线路")
    assert review.evaluate("networkModel.junctionStatus.some(j=>j.locations===1)")
    review.click("#tab-topology")
    expect(review.locator("#topology-maps .workbench-map-card")).to_have_count(2)
    assert review.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    assert not review_errors,review_errors
    review.screenshot(path="/tmp/shantou-route-junction-workbench-test.png",full_page=True)
    review.close()

    # Full route selection, including steps not yet drawn. New junctions
    # can be established at a turn in the main SVG or an undrawn leg.
    placer=browser.new_context(viewport={"width":390,"height":844}).new_page()
    drawn=net_route("pick-drawn",[ps("甲站","甲路"),ps("乙站","甲路","直行"),ps("丙站","乙路","右转"),ps("丁站","")])
    undrawn=net_route("pick-undrawn",[ps("新甲",""),ps("新乙",""),ps("新丙","")])
    undrawn["inbound"]["stops"]=[ps("新丙",""),ps("新乙",""),ps("新甲","")]
    drawn.update(number="40",company="公交总公司",period="2013年资料")
    undrawn.update(number="41",company="公交总公司",period="2013年资料")
    place_data={"format":"shantou-bus-route-records","version":1,"routes":[drawn,undrawn],"draft":drawn,"draftRevision":2}
    placer.add_init_script("if (!localStorage.getItem('shantou-bus-route-records-v1')) localStorage.setItem('shantou-bus-route-records-v1',"+json.dumps(json.dumps(place_data,ensure_ascii=False))+")")
    place_errors=[]
    placer.on("pageerror",lambda e:place_errors.append(str(e)))
    placer.goto("http://127.0.0.1:8765/")
    stored_place_routes=placer.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes")
    placer.click("#tab-topology")
    placer.locator('[data-workbench-route="pick-drawn"]').check()
    placer.locator('[data-workbench-route="pick-undrawn"]').check()
    drawn_card=placer.locator('[data-review-id="pick-drawn"]')
    blank_card=placer.locator('[data-review-id="pick-undrawn"]')
    expect(drawn_card.locator(".review-sequence-stop")).to_have_count(4)
    expect(blank_card.locator(".review-sequence-stop")).to_have_count(6)
    expect(blank_card.locator(".review-sequence-leg")).to_have_count(4)
    expect(drawn_card.locator(".review-map-location")).to_have_count(2)
    drawn_card.locator('[data-review-action="fit"]').click()
    assert drawn_card.locator(".workbench-map-viewport").evaluate("""v=>{const s=v.querySelector('svg');return s.clientWidth<=v.clientWidth+2&&s.clientHeight<=v.clientHeight+2}""")
    # Directly choose the existing road-change point in the actual drawing.
    drawn_card.locator('.review-map-location[data-review-location="outbound:3:1"]').click()
    expect(drawn_card.locator(".review-location-detail")).to_contain_text("乙站 → 丙站")
    drawn_card.locator('[data-review-action="place-new"]').click()
    expect(placer.locator("#topology-shape")).to_have_value("bend")
    expect(placer.locator('[data-arm="front"] [data-arm-station]')).to_have_value("乙站")
    expect(placer.locator('[data-arm="back"] [data-arm-station]')).to_have_value("丙站")
    placer.click("#topology-save")
    expect(placer.locator("#topology-list [data-junction-id]")).to_have_count(1)
    assert placer.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).topology.junctions[0].locations[0].stationIndex")==3
    # No road data at all: choose a position on the full stop-order diagram.
    blank_card.locator('.review-sequence-leg[data-review-location="outbound:2:1"]').click()
    expect(blank_card.locator(".review-location-detail")).to_contain_text("新甲 → 新乙")
    blank_card.locator('[data-review-action="place-new"]').click()
    expect(placer.locator('[data-arm="front"] [data-arm-station]')).to_have_value("新甲")
    expect(placer.locator('[data-arm="back"] [data-arm-station]')).to_have_value("新乙")
    expect(placer.locator('[data-arm="front"] [data-arm-road]')).to_have_value("")
    placer.locator('[data-arm="front"] [data-arm-road]').fill("新路")
    placer.locator('[data-arm="back"] [data-arm-road]').fill("新路")
    placer.click("#topology-save")
    expect(placer.locator("#topology-list [data-junction-id]")).to_have_count(2)
    expect(blank_card.locator('.review-sequence-leg[data-review-location="outbound:2:1"]')).to_contain_text("已注册")
    assert placer.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes")==stored_place_routes
    placer.reload()
    placer.click("#tab-topology")
    placer.locator('[data-workbench-route="pick-undrawn"]').check()
    expect(blank_card.locator('.review-sequence-leg[data-review-location="outbound:2:1"]')).to_contain_text("已注册")
    assert placer.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    assert not place_errors,place_errors
    placer.screenshot(path="/tmp/shantou-route-junction-placement-test.png",full_page=True)
    placer.close()

    # Local repair starts from the actual 2013 routes 1 and 2 (which have
    # disjoint stops/junctions on Shanzhang Road and no automatic conflict).
    repair=browser.new_context(viewport={"width":390,"height":844}).new_page()
    repair_routes=json.loads((Path(__file__).parent/"fixtures"/"network-2013-1-2.json").read_text(encoding="utf-8"))
    repair_data={"format":"shantou-bus-route-records","version":1,"routes":repair_routes,"draft":repair_routes[0],"draftRevision":2,"topology":{"junctions":[],"separations":[]}}
    repair.add_init_script("if (!localStorage.getItem('shantou-bus-route-records-v1')) localStorage.setItem('shantou-bus-route-records-v1',"+json.dumps(json.dumps(repair_data,ensure_ascii=False))+")")
    repair_errors=[]
    repair.on("pageerror",lambda e:repair_errors.append(str(e)))
    repair.goto("http://127.0.0.1:8765/")
    repair_stored=repair.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes")
    repair.click("#tab-network")
    draw_network(repair)
    expect(repair.locator("#diagram-summary")).to_contain_text("2 条线路")
    repair.click("#network-repair-toggle")
    repair.select_option("#network-repair-road","汕樟路")
    expect(repair.locator("#diagram-workspace")).to_have_class(re.compile("network-map-editing"))
    expect(repair.locator("#network-edit-tools")).to_be_visible()
    assert repair.evaluate("""() => {
      const c=document.querySelector('#diagram-canvas').getBoundingClientRect();
      return c.top>=0&&c.bottom<=innerHeight+1&&c.height>200;
    }""")
    # Directly click a through point on actual route 2. No source list or
    # separate topology workbench is needed.
    def map_point(route_id,road):
        return repair.evaluate("""([id,road]) => {
          const edges=networkRepairLayout.groups.flatMap(g=>g.edges).filter(e=>e.road===road&&e.lanes.some(l=>l.routeId===id));
          const e=edges.sort((a,b)=>Math.hypot(b.b.x-b.a.x,b.b.y-b.a.y)-Math.hypot(a.b.x-a.a.x,a.b.y-a.a.y))[0];
          const q={x:(e.a.x+e.b.x)/2,y:(e.a.y+e.b.y)/2};repairCenter(q);
          const svg=document.querySelector('#diagram-stage svg'),p=new DOMPoint(q.x,q.y).matrixTransform(svg.getScreenCTM());return [p.x,p.y];
        }""",[route_id,road])
    # One direct tap selects a road position. No separate aiming mode.
    centered=map_point("import-20130504-2","汕樟路")
    canvas=repair.locator("#diagram-canvas").bounding_box()
    assert abs(centered[0]-(canvas["x"]+canvas["width"]/2))<.5
    assert abs(centered[1]-(canvas["y"]+canvas["height"]/2))<.5
    repair.mouse.click(*centered)
    expect(repair.locator("#network-repair-editor #topology-form")).to_be_visible()
    expect(repair.locator("#topology-shape")).to_have_value("straight")
    expect(repair.locator('[data-arm="front"] [data-arm-road]')).to_have_value("汕樟路")
    expect(repair.locator('[data-arm="back"] [data-arm-road]')).to_have_value("汕樟路")
    expect(repair.locator("#network-edit-positions")).to_contain_text("2路")
    assert repair.evaluate("""() => {
      const c=document.querySelector('#diagram-canvas').getBoundingClientRect();
      return c.top>=0&&c.bottom<=innerHeight+1&&c.height>200;
    }""")
    # The example links the two sources only in this throwaway test project.
    repair.click('[data-edit-tool="link"]')
    repair.mouse.click(*map_point("import-20130504-1","汕樟路"))
    expect(repair.locator("#network-edit-positions")).to_contain_text("1路")
    repair.click("#network-edit-save")
    expect(repair.locator("#network-repair-result")).to_contain_text("重新绘制",timeout=30000)
    expect(repair.locator("#diagram-summary")).to_contain_text("2 条线路")
    expect(repair.locator("#diagram-workspace")).to_have_class(re.compile("network-map-editing"))
    assert repair.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes")==repair_stored
    locs=repair.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).topology.junctions[0].locations")
    assert {l["routeId"] for l in locs}=={"import-20130504-1","import-20130504-2"}
    assert all(l["passageRoad"]=="汕樟路" for l in locs)
    # Existing rule can be edited directly on the same map.
    repair.evaluate("""() => {
      const m=document.querySelector('.network-junction rect');const xy=m.getAttribute('transform').match(/rotate\(45 ([\d.-]+) ([\d.-]+)/);repairCenter({x:Number(xy[1]),y:Number(xy[2])})
    }""")
    repair.locator(".network-junction rect").first.click(force=True)
    expect(repair.locator("#network-repair-editor #topology-form")).to_be_visible()
    expect(repair.locator("#network-edit-positions")).to_contain_text("1路")
    repair.click("#network-edit-cancel")
    expect(repair.locator("#network-repair-editor #topology-form")).to_be_hidden()
    repair.screenshot(path="/tmp/shantou-route-network-edit-mobile-test.png")
    repair.click("#network-repair-close")
    repair.click("#tab-topology")
    expect(repair.locator("#topology-list [data-junction-id]")).to_have_count(1)
    assert repair.locator(".topology-workbench-layout #topology-form").count()==1
    assert repair.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    assert not repair_errors,repair_errors
    repair.screenshot(path="/tmp/shantou-route-local-repair-test.png",full_page=True)
    repair.close()

    snap=browser.new_context(viewport={"width":390,"height":844}).new_page()
    a=net_route("cross-a",[ps("共同站","纵路"),ps("甲1","纵路","直行"),ps("甲2","纵路","直行"),ps("甲3","纵路","直行"),ps("甲4","纵路","直行"),ps("甲5","纵路","直行")])
    b=net_route("cross-b",[ps("共同站","纵路"),ps("乙1","甲横路","右转"),ps("乙2","旁路","左转"),ps("乙3","乙横路","左转"),ps("乙4","乙横路","直行"),ps("乙5","乙横路","直行")])
    a.update(number="1",period="交点测试");b.update(number="2",period="交点测试")
    source={"format":"shantou-bus-route-records","version":1,"routes":[a,b],"draft":a,"draftRevision":2,"topology":{"junctions":[],"separations":[]}}
    snap.add_init_script("if (!localStorage.getItem('shantou-bus-route-records-v1')) localStorage.setItem('shantou-bus-route-records-v1',"+json.dumps(json.dumps(source,ensure_ascii=False))+")")
    snap_errors=[]
    snap.on("pageerror",lambda e:snap_errors.append(str(e)))
    snap.goto("http://127.0.0.1:8765/")
    pristine=snap.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes")
    snap.click("#tab-network")
    draw_network(snap)
    snap.click("#network-repair-toggle")
    assert snap.locator("#network-aim-toggle,#network-aim-crosshair").count()==0
    pt=snap.evaluate("""() => {
      const edges=networkRepairLayout.groups.flatMap(g=>g.edges),a=edges.find(e=>e.road==='纵路'&&e.lanes.some(l=>l.routeId==='cross-a')&&edges.some(b=>b.road==='乙横路'&&b.a.x>aMin(e)&&b.a.x<aMax(e)));
      function aMin(e){return Math.min(e.a.x,e.b.x)}
      function aMax(e){return Math.max(e.a.x,e.b.x)}
      const b=edges.find(e=>e.road==='乙横路'&&Math.min(e.a.y,e.b.y)<a.a.y&&Math.max(e.a.y,e.b.y)>a.a.y);
      const q={x:b.a.x,y:a.a.y};repairCenter(q);
      const c=new DOMPoint(q.x,q.y).matrixTransform(document.querySelector('#diagram-stage svg').getScreenCTM());
      return {q,raw:[c.x+6,c.y+4]};
    }""")
    snap.mouse.click(*pt["raw"])
    expect(snap.locator("#network-repair-editor #topology-form")).to_be_visible()
    expect(snap.locator("#topology-shape")).to_have_value("cross")
    expect(snap.locator("#network-edit-positions")).to_contain_text("1路")
    expect(snap.locator("#network-edit-positions")).to_contain_text("2路")
    picked=snap.evaluate("""() => ({point:networkRepairContext.point,snapped:networkRepairContext.snapped,locations:[...networkRepairChosen.values()].map(l=>({id:l.routeId,p:repairLocationPoint(l)}))})""")
    assert picked["snapped"] and math.hypot(picked["point"]["x"]-pt["q"]["x"],picked["point"]["y"]-pt["q"]["y"])<.0001,picked
    assert {l["id"] for l in picked["locations"]}=={"cross-a","cross-b"},picked
    for l in picked["locations"]:
        assert math.hypot(l["p"]["x"]-pt["q"]["x"],l["p"]["y"]-pt["q"]["y"])<.0001,l
    expect(snap.locator("[data-repair-highlight] circle")).to_have_count(1)
    marker=snap.locator("[data-network-pick=active]")
    assert abs(float(marker.get_attribute("cx"))-pt["q"]["x"])<.0001
    assert abs(float(marker.get_attribute("cy"))-pt["q"]["y"])<.0001
    # Exact intersection is a draft only until normal save.
    assert snap.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).topology.junctions.length")==0
    snap.screenshot(path="/tmp/shantou-route-crossing-snap-test.png")
    snap.click("#network-edit-save")
    expect(snap.locator("#network-repair-result")).to_contain_text("重新绘制",timeout=30000)
    assert snap.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes")==pristine
    saved=snap.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).topology.junctions[0]")
    assert len(saved["locations"])==2 and saved["shape"]=="cross",saved
    assert not snap_errors,snap_errors
    snap.close()

    # Selecting by period is a hard gate, even with stored checkmarks,
    # "only selected", different companies, unknown dates and an applied diagram.
    period_page=browser.new_context(viewport={"width":390,"height":844}).new_page()
    old2=net_route("old-2",[ps("公园头","中山路"),ps("金凤坛","中山路","直行"),ps("小公园","国平路","左转")])
    old2["inbound"]["stops"]=[ps("小公园","国平路"),ps("金凤坛","中山路","右转"),ps("公园头","中山路","直行")]
    old2.update(number="2",company="公交总公司",period="2013年资料")
    old3=net_route("old-3",[ps("旧三路首站","三路"),ps("旧三路终点","三路","直行")])
    old3.update(number="3",company="公交总公司",period="2013年资料")
    new2=net_route("other-2",[ps("另一资料首站","中山路"),ps("另一资料终点","中山路","直行")])
    new2.update(number="2",period="欣欣旅游网资料（年代待考）")
    new3=net_route("other-3",[ps("另一三路首站","三路"),ps("另一三路终点","三路","直行")])
    new3.update(number="3",period="欣欣旅游网资料（年代待考）")
    source={"format":"shantou-bus-route-records","version":1,"routes":[old2,old3,new2,new3],"draft":old2,"draftRevision":2}
    period_page.add_init_script("if (!localStorage.getItem('shantou-bus-route-records-v1')) localStorage.setItem('shantou-bus-route-records-v1',"+json.dumps(json.dumps(source,ensure_ascii=False))+")")
    period_page.goto("http://127.0.0.1:8765/")
    original_data=period_page.evaluate("localStorage.getItem('shantou-bus-route-records-v1')")
    period_page.click("#tab-network")
    expect(period_page.locator("#network-period")).to_have_value("period:2013年资料")
    expect(period_page.locator("#network-route-list input")).to_have_count(2)
    expect(period_page.locator('#network-route-list input[data-network-id^="other-"]')).to_have_count(0)
    draw_network(period_page)
    expect(period_page.locator("#diagram-summary")).to_contain_text("2013年资料 · 2 条线路")
    expect(period_page.locator("#diagram-canvas")).not_to_contain_text("另一资料首站")
    period_page.click("#network-picker-summary")
    period_page.select_option("#network-period","period:欣欣旅游网资料（年代待考）")
    expect(period_page.locator("#network-route-list input:checked")).to_have_count(0)
    expect(period_page.locator("#network-picker-summary")).to_contain_text("已选 0 条")
    expect(period_page.locator("#diagram-canvas svg")).to_have_count(0)
    expect(period_page.locator("#network-variants select")).to_have_count(0)
    period_page.check("#network-selected-only")
    expect(period_page.locator("#network-route-list input")).to_have_count(0)
    period_page.uncheck("#network-selected-only")
    draw_network(period_page)
    expect(period_page.locator("#diagram-summary")).to_contain_text("欣欣旅游网资料（年代待考） · 2 条线路")
    expect(period_page.locator("#diagram-canvas")).not_to_contain_text("公园头")
    period_page.click("#network-picker-summary")
    period_page.select_option("#network-period","period:2013年资料")
    expect(period_page.locator("#network-route-list input:checked")).to_have_count(2)
    expect(period_page.locator("#network-variants select[data-variant-route=old-2]")).to_have_count(1)
    expect(period_page.locator("#diagram-canvas svg")).to_have_count(0)
    draw_network(period_page)
    expect(period_page.locator("#diagram-canvas")).not_to_contain_text("另一资料首站")
    period_page.click("#network-picker-summary")
    period_page.select_option("#network-period","compare-all")
    expect(period_page.locator("#network-route-list input")).to_have_count(4)
    expect(period_page.locator("#network-route-list input:checked")).to_have_count(0)
    draw_network(period_page)
    expect(period_page.locator("#diagram-summary")).to_contain_text("跨时期比较（全部版本） · 4 条线路")
    expect(period_page.locator("#diagram-canvas")).to_contain_text("另一资料首站")
    expect(period_page.locator("#diagram-canvas")).to_contain_text("公园头")
    period_page.click("#network-picker-summary")
    period_page.select_option("#network-period","period:欣欣旅游网资料（年代待考）")
    expect(period_page.locator("#diagram-canvas svg")).to_have_count(0)
    expect(period_page.locator("#network-route-list input:checked")).to_have_count(2)
    expect(period_page.locator("#network-route-list input[data-network-id^='old-']")).to_have_count(0)
    draw_network(period_page)
    expect(period_page.locator("#diagram-canvas")).not_to_contain_text("公园头")
    assert period_page.evaluate("localStorage.getItem('shantou-bus-route-records-v1')")==original_data
    assert period_page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    period_page.close()

    # Diagram-only short-turn variants, selected consistently in both views.
    short2=net_route("short2",[ps("公园头","中山路"),ps("金凤坛","中山路","直行"),ps("小公园","国平路","左转")])
    short2["number"]="2"
    short2["inbound"]["stops"]=[ps("小公园","国平路"),ps("金凤坛","中山路","右转"),ps("公园头","中山路","直行")]
    short11=net_route("short11",[ps("汽车渡口","南滨路"),ps("礐石风景区","礐石海旁路","左转"),ps("轮渡码头","南滨路","右转"),ps("礐石中专","南滨路","直行")])
    short11["number"]="11"
    short11["inbound"]["stops"]=[ps("礐石中专","南滨路"),ps("礐石风景区","礐石海旁路","右转"),ps("轮渡码头","南滨路","左转"),ps("汽车渡口","南滨路","直行")]
    short_data={"format":"shantou-bus-route-records","version":1,"routes":[short2,short11],"draft":short2,"draftRevision":2}
    variants=browser.new_context(viewport={"width":390,"height":844}).new_page()
    variants.add_init_script("localStorage.setItem('shantou-bus-route-records-v1',"+json.dumps(json.dumps(short_data,ensure_ascii=False))+")")
    variants.goto("http://127.0.0.1:8765/")
    original=variants.evaluate("localStorage.getItem('shantou-bus-route-records-v1')")
    variants.click("#tab-diagram")
    variants.select_option("#diagram-route","saved:short2")
    variants.select_option("#diagram-variant","jinfeng-east")
    expect(variants.locator('.overlay-station[data-station-name="小公园"]')).to_have_count(0)
    expect(variants.locator('.overlay-station[data-station-name="金凤坛"]')).to_have_count(1)
    expect(variants.locator('.overlay-lines .diagram-segment[data-movement="环岛掉头"]')).to_have_count(1)
    assert variants.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    variants.click("#tab-network")
    variants.locator('#network-route-list input[data-network-id="short2"]').check()
    expect(variants.locator('#network-variants select[data-variant-route="short2"]')).to_have_value("jinfeng-east")
    variants.click("#network-apply")
    expect(variants.locator('.network-station[data-station-name="金凤坛"] .network-stop-route[data-route-number="2"]')).to_have_count(1)
    expect(variants.locator('.network-station[data-station-name="小公园"]')).to_have_count(0)
    variants.click("#network-picker-summary")
    variants.select_option('#network-variants select[data-variant-route="short2"]',"original")
    variants.click("#network-apply")
    expect(variants.locator('.network-station[data-station-name="小公园"]')).to_have_count(1)
    variants.click("#tab-diagram")
    variants.select_option("#diagram-route","saved:short11")
    variants.select_option("#diagram-variant","queshi-short")
    expect(variants.locator('.overlay-station[data-station-name="礐石中专"]')).to_have_count(0)
    expect(variants.locator('.overlay-station[data-station-name="轮渡码头"]')).to_have_count(1)
    expect(variants.locator("#diagram-note")).to_contain_text("左转进入礐石渡口路，再左转南滨路")
    assert variants.evaluate("localStorage.getItem('shantou-bus-route-records-v1')")==original
    variants.select_option("#diagram-variant","original")
    expect(variants.locator('.overlay-station[data-station-name="礐石中专"]')).to_have_count(1)
    variants.context.close()

    # Path and station collision regression: a common start alone does not
    # establish shared road geometry. Same-name stops on different roads and
    # different-name stops on the same road must have separated SVG markers.
    collision=browser.new_context(viewport={"width":1366,"height":950}).new_page()
    ca=net_route("碰撞甲",[ps("共同起点","甲路"),ps("同名终点","甲路","直行")])
    cb=net_route("碰撞乙",[ps("共同起点","甲路"),ps("同名终点","乙路","直行")])
    cc=net_route("碰撞丙",[ps("共同起点","甲路"),ps("另一终点","甲路","直行")])
    cd=net_route("绕行线",[ps("共同甲","甲路"),ps("同名中站","甲路","直行"),ps("共同乙","甲路","直行")])
    cd["inbound"]["stops"]=[ps("共同乙","甲路"),ps("同名中站","乙路","直行"),ps("共同甲","甲路","直行")]
    collision_data={"format":"shantou-bus-route-records","version":1,"routes":[ca,cb,cc,cd],"draft":cd,"draftRevision":2}
    collision.add_init_script("localStorage.setItem('shantou-bus-route-records-v1',"+json.dumps(json.dumps(collision_data,ensure_ascii=False))+")")
    collision.goto("http://127.0.0.1:8765/")
    collision.click("#tab-diagram")
    collision.click("#tab-diagram")
    def assert_marker_spacing(selector):
        pts=collision.locator(selector).evaluate_all("(els)=>els.map(e=>[e.cx.baseVal.value,e.cy.baseVal.value])")
        assert all(math.hypot(a[0]-b[0],a[1]-b[1])>=45.999 for i,a in enumerate(pts) for b in pts[:i]),pts
    assert collision.locator(".overlay-station").count()==4
    assert collision.locator('.overlay-station[data-station-name="同名中站"]').count()==2
    assert_marker_spacing(".overlay-station > circle:first-of-type")
    assert set(collision.locator(".overlay-road-label").evaluate_all("(els)=>els.map(e=>e.dataset.road)"))=={"甲路","乙路"}
    assert collision.locator(".overlay-road-label .road-label-leader").count()==collision.locator(".overlay-road-label").count()
    collision.screenshot(path="/tmp/shantou-route-distinct-overlay-test.png",full_page=True)
    collision.click("#tab-network")
    draw_network(collision)
    assert collision.locator(".network-station").count()==8
    assert collision.locator('.network-station[data-station-name="共同起点"][data-route-count="3"]').count()==1
    assert collision.locator('.network-corridor[data-lane-count="2"],.network-corridor[data-lane-count="3"]').count()==0
    assert_marker_spacing(".network-station > circle:first-of-type")
    collision.screenshot(path="/tmp/shantou-route-distinct-network-test.png",full_page=True)

    # Insert directly between stations in either direction, with no shifting
    # or rewriting of the existing intermediate driving steps.
    inserting=browser.new_context(viewport={"width":390,"height":844}).new_page()
    inserting.goto("http://127.0.0.1:8765/")
    inserting.fill("#number","中间插入测试")
    inserting.fill("#start","甲站")
    inserting.fill("#end","乙站")
    going=inserting.locator("#outbound-rows .station-row")
    returning=inserting.locator("#inbound-rows .station-row")
    going.nth(0).locator('[data-field=station]').fill("甲站")
    going.nth(0).locator('[data-field=road]').fill("甲路")
    going.nth(1).locator('[data-field=station]').fill("乙站")
    going.nth(1).locator('[data-field=road]').fill("乙路")
    going.nth(1).locator('[data-field=movement]').select_option("左转")
    going.nth(1).locator(".add-step").click()
    going.nth(1).locator(".travel-step").nth(1).locator('[data-field=road]').fill("丙路")
    going.nth(1).locator(".travel-step").nth(1).locator('[data-field=movement]').select_option("右转")
    old_stops=inserting.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).draft.outbound.stops")
    inserting.locator("#outbound-rows [data-insert-before='1']").click()
    assert going.count()==3 and returning.count()==2
    assert inserting.locator("#outbound-stop-count").input_value()=="3"
    assert going.nth(1).locator('[data-field=station]').input_value()==""
    assert going.nth(1).locator('[data-field=station]').evaluate("(el)=>document.activeElement===el")
    assert going.nth(2).locator('[data-field=station]').input_value()=="乙站"
    assert going.nth(2).locator(".travel-step").count()==2
    assert going.nth(2).locator('[data-field=movement]').nth(0).input_value()=="左转"
    assert going.nth(2).locator('[data-field=movement]').nth(1).input_value()=="右转"
    current=inserting.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).draft.outbound.stops")
    assert current[0]==old_stops[0] and current[2]==old_stops[1]
    going.nth(1).locator('[data-field=station]').fill("中间站")
    going.nth(1).locator('[data-field=road]').fill("甲路")
    going.nth(1).locator('[data-field=movement]').select_option("直行")
    returning.nth(0).locator('[data-field=station]').fill("乙站")
    returning.nth(0).locator('[data-field=road]').fill("丙路")
    returning.nth(1).locator('[data-field=station]').fill("甲站")
    returning.nth(1).locator('[data-field=road]').fill("甲路")
    returning.nth(1).locator('[data-field=movement]').select_option("右转")
    inserting.locator("#inbound-rows [data-insert-before='1']").click()
    assert returning.count()==3 and going.count()==3
    assert inserting.locator("#inbound-stop-count").input_value()=="3"
    returning.nth(1).locator('[data-field=station]').fill("回程中间站")
    returning.nth(1).locator('[data-field=road]').fill("丙路")
    returning.nth(1).locator('[data-field=movement]').select_option("直行")
    inserting.locator("#inbound-rows [data-insert-before='0']").click()
    assert returning.count()==4 and going.count()==3
    assert returning.nth(1).locator('[data-field=station]').input_value()=="乙站"
    assert returning.nth(3).locator('[data-field=station]').input_value()=="甲站"
    assert inserting.locator("#inbound-stop-count").input_value()=="4"
    returning.nth(0).locator('[data-field=station]').fill("回程新首站")
    returning.nth(0).locator('[data-field=road]').fill("丙路")
    inserting.reload()
    assert [going.nth(i).locator('[data-field=station]').input_value() for i in range(3)]==["甲站","中间站","乙站"]
    assert [returning.nth(i).locator('[data-field=station]').input_value() for i in range(4)]==["回程新首站","乙站","回程中间站","甲站"]
    assert going.nth(2).locator(".travel-step").count()==2
    assert inserting.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    inserting.screenshot(path="/tmp/shantou-route-insert-station-mobile-test.png",full_page=True)
    inserting.click("#save-route")
    assert inserting.locator("#route-count").inner_text()=="1"
    # Both lists can be folded independently, with counts and route data
    # unaffected. Fold state persists in a separate local preference.
    assert inserting.locator("#outbound-fold").get_attribute("aria-expanded")=="true"
    assert inserting.locator("#inbound-fold").get_attribute("aria-expanded")=="true"
    saved_before=inserting.evaluate("localStorage.getItem('shantou-bus-route-records-v1')")
    inserting.click("#outbound-fold")
    assert inserting.locator("#outbound-list-body").is_hidden()
    assert inserting.locator("#inbound-list-body").is_visible()
    assert inserting.locator("#outbound-stop-count").is_visible()
    assert inserting.locator("#outbound-stop-count").input_value()=="3"
    assert inserting.locator("#outbound-fold").get_attribute("aria-expanded")=="false"
    assert "展开列表" in inserting.locator("#outbound-fold").inner_text()
    inserting.click("#inbound-fold")
    assert inserting.locator("#inbound-list-body").is_hidden()
    assert inserting.locator("#inbound-stop-count").input_value()=="4"
    assert inserting.evaluate("localStorage.getItem('shantou-bus-route-records-v1')")==saved_before
    inserting.reload()
    assert inserting.locator("#outbound-list-body").is_hidden()
    assert inserting.locator("#inbound-list-body").is_hidden()
    assert inserting.locator("#inbound-stop-count").is_visible()
    inserting.click("#outbound-fold")
    assert inserting.locator("#outbound-list-body").is_visible()
    assert inserting.locator("#inbound-list-body").is_hidden()
    assert going.nth(2).locator('[data-field=station]').input_value()=="乙站"
    assert going.nth(2).locator(".travel-step").count()==2
    assert inserting.evaluate("localStorage.getItem('shantou-bus-route-records-v1')")==saved_before
    # Count edits can be made while folded; an explicit add reveals and focuses the new row.
    inserting.fill("#inbound-stop-count","5")
    inserting.locator("#inbound-stop-count").press("Enter")
    assert returning.count()==5 and inserting.locator("#inbound-list-body").is_hidden()
    inserting.fill("#inbound-stop-count","4")
    inserting.locator("#inbound-stop-count").press("Enter")
    inserting.locator("#inbound-card .section-head .add-row").click()
    assert returning.count()==5 and inserting.locator("#inbound-list-body").is_visible()
    assert inserting.locator("#inbound-fold").get_attribute("aria-expanded")=="true"
    assert returning.nth(4).locator('[data-field=station]').evaluate("(el)=>document.activeElement===el")
    assert returning.nth(3).locator('[data-field=station]').input_value()=="甲站"
    inserting.click("#outbound-fold")
    inserting.click("#inbound-fold")
    assert inserting.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    inserting.screenshot(path="/tmp/shantou-route-folded-lists-mobile-test.png",full_page=True)
    inserting.click("#save-route")
    saved_folded=inserting.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes[0]")
    assert len(saved_folded["outbound"]["stops"])==3 and len(saved_folded["inbound"]["stops"])==4
    # Historical periods are immutable snapshots until explicitly edited;
    # route, network and report selector show the selected period only.
    history=browser.new_context(viewport={"width":1366,"height":950},accept_downloads=True).new_page()
    history.goto("http://127.0.0.1:8765/")
    history.fill("#number","9")
    history.fill("#start","始发")
    history.fill("#end","终点")
    history.fill("#company","甲公司")
    history.fill("#period-label","2018年版")
    historical_rows=history.locator("#outbound-rows .station-row")
    historical_rows.nth(0).locator('[data-field=station]').fill("旧站")
    historical_rows.nth(0).locator('[data-field=road]').fill("甲路")
    historical_rows.nth(1).locator('[data-field=station]').fill("终点")
    historical_rows.nth(1).locator('[data-field=road]').fill("乙路")
    historical_rows.nth(1).locator('[data-field=movement]').select_option("左转")
    history.click("#save-route")
    history.click("#copy-version")
    assert history.locator("#period-label").input_value()==""
    assert historical_rows.nth(0).locator('[data-field=station]').input_value()=="旧站"
    assert history.locator("#company").input_value()=="甲公司"
    history.fill("#company","乙公司")
    history.fill("#period-label","改道后")
    history.fill("#number","19")
    history.fill("#start","新始发")
    history.fill("#end","新终点")
    assert "19 · 新始发 → 新终点" in history.locator("#history-version-list").inner_text()
    historical_rows.nth(0).locator('[data-field=station]').fill("新站")
    historical_rows.nth(1).locator('[data-field=station]').fill("新终点")
    history.click("#save-route")
    versions=history.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes")
    assert len(versions)==2 and history.locator("#route-count").inner_text()=="1"
    assert versions[0]["outbound"]["stops"][0]["station"]=="旧站"
    assert versions[1]["outbound"]["stops"][0]["station"]=="新站"
    assert versions[1]["familyId"]==versions[0]["id"]
    assert [r["company"] for r in versions]==["甲公司","乙公司"]
    assert [(r["number"],r["start"],r["end"]) for r in versions]==[("9","始发","终点"),("19","新始发","新终点")]
    assert history.locator("#history-family").is_disabled()
    assert history.locator("#history-version-list .history-version").count()==2
    assert "9 · 始发 → 终点" in history.locator("#history-version-list").inner_text()
    assert "19 · 新始发 → 新终点" in history.locator("#history-version-list").inner_text()
    assert history.locator("#route-list .company-heading").all_text_contents()==["甲公司","乙公司"]
    history.select_option("#sidebar-company","company:甲公司")
    assert history.locator("#route-list .route-item").count()==1
    assert "2018年版" in history.locator("#route-list").inner_text()
    history.select_option("#sidebar-company","all")
    history.reload()
    history.click("#tab-diagram")
    history.select_option("#diagram-route","saved:"+versions[0]["id"])
    assert "旧站" in history.locator("#diagram-details").inner_text()
    assert "新站" not in history.locator("#diagram-details").inner_text()
    old_color=history.locator("#diagram-canvas .route-line").first.get_attribute("stroke")
    history.select_option("#diagram-route","saved:"+versions[1]["id"])
    assert "新站" in history.locator("#diagram-details").inner_text()
    assert history.locator("#diagram-canvas .route-line").first.get_attribute("stroke")==old_color
    history.click("#tab-network")
    draw_network(history)
    assert history.locator("#diagram-canvas .network-station").count()==2
    history.click("#network-picker-summary")
    history.select_option("#network-period","period:2018年版")
    history.select_option("#network-company","company:甲公司")
    draw_network(history,clear=True)
    assert "旧站" in history.locator("#diagram-canvas").text_content()
    assert "新站" not in history.locator("#diagram-canvas").text_content()
    history.click("#network-picker-summary")
    history.select_option("#network-company","all")
    history.select_option("#network-period","period:2018年版")
    draw_network(history,clear=True)
    assert "旧站" in history.locator("#diagram-canvas").text_content()
    assert "新站" not in history.locator("#diagram-canvas").text_content()
    history.click("#tab-diagram")
    history.click("#diagram-announcement")
    assert history.locator("#announce-station-name").inner_text()=="新站"
    expect(history.locator("#announce-play")).to_be_disabled()
    assert history.locator("#announce-template .template-row").count()==0
    # Generate a tiny original WAV fixture (no third-party audio).
    buf=io.BytesIO()
    with wave.open(buf,"wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(16000)
        wav.writeframes(b"".join(struct.pack("<h",int(1000*math.sin(2*math.pi*440*i/16000))) for i in range(3200)))
    fixture=buf.getvalue()
    def add_audio(kind,label,filename=None):
        history.select_option("#audio-kind",kind)
        history.fill("#audio-label",label)
        history.locator("#audio-file").set_input_files({"name":filename or label+".wav","mimeType":"audio/wav","buffer":fixture})
        history.click("#audio-upload")
        expect(history.locator("#announce-message")).to_have_text("音频片段已保存在本机："+label,timeout=10000)
        expect(history.locator("#audio-upload")).to_be_enabled()
    old_scope=json.dumps(["甲公司","2018年版"],ensure_ascii=False,separators=(",",":"))
    new_scope=json.dumps(["乙公司","改道后"],ensure_ascii=False,separators=(",",":"))
    # Restore explicitly saved legacy templates (never generate them in production).
    def restore_test_profiles(page, profiles):
        backup={"format":"shantou-bus-audio-library","version":3,"profiles":profiles,"clips":[]}
        expect(page.locator("#format-add")).to_be_enabled()
        page.once("dialog",lambda d:d.accept())
        page.locator("#audio-backup-file").set_input_files({"name":"test-profiles.json","mimeType":"application/json","buffer":json.dumps(backup,ensure_ascii=False).encode()})
        expect(page.locator("#announce-message")).to_have_text("音频库合并完成",timeout=10000)
    restore_test_profiles(history,[{"scope":s,"template":[{"kind":"station"},{"kind":"prompt","label":"通用提示"}]} for s in [old_scope,new_scope]])
    history.select_option("#announce-profile","profile:"+new_scope)
    assert "乙公司 · 改道后" in history.locator("#announce-profile-label").inner_text()
    assert "乙公司 · 改道后" in history.locator("#audio-profile-label").inner_text()
    expect(history.locator("#announce-play")).to_be_enabled()
    add_audio("station","新站")
    add_audio("station","新终点")
    add_audio("station","旧站")
    add_audio("prompt","通用提示")
    assert "缺音频" not in history.locator("#announce-preview").inner_text()
    assert history.locator("#announce-preview .audio-piece").all_text_contents()==["新站","通用提示"]
    history.click("#announce-play")
    expect(history.locator("#announce-play-state")).to_have_text("播放完毕",timeout=10000)
    # Reordering template, then restoring original sequence.
    history.locator("#announce-template [data-template-action=down]").first.click()
    expect(history.locator("#announce-preview .audio-piece").first).to_have_text("通用提示")
    history.locator("#announce-template [data-template-action=up]").nth(1).click()
    expect(history.locator("#announce-preview .audio-piece").first).to_have_text("新站")
    history.select_option("#announce-auto","1")
    history.fill("#announce-interval","0")
    history.click("#announce-play")
    expect(history.locator("#announce-station-name")).to_have_text("新终点",timeout=10000)
    expect(history.locator("#announce-play-state")).to_have_text("播放完毕",timeout=10000)
    history.click("#announce-prev")
    assert history.locator("#announce-station-name").inner_text()=="新站"
    history.select_option("#announce-auto","0")
    history.locator(".announce-station").nth(1).click()
    expect(history.locator("#announce-play-state")).to_have_text("播放完毕",timeout=10000)
    history.reload()
    history.click("#tab-announcement")
    history.select_option("#announce-route","saved:"+versions[0]["id"])
    history.select_option("#announce-profile","profile:"+old_scope)
    expect(history.locator("#announce-play")).to_be_enabled()
    assert "甲公司 · 2018年版" in history.locator("#announce-profile-label").inner_text()
    expect(history.locator("#audio-list .audio-asset")).to_have_count(0)
    assert "缺音频" in history.locator("#announce-preview").inner_text()
    add_audio("station","旧站","旧版站名.wav")
    add_audio("prompt","通用提示","旧版提示.wav")
    history.locator("#announce-template [data-template-action=down]").first.click()
    expect(history.locator("#announce-preview .audio-piece").first).to_have_text("通用提示")
    history.click("#announce-play")
    expect(history.locator("#announce-play-state")).to_have_text("播放完毕",timeout=10000)
    history.select_option("#announce-route","saved:"+versions[1]["id"])
    history.select_option("#announce-profile","profile:"+new_scope)
    expect(history.locator("#audio-list .audio-asset")).to_have_count(4)
    assert "旧版提示.wav" not in history.locator("#audio-list").inner_text()
    assert history.locator("#announce-preview .audio-piece").all_text_contents()==["新站","通用提示"]
    # Legacy global audio import does not overwrite or automatically fill scoped material.
    legacy_backup={"format":"shantou-bus-audio-library","version":1,
                   "template":[{"kind":"station"},{"kind":"prompt","label":"通用提示"}],
                   "clips":[{"kind":"station","label":"旧站","filename":"旧通用.wav",
                             "data":"data:audio/wav;base64,"+base64.b64encode(fixture).decode()}]}
    history.once("dialog",lambda d:d.accept())
    history.locator("#audio-backup-file").set_input_files({"name":"legacy.json","mimeType":"application/json","buffer":json.dumps(legacy_backup,ensure_ascii=False).encode()})
    expect(history.locator("#announce-message")).to_have_text("音频库合并完成",timeout=10000)
    expect(history.locator("#audio-list .audio-asset")).to_have_count(4)
    history.select_option("#announce-profile","profile:")
    expect(history.locator("#audio-list .audio-asset")).to_have_count(1)
    assert "旧通用.wav" in history.locator("#audio-list").inner_text()
    history.select_option("#announce-profile","profile:"+new_scope)
    expect(history.locator("#audio-list .audio-asset")).to_have_count(4)
    # A backup captures every company/period even when only one is visible.
    with history.expect_download() as announcement_download:
        history.click("#audio-export")
    audio_backup=json.load(open(announcement_download.value.path(),encoding="utf-8"))
    assert audio_backup["format"]=="shantou-bus-audio-library" and audio_backup["version"]==5
    assert len(audio_backup["clips"])==7
    profiles={v["scope"]:v["template"] for v in audio_backup["profiles"]}
    old_scope=json.dumps(["甲公司","2018年版"],ensure_ascii=False,separators=(",",":"))
    new_scope=json.dumps(["乙公司","改道后"],ensure_ascii=False,separators=(",",":"))
    assert profiles[old_scope]==[{"kind":"prompt","label":"通用提示"},{"kind":"station"}]
    assert profiles[new_scope]==profiles[""]==[{"kind":"station"},{"kind":"prompt","label":"通用提示"}]
    assert {v["scope"] for v in audio_backup["clips"] if v["label"]=="旧站"}=={"",old_scope,new_scope}
    history.reload()
    history.click("#tab-announcement")
    history.select_option("#announce-route","saved:"+versions[0]["id"])
    history.select_option("#announce-profile","profile:"+old_scope)
    expect(history.locator("#audio-list .audio-asset")).to_have_count(2)
    assert "旧版提示.wav" in history.locator("#audio-list").inner_text()
    assert history.locator("#announce-preview .audio-piece").all_text_contents()==["通用提示","旧站"]
    history.select_option("#announce-route","saved:"+versions[1]["id"])
    history.select_option("#announce-profile","profile:"+new_scope)
    expect(history.locator("#audio-list .audio-asset")).to_have_count(4)
    # Restoring a genuine V2 backup (no language fields) preserves legacy scopes.
    legacy_v2={**audio_backup,"version":2,"clips":[{k:v for k,v in c.items() if k!="lang"} for c in audio_backup["clips"]]}
    history.once("dialog",lambda d:d.accept())
    history.locator("#audio-backup-file").set_input_files({"name":"scoped.json","mimeType":"application/json","buffer":json.dumps(legacy_v2,ensure_ascii=False).encode()})
    expect(history.locator("#announce-message")).to_have_text("音频库合并完成",timeout=10000)
    history.select_option("#announce-route","saved:"+versions[0]["id"])
    history.select_option("#announce-profile","profile:"+old_scope)
    expect(history.locator("#audio-list .audio-asset")).to_have_count(2)
    assert history.locator("#announce-preview .audio-piece").all_text_contents()==["通用提示","旧站"]
    history.set_viewport_size({"width":390,"height":844})
    assert history.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    history.screenshot(path="/tmp/shantou-route-announcement-mobile-test.png",full_page=True)
    assert history.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes")==versions
    history.click("#tab-entry")
    history.click("#new-route")
    history.fill("#number","9")
    history.fill("#start","始发")
    history.fill("#end","终点")
    history.fill("#company","丙公司")
    history.fill("#period-label","2018年版")
    history.locator("#outbound-rows .station-row").nth(0).locator('[data-field=station]').fill("另一公司站")
    history.locator("#outbound-rows .station-row").nth(0).locator('[data-field=road]').fill("其他路")
    history.click("#save-route")
    all_versions=history.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes")
    assert len(all_versions)==3 and history.locator("#route-count").inner_text()=="2"
    assert all_versions[:2]==versions and all_versions[2]["company"]=="丙公司"
    history.click("#tab-analysis")
    history.select_option("#analysis-company","company:丙公司")
    assert "其他路" in history.locator("#analysis-roads").inner_text()
    assert "甲路" not in history.locator("#analysis-roads").inner_text()
    # Independently entered versions can explicitly link to an older lineage,
    # even when every mutable identity field is different.
    history.click("#tab-entry")
    history.click("#new-route")
    history.fill("#number","99")
    history.fill("#start","第三始发")
    history.fill("#end","第三终点")
    history.fill("#company","丁公司")
    history.fill("#period-label","再次改道")
    history.select_option("#history-family","family:"+versions[0]["id"])
    history.locator("#outbound-rows .station-row").nth(0).locator('[data-field=station]').fill("第三站")
    history.locator("#outbound-rows .station-row").nth(0).locator('[data-field=road]').fill("第三路")
    assert history.locator("#history-version-list .history-version").count()==3
    history.click("#save-route")
    linked=history.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes")
    assert len(linked)==4 and linked[3]["familyId"]==versions[0]["id"]
    assert linked[:3]==all_versions
    assert history.locator("#route-count").inner_text()=="2"
    history.locator("#history-version-list [data-version-id]").first.click()
    assert history.locator("#number").input_value()=="9"
    assert history.locator("#start").input_value()=="始发"
    assert history.locator("#end").input_value()=="终点"
    history.locator("#history-version-list [data-version-id]").nth(1).click()
    assert history.locator("#number").input_value()=="19"
    assert history.locator("#end").input_value()=="新终点"
    history.reload()
    assert history.locator("#history-version-list .history-version").count()==3
    assert history.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    # Same operator and era, same names, different route-specific multilingual orders.
    multi=browser.new_context(viewport={"width":1366,"height":950},accept_downloads=True).new_page()
    multi.goto("http://127.0.0.1:8765/")
    def make_route(number,period,company="测试公司"):
        multi.click("#new-route")
        multi.fill("#number",number)
        multi.fill("#start","同名站")
        multi.fill("#end","终点")
        multi.fill("#company",company)
        multi.fill("#period-label",period)
        rows=multi.locator("#outbound-rows .station-row")
        rows.nth(0).locator('[data-field=station]').fill("同名站")
        rows.nth(0).locator('[data-field=road]').fill("甲路")
        multi.click("#save-route")
    make_route("1","2020年版")
    make_route("2","2020年版")
    make_route("3","2024年版","借用公司")
    make_route("4","2024年版","借用公司")
    routes=multi.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes")
    scopes=[json.dumps(["route",r["id"],"v3"],ensure_ascii=False,separators=(",",":")) for r in routes]
    shared=json.dumps(["测试公司","2020年版"],ensure_ascii=False,separators=(",",":"))
    multi.click("#tab-announcement")
    multi.select_option("#announce-route","saved:"+routes[0]["id"])
    expect(multi.locator("#format-add")).to_be_enabled()
    expect(multi.locator("#announce-play")).to_be_disabled()
    assert multi.locator("#announce-template .template-row").count()==0
    restore_test_profiles(multi,[{"scope":scope,"template":[part for lang in ["zh","teo","en"] for part in [{"kind":"station","lang":lang},{"kind":"prompt","lang":lang,"label":("线路一提示" if i==0 else "线路二提示" if i==1 else "提示语")}]]} for i,scope in enumerate(scopes)])
    def select_route(i):
        multi.select_option("#announce-route","saved:"+routes[i]["id"])
        assert "线路专属" in multi.locator("#announce-profile-label").inner_text()
        assert multi.locator("#announce-profile").input_value()=="auto"
        expect(multi.locator("#announce-play")).to_be_enabled()
    def upload(lang,kind,label,filename):
        multi.select_option("#audio-language",lang)
        multi.select_option("#audio-kind",kind)
        multi.fill("#audio-label",label)
        multi.locator("#audio-file").set_input_files({"name":filename,"mimeType":"audio/wav","buffer":fixture})
        multi.click("#audio-upload")
        expect(multi.locator("#announce-message")).to_have_text("音频片段已保存在本机："+label,timeout=10000)
        expect(multi.locator("#audio-upload")).to_be_enabled()
    def order():
        return multi.locator("#announce-template [data-template-language]").evaluate_all("(nodes)=>nodes.map(n=>n.value)")
    select_route(0)
    assert order()==["zh","zh","teo","teo","en","en"]
    multi.select_option("#audio-scope",shared)
    for lang in ["zh","teo","en"]:
        upload(lang,"station","同名站",lang+"共用站名.wav")
    multi.select_option("#audio-scope",scopes[0])
    for lang in ["zh","teo","en"]:
        upload(lang,"prompt","线路一提示",lang+"线路一.wav")
    assert "缺音频" not in multi.locator("#announce-preview").inner_text()
    assert multi.locator("#announce-preview .audio-piece").all_text_contents()==["普通话 · 同名站","普通话 · 线路一提示","潮汕话 · 同名站","潮汕话 · 线路一提示","英语 · 同名站","英语 · 线路一提示"]
    upload("teo","station","同名站","潮汕话线路一专属.wav")
    assert multi.locator("#announce-preview .audio-piece").nth(2).get_attribute("title") is None
    multi.click("#announce-play")
    expect(multi.locator("#announce-play-state")).to_have_text("播放完毕",timeout=10000)
    select_route(1)
    assert order()==["zh","zh","teo","teo","en","en"]
    assert "线路一提示" not in multi.locator("#announce-preview").inner_text()
    for lang in ["zh","teo","en"]:
        upload(lang,"prompt","线路二提示",lang+"线路二.wav")
    # Manually move the two Chaoshan fragments ahead of Mandarin.
    def move_to_front(page):
        for i in [2,1,3,2]:
            page.locator("#announce-template .template-row").nth(i).locator("[data-template-action=up]").click()
            expect(page.locator("#announce-message")).to_have_text("报站片段顺序已保存")
    move_to_front(multi)
    expect(multi.locator("#announce-preview .audio-piece").first).to_have_text("潮汕话 · 同名站")
    assert order()==["teo","teo","zh","zh","en","en"]
    assert multi.locator("#announce-preview .audio-piece").first.get_attribute("title")=="公司时期共用音频"
    assert "缺音频" not in multi.locator("#announce-preview").inner_text()
    multi.click("#announce-play")
    expect(multi.locator("#announce-play-state")).to_have_text("播放完毕",timeout=10000)
    select_route(2)
    assert "缺音频" in multi.locator("#announce-preview").inner_text()
    assert order()==["zh","zh","teo","teo","en","en"]
    select_route(0)
    assert order()==["zh","zh","teo","teo","en","en"]
    assert multi.locator("#announce-preview .audio-piece").nth(2).get_attribute("title") is None
    assert "线路二提示" not in multi.locator("#announce-preview").inner_text()
    multi.reload()
    multi.click("#tab-announcement")
    select_route(1)
    expect(multi.locator("#announce-preview .audio-piece").first).to_have_text("潮汕话 · 同名站")
    assert "缺音频" not in multi.locator("#announce-preview").inner_text()
    multi.select_option("#audio-filter-language","en")
    expect(multi.locator("#audio-list .audio-asset")).to_have_count(1)
    multi.select_option("#audio-filter-language","all")
    with multi.expect_download() as dl:
        multi.click("#audio-export")
    multi_backup=json.load(open(dl.value.path(),encoding="utf-8"))
    assert multi_backup["version"]==5 and len(multi_backup["clips"])==10
    assert {c["lang"] for c in multi_backup["clips"]}=={"zh","teo","en"}
    profiles={p["scope"]:p["template"] for p in multi_backup["profiles"]}
    assert [p["lang"] for p in profiles[scopes[0]]]==["zh","zh","teo","teo","en","en"]
    assert [p["lang"] for p in profiles[scopes[1]]]==["teo","teo","zh","zh","en","en"]
    # Import genuine V3 and verify the language tags and route order survive.
    old_v3={k:v for k,v in multi_backup.items() if k!="fallbackRules"}
    old_v3["version"]=3
    multi.once("dialog",lambda d:d.accept())
    multi.locator("#audio-backup-file").set_input_files({"name":"multilingual.json","mimeType":"application/json","buffer":json.dumps(old_v3,ensure_ascii=False).encode()})
    expect(multi.locator("#announce-message")).to_have_text("音频库合并完成",timeout=10000)
    assert order()==["teo","teo","zh","zh","en","en"]
    # Cross-operator, cross-era borrowing is opt-in, filtered and ordered.
    select_route(2)
    assert "缺音频" in multi.locator("#announce-preview").inner_text()
    expect(multi.locator("#announce-preview .borrowed")).to_have_count(0)
    borrower_shared=json.dumps(["借用公司","2024年版"],ensure_ascii=False,separators=(",",":"))
    def add_borrow(source,kind,lang):
        multi.select_option("#borrow-source","source:"+source)
        multi.select_option("#borrow-kind",kind)
        multi.select_option("#borrow-language",lang)
        multi.click("#borrow-add")
        expect(multi.locator("#announce-message")).to_have_text("备用音频来源已保存",timeout=10000)
    multi.select_option("#borrow-target","company")
    add_borrow(shared,"station","zh")
    expect(multi.locator("#announce-preview .borrowed")).to_have_count(1)
    assert multi.locator("#announce-preview .audio-piece").first.get_attribute("title")=="借用音频 · 测试公司 · 2020年版"
    select_route(3)
    expect(multi.locator("#announce-preview .borrowed")).to_have_count(1)
    assert "继承的公司时期备用来源" in multi.locator("#borrow-inherited").inner_text()
    assert "缺音频" in multi.locator("#announce-preview").inner_text()
    select_route(2)
    assert multi.locator("#borrow-target").input_value()=="profile"
    add_borrow(shared,"station","all")
    expect(multi.locator("#announce-preview .borrowed")).to_have_count(3)
    add_borrow(scopes[0],"all","all")
    # Borrowed prompt labels are available while keeping the borrower's own language order.
    for i in [1,3,5]:
        multi.locator("#announce-template .template-row").nth(i).locator("[data-template-prompt]").select_option("线路一提示")
        expect(multi.locator("#announce-message")).to_have_text("报站片段顺序已保存")
    expect(multi.locator("#announce-preview .borrowed")).to_have_count(6)
    assert "缺音频" not in multi.locator("#announce-preview").inner_text()
    assert multi.locator("#announce-preview .audio-piece").nth(2).get_attribute("title")=="借用音频 · 测试公司 · 2020年版"
    multi.locator("#borrow-list [data-borrow-action=up]").nth(1).click()
    expect(multi.locator("#announce-message")).to_have_text("备用音频来源已保存")
    assert "线路专属" in multi.locator("#announce-preview .audio-piece").nth(2).get_attribute("title")
    multi.click("#announce-play")
    expect(multi.locator("#announce-play-state")).to_have_text("播放完毕",timeout=10000)
    upload("zh","station","同名站","借用公司自己的普通话.wav")
    assert multi.locator("#announce-preview .audio-piece").first.get_attribute("title") is None
    expect(multi.locator("#announce-preview .borrowed")).to_have_count(5)
    # Backup V4 stores both company-wide and per-route ordered rules.
    with multi.expect_download() as borrowed_download:
        multi.click("#audio-export")
    borrow_backup=json.load(open(borrowed_download.value.path(),encoding="utf-8"))
    assert borrow_backup["version"]==5
    rules={v["scope"]:v["rules"] for v in borrow_backup["fallbackRules"]}
    assert rules[borrower_shared]==[{"source":shared,"kind":"station","lang":"zh"}]
    assert [r["source"] for r in rules[scopes[2]]]==[scopes[0],shared]
    # Removing an explicit rule immediately exposes missing data; restoring reverses that.
    multi.locator("#borrow-list [data-borrow-action=delete]").first.click()
    expect(multi.locator("#announce-message")).to_have_text("备用音频来源已保存")
    assert "缺音频" in multi.locator("#announce-preview").inner_text()
    old_v4={k:v for k,v in borrow_backup.items() if k not in ["formatNames","formatDefaults"]}
    old_v4["version"]=4
    multi.once("dialog",lambda d:d.accept())
    multi.locator("#audio-backup-file").set_input_files({"name":"borrowed.json","mimeType":"application/json","buffer":json.dumps(old_v4,ensure_ascii=False).encode()})
    expect(multi.locator("#announce-message")).to_have_text("音频库合并完成",timeout=10000)
    expect(multi.locator("#announce-preview .borrowed")).to_have_count(5)
    multi.reload()
    multi.click("#tab-announcement")
    select_route(2)
    expect(multi.locator("#announce-preview .borrowed")).to_have_count(5)
    assert "线路专属" in multi.locator("#announce-preview .audio-piece").nth(2).get_attribute("title")
    select_route(3)
    expect(multi.locator("#announce-preview .borrowed")).to_have_count(1)
    select_route(0)
    expect(multi.locator("#announce-preview .borrowed")).to_have_count(0)
    select_route(2)
    # Multiple named formats within precisely the same saved route + era.
    select_route(0)
    assert "原有格式" in multi.locator("#format-current").inner_text()
    original_order=order()
    multi.fill("#format-name","旧车版")
    multi.click("#format-add")
    expect(multi.locator("#announce-message")).to_have_text("已新增报站格式：旧车版")
    first_format=multi.locator("#announce-profile").input_value()[8:]
    assert json.loads(first_format)[:2]==["format",routes[0]["id"]]
    assert order()==[]
    expect(multi.locator("#announce-play")).to_be_disabled()
    def add_parts(page,languages,prompt):
        for lang in languages:
            page.select_option("#template-new-language",lang)
            page.click("#announce-add-station")
            expect(page.locator("#announce-message")).to_have_text("报站片段顺序已保存")
            page.select_option("#announce-prompt-choice",prompt)
            page.click("#announce-add-prompt")
            expect(page.locator("#announce-message")).to_have_text("报站片段顺序已保存")
    add_parts(multi,["zh","teo","en"],"线路一提示")
    assert "缺音频" not in multi.locator("#announce-preview").inner_text()
    assert multi.locator("#announce-preview .audio-piece").nth(2).get_attribute("title")=="线路共用音频"
    move_to_front(multi)
    assert order()==["teo","teo","zh","zh","en","en"]
    # Override just this format with its own recording of the same prompt.
    upload("teo","prompt","线路一提示","旧车专属.wav")
    assert multi.locator("#announce-preview .audio-piece").nth(1).get_attribute("title") is None
    multi.click("#announce-play")
    expect(multi.locator("#announce-play-state")).to_have_text("播放完毕",timeout=10000)
    multi.fill("#format-name","新车版")
    multi.click("#format-add")
    expect(multi.locator("#announce-message")).to_have_text("已新增报站格式：新车版")
    second_format=multi.locator("#announce-profile").input_value()[8:]
    assert first_format!=second_format and json.loads(second_format)[:2]==["format",routes[0]["id"]]
    assert order()==[]
    add_parts(multi,["zh","teo","en"],"线路一提示")
    assert order()==original_order
    assert "旧车专属.wav" not in multi.locator("#audio-list").inner_text()
    multi.fill("#format-name","新车普通话版")
    multi.click("#format-rename")
    expect(multi.locator("#announce-message")).to_have_text("报站格式名称已保存")
    assert multi.locator("#announce-profile").input_value()=="profile:"+second_format
    multi.select_option("#announce-profile","profile:"+first_format)
    assert order()==["teo","teo","zh","zh","en","en"]
    assert "旧车专属.wav" in multi.locator("#audio-list").inner_text()
    multi.click("#format-default")
    expect(multi.locator("#announce-message")).to_have_text("已设为本线路默认报站格式")
    select_route(1)
    select_route(0)
    assert "旧车版" in multi.locator("#format-current").inner_text()
    assert order()==["teo","teo","zh","zh","en","en"]
    multi.reload()
    multi.click("#tab-announcement")
    select_route(0)
    expect(multi.locator("#format-current")).to_have_text("当前格式：旧车版")
    assert order()==["teo","teo","zh","zh","en","en"]
    multi.select_option("#announce-profile","profile:"+scopes[0])
    assert order()==original_order
    assert "缺音频" not in multi.locator("#announce-preview").inner_text()
    assert "旧车专属.wav" not in multi.locator("#audio-list").inner_text()
    # Create then remove an empty format; it must not delete route/shared assets.
    multi.fill("#format-name","临时测试格式")
    multi.select_option("#format-kind","special")
    multi.click("#format-add")
    expect(multi.locator("#announce-message")).to_have_text("已新增报站格式：临时测试格式")
    special_format=multi.locator("#announce-profile").input_value()[8:]
    assert order()==[]
    expect(multi.locator("#format-default")).to_be_disabled()
    multi.select_option("#template-new-language","zh")
    multi.locator("#announce-add-station").drag_to(multi.locator("#announce-template"))
    expect(multi.locator("#announce-template .template-row")).to_have_count(1)
    multi.click("#special-bind")
    expect(multi.locator("#announce-message")).to_have_text("特别报站绑定已保存")
    multi.select_option("#announce-profile","auto")
    assert "特别报站" in multi.locator("#announce-play-template").inner_text()
    assert multi.locator("#announce-preview .audio-piece").count()==1
    multi.select_option("#announce-profile","profile:"+special_format)
    multi.click("#announce-play")
    expect(multi.locator("#announce-play-state")).to_have_text("播放完毕",timeout=10000)
    multi.once("dialog",lambda d:d.accept())
    multi.click("#format-delete")
    expect(multi.locator("#announce-message")).to_have_text("已删除报站格式")
    assert "旧车版" in multi.locator("#format-current").inner_text()
    with multi.expect_download() as formats_download:
        multi.click("#audio-export")
    format_backup=json.load(open(formats_download.value.path(),encoding="utf-8"))
    assert format_backup["version"]==5
    assert {v["scope"]:v["name"] for v in format_backup["formatNames"]}=={first_format:"旧车版",second_format:"新车普通话版"}
    assert {v["scope"]:v["format"] for v in format_backup["formatDefaults"]}[scopes[0]]==first_format
    multi.select_option("#announce-profile","profile:"+scopes[0])
    multi.click("#format-default")
    expect(multi.locator("#announce-message")).to_have_text("已设为本线路默认报站格式")
    multi.once("dialog",lambda d:d.accept())
    multi.locator("#audio-backup-file").set_input_files({"name":"formats.json","mimeType":"application/json","buffer":json.dumps(format_backup,ensure_ascii=False).encode()})
    expect(multi.locator("#announce-message")).to_have_text("音频库合并完成",timeout=10000)
    select_route(1)
    select_route(0)
    assert "旧车版" in multi.locator("#format-current").inner_text()
    assert order()==["teo","teo","zh","zh","en","en"]
    multi.select_option("#announce-profile","profile:"+second_format)
    assert order()==original_order
    multi.set_viewport_size({"width":390,"height":844})
    assert multi.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    multi.screenshot(path="/tmp/shantou-route-multilingual-test.png",full_page=True)
    # Browser-facing GitHub synchronization with a fake REST service. Requests
    # are intercepted; this test never uploads fixture or personal data to GitHub.
    git={"head":"a"*40,"commits":{"a"*40:{"tree":{"sha":"b"*40}}},"trees":{"b"*40:{}},"blobs":{},"patches":[]}
    prefix="/repos/SkyskiTown/Shantou-Bus-Map"
    def fake_id(value):
        return hashlib.sha1(json.dumps(value,sort_keys=True,ensure_ascii=False).encode()).hexdigest()
    def github_mock(route):
        req=route.request
        headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,content-type,accept","Access-Control-Allow-Methods":"GET,POST,PATCH,OPTIONS"}
        if req.method=="OPTIONS":
            route.fulfill(status=204,headers=headers,body="");return
        path=urlsplit(req.url).path.removeprefix(prefix)
        data=req.post_data_json if req.method in ("POST","PATCH") else None
        status=200
        if path=="/git/ref/heads/bus-data": out={"object":{"sha":git["head"]}}
        elif path.startswith("/git/commits/"): out=git["commits"][path.split("/")[-1]]
        elif path.startswith("/git/trees/"):
            tree=git["trees"][path.split("/")[-1]]
            out={"truncated":False,"tree":[{"path":p,"type":"blob","sha":v} for p,v in tree.items()]}
        elif path=="/git/blobs" and req.method=="POST":
            raw=base64.b64decode(data["content"]);h=hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
            git["blobs"][h]=raw;out={"sha":h};status=201
        elif path.startswith("/git/blobs/"):
            raw=git["blobs"][path.split("/")[-1]];out={"encoding":"base64","content":base64.b64encode(raw).decode(),"size":len(raw)}
        elif path=="/git/trees" and req.method=="POST":
            tree=dict(git["trees"][data["base_tree"]])
            for f in data["tree"]:
                if f["sha"] is None: tree.pop(f["path"],None)
                else: tree[f["path"]]=f["sha"]
            h=fake_id(tree);git["trees"][h]=tree;out={"sha":h};status=201
        elif path=="/git/commits" and req.method=="POST":
            h=fake_id(data);git["commits"][h]={"tree":{"sha":data["tree"]},"parents":data["parents"]};out={"sha":h};status=201
        elif path=="/git/refs/heads/bus-data" and req.method=="PATCH":
            assert data["force"] is False
            assert git["commits"][data["sha"]]["parents"]==[git["head"]]
            git["head"]=data["sha"];git["patches"].append(data);out={"object":{"sha":git["head"]}}
        else:
            status=404;out={"message":"unexpected mock request "+path}
        route.fulfill(status=status,headers=headers,content_type="application/json",body=json.dumps(out))
    sync_context=browser.new_context(viewport={"width":1366,"height":950})
    sync_context.route("https://api.github.com/**",github_mock)
    sync=sync_context.new_page()
    sync.goto("http://127.0.0.1:8765/")
    sync.fill("#number","同步测试1")
    sync.fill("#start","甲站")
    sync.fill("#end","乙站")
    sync.fill("#company","测试公司")
    sync.fill("#period-label","测试时期")
    sync.locator("#outbound-rows .station-row").first.locator('[data-field=station]').fill("甲站")
    sync.locator("#outbound-rows .station-row").first.locator('[data-field=road]').fill("甲路")
    sync.click("#save-route")
    sync.click("#repo-sync-open")
    sync.fill("#repo-token","fake-test-only-not-a-real-token")
    sync.check("#repo-public")
    sync.uncheck("#repo-drafts")
    sync.click("#repo-connect")
    expect(sync.locator("#repo-status")).to_have_text(re.compile("GitHub 已同步"),timeout=15000)
    assert git["patches"]
    def remote_tree():
        return git["trees"][git["commits"][git["head"]]["tree"]["sha"]]
    def remote_json(path):
        return json.loads(git["blobs"][remote_tree()[path]])
    assert remote_json("data/routes.json")["routes"][0]["number"]=="同步测试1"
    assert "draft" not in remote_json("data/routes.json")
    assert not sync.evaluate("JSON.stringify(localStorage).includes('fake-test-only-not-a-real-token')")
    assert sync.locator("#repo-token").input_value()==""
    sync.click("#repo-close")
    sync.fill("#number","同步测试2")
    sync.click("#save-route")
    sync.click("#repo-sync-open")
    expect(sync.locator("#repo-status")).to_have_text(re.compile("GitHub 已同步"),timeout=15000)
    assert remote_json("data/routes.json")["routes"][0]["number"]=="同步测试2"
    sync.click("#repo-close")
    sync.click("#tab-announcement")
    sync_id=sync.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes[0].id")
    sync.select_option("#announce-route","saved:"+sync_id)
    expect(sync.locator("#format-add")).to_be_enabled()
    expect(sync.locator("#announce-play")).to_be_disabled()
    sync.fill("#format-name","手动创建测试")
    sync.click("#format-add")
    expect(sync.locator("#announce-message")).to_have_text("已新增报站格式：手动创建测试")
    sync.fill("#audio-label","甲站")
    sync.select_option("#audio-language","zh")
    sync.locator("#audio-file").set_input_files({"name":"test.wav","mimeType":"audio/wav","buffer":fixture})
    sync.click("#audio-upload")
    expect(sync.locator("#announce-message")).to_have_text("音频片段已保存在本机：甲站",timeout=10000)
    sync.click("#repo-sync-open")
    expect(sync.locator("#repo-status")).to_have_text(re.compile("GitHub 已同步"),timeout=15000)
    audio_data=remote_json("data/announcement.json")
    assert len(audio_data["clips"])==1 and audio_data["clips"][0]["label"]=="甲站"
    assert git["blobs"][remote_tree()[audio_data["clips"][0]["path"]]]==fixture
    sync.click("#repo-close")
    sync.select_option("#template-new-language","teo")
    sync.click("#announce-add-station")
    expect(sync.locator("#announce-message")).to_have_text("报站片段顺序已保存")
    sync.click("#format-default")
    expect(sync.locator("#announce-message")).to_have_text("已设为本线路默认报站格式")
    sync.click("#repo-sync-open")
    expect(sync.locator("#repo-status")).to_have_text(re.compile("GitHub 已同步"),timeout=15000)
    assert any(v[0].startswith("template:") and v[1][0]["lang"]=="teo" for v in remote_json("data/announcement.json")["settings"])
    # Independently created reminders and directional virtual points sync as settings.
    sync.click("#repo-close")
    sync.fill("#format-name","车辆转弯提醒测试")
    sync.select_option("#format-kind","reminder")
    sync.click("#format-add")
    expect(sync.locator("#announce-message")).to_have_text("已新增报站格式：车辆转弯提醒测试")
    reminder=sync.locator("#announce-profile").input_value()[8:]
    expect(sync.locator("#announce-template .template-row")).to_have_count(0)
    expect(sync.locator("#announce-add-station")).to_be_disabled()
    sync.select_option("#audio-kind","prompt")
    sync.select_option("#audio-language","zh")
    sync.fill("#audio-label","转弯提醒测试")
    sync.locator("#audio-file").set_input_files({"name":"reminder-test.wav","mimeType":"audio/wav","buffer":fixture})
    sync.click("#audio-upload")
    expect(sync.locator("#announce-message")).to_have_text("音频片段已保存在本机：转弯提醒测试",timeout=10000)
    sync.select_option("#template-new-language","zh")
    sync.select_option("#announce-prompt-choice","转弯提醒测试")
    sync.click("#announce-add-prompt")
    expect(sync.locator("#announce-message")).to_have_text("报站片段顺序已保存")
    sync.fill("#virtual-name","转弯虚拟站")
    sync.select_option("#virtual-anchor","1")
    sync.select_option("#virtual-side","after")
    sync.select_option("#virtual-format",reminder)
    sync.uncheck("#virtual-auto-show")
    sync.click("#virtual-save")
    expect(sync.locator("#announce-message")).to_have_text("虚拟站设置已保存")
    expect(sync.locator("#virtual-list .virtual-config-row")).to_have_count(1)
    expect(sync.locator("#announce-stations .virtual-station")).to_have_count(1)
    sync.select_option("#reminder-choice",reminder)
    sync.click("#reminder-play")
    expect(sync.locator("#announce-play-state")).to_have_text("提醒播放完毕",timeout=10000)
    expect(sync.locator("#announce-station-name")).to_have_text("甲站")
    sync.locator("#announce-stations .virtual-station").click()
    expect(sync.locator("#announce-play-state")).to_have_text("播放完毕",timeout=10000)
    expect(sync.locator("#announce-station-name")).to_have_text("转弯虚拟站（虚拟站）")
    sync.select_option("#announce-auto","1")
    expect(sync.locator("#announce-stations .virtual-station")).to_have_count(0)
    expect(sync.locator("#announce-station-name")).to_have_text("甲站")
    sync.click("#announce-play")
    expect(sync.locator("#announce-play-state")).to_have_text("播放完毕",timeout=10000)
    sync.select_option("#announce-auto","0")
    sync.uncheck("#announce-show-virtual")
    expect(sync.locator("#announce-stations .virtual-station")).to_have_count(0)
    sync.check("#announce-show-virtual")
    expect(sync.locator("#announce-stations .virtual-station")).to_have_count(1)
    # Bulk overrides preserve the virtual name, anchor, and audio association.
    sync.locator("#virtual-list [data-virtual-action=edit]").click()
    sync.uncheck("#virtual-manual-play")
    sync.once("dialog",lambda d:d.accept())
    sync.click("#virtual-bulk-apply")
    expect(sync.locator("#announce-message")).to_have_text("虚拟站设置已保存")
    assert "手动：显示 / 不播报" in sync.locator("#virtual-list").inner_text()
    sync.click("#virtual-cancel")
    sync.click("#tab-entry")
    expect(sync.locator("#outbound-rows .entry-virtual")).to_have_count(1)
    assert sync.locator("#outbound-rows .station-row").count()==1
    sync.uncheck("#outbound-show-virtual")
    expect(sync.locator("#outbound-rows .entry-virtual")).to_have_count(0)
    sync.check("#outbound-show-virtual")
    sync.click("#tab-diagram")
    sync.select_option("#diagram-direction","outbound")
    expect(sync.locator("#diagram-canvas .diagram-virtual-station")).to_have_count(1)
    assert sync.locator("#diagram-canvas .diagram-virtual-station circle").first.get_attribute("stroke-dasharray")=="3 3"
    sync.uncheck("#diagram-show-virtual")
    expect(sync.locator("#diagram-canvas .diagram-virtual-station")).to_have_count(0)
    sync.check("#diagram-show-virtual")
    sync.click("#tab-network")
    draw_network(sync)
    expect(sync.locator("#diagram-canvas .diagram-virtual-station")).to_have_count(1)
    sync.click("#repo-sync-open")
    expect(sync.locator("#repo-status")).to_have_text(re.compile("GitHub 已同步"),timeout=15000)
    saved_virtuals=[v[1] for v in remote_json("data/announcement.json")["settings"] if v[0].startswith("virtualStops:")]
    assert len(saved_virtuals)==1 and saved_virtuals[0][0]["name"]=="转弯虚拟站" and saved_virtuals[0][0]["manualPlay"] is False
    assert len(remote_json("data/routes.json")["routes"][0]["outbound"]["stops"])==1
    # A different device commits while this page is open. No overwrite occurs.
    external=fake_id({"external":git["head"]});git["commits"][external]=dict(git["commits"][git["head"]]);git["head"]=external
    sync.click("#repo-close")
    sync.click("#tab-entry")
    sync.fill("#number","冲突时本机仍保留")
    sync.click("#save-route")
    sync.click("#repo-sync-open")
    expect(sync.locator("#repo-status")).to_have_text(re.compile("仓库已出现新版本"),timeout=15000)
    assert git["head"]==external
    assert remote_json("data/routes.json")["routes"][0]["number"]=="同步测试2"
    assert sync.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes[0].number")=="冲突时本机仍保留"
    pull_context=browser.new_context(viewport={"width":1366,"height":950})
    pull_context.route("https://api.github.com/**",github_mock)
    restored=pull_context.new_page()
    restored.goto("http://127.0.0.1:8765/")
    restored.click("#repo-sync-open")
    restored.once("dialog",lambda d:d.accept())
    restored.click("#repo-pull")
    expect(restored.locator("#repo-status")).to_have_text(re.compile("已从 GitHub 恢复"),timeout=15000)
    restored.click("#repo-close")
    assert restored.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes[0].number")=="同步测试2"
    saved_id=restored.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes[0].id")
    restored.click("#tab-announcement")
    restored.select_option("#announce-route","saved:"+saved_id)
    expect(restored.locator("#audio-list .audio-asset")).to_have_count(1)
    assert "test.wav" in restored.locator("#audio-list").inner_text()
    assert restored.locator("#announce-template [data-template-language]").first.input_value()=="teo"
    expect(restored.locator("#virtual-list .virtual-config-row")).to_have_count(1)
    assert "转弯虚拟站" in restored.locator("#virtual-list").inner_text()
    expect(restored.locator("#announce-stations .virtual-station")).to_have_count(1)
    restored.set_viewport_size({"width":390,"height":844})
    restored.click("#repo-sync-open")
    assert restored.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    restored.screenshot(path="/tmp/shantou-route-github-sync-test.png",full_page=True)

    # A formal terminus may follow an optional, unlocated stop. Marking it
    # preserves station order and steps, survives reload, and starts announcements there.
    flexible=browser.new_context(viewport={"width":390,"height":844}).new_page()
    flex_route={"id":"flex-start","number":"3","start":"万吉工业区","end":"龟桥北路",
      "outbound":{"heading":"","stops":[{"station":"矢崎(班次进入)","road":"","movement":""},{"station":"万吉工业区","road":"工业路","movement":""},{"station":"龟桥北路","road":"龟桥北路","movement":"右转"}]},
      "inbound":{"heading":"","stops":[]}}
    flex_data={"format":"shantou-bus-route-records","version":1,"routes":[flex_route],"draft":flex_route,"draftRevision":2}
    flexible.add_init_script("if (!localStorage.getItem('shantou-bus-route-records-v1')) localStorage.setItem('shantou-bus-route-records-v1',"+json.dumps(json.dumps(flex_data,ensure_ascii=False))+")")
    flexible.goto("http://127.0.0.1:8765/")
    flex_rows=flexible.locator("#outbound-rows .station-row")
    assert flex_rows.nth(0).locator("[data-official-start=true]").count()==1
    flex_rows.nth(1).locator("[data-action=set-start]").click()
    assert flex_rows.nth(1).locator("[data-official-start=true]").count()==1
    assert flex_rows.nth(0).locator("[data-action=set-start]").count()==1
    assert flex_rows.nth(1).locator("[data-field=movement] option").first.inner_text()=="首站（无需选择）"
    assert flex_rows.nth(0).locator("[data-field=station]").input_value()=="矢崎(班次进入)"
    flex_rows.nth(1).locator("[data-field=road]").fill("工业北路")
    flexible.click("#save-route")
    flexible.reload()
    assert flex_rows.nth(1).locator("[data-official-start=true]").count()==1
    assert flexible.evaluate("JSON.parse(localStorage.getItem('shantou-bus-route-records-v1')).routes[0].outbound.stops[1].isStart")
    flexible.click("#tab-diagram")
    flexible.select_option("#diagram-direction","outbound")
    assert flexible.locator('.diagram-station[data-official-start=true][data-station-name="万吉工业区"]').count()==1
    assert flexible.locator('.diagram-station[data-station-name="矢崎(班次进入)"]').count()==0
    assert flexible.locator("#diagram-details").get_by_text("矢崎(班次进入)",exact=False).count()==1
    flexible.click("#tab-announcement")
    assert flexible.locator("#announce-station-name").inner_text()=="万吉工业区"
    flexible.click("#announce-prev")
    assert flexible.locator("#announce-station-name").inner_text()=="矢崎(班次进入)"
    flexible.click("#tab-entry")
    flex_rows.nth(0).locator("[data-action=set-start]").click()
    assert flex_rows.nth(0).locator("[data-official-start=true]").count()==1
    assert flexible.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    # The matching formal terminus may precede the optional last stop.
    flexible.click("#copy-to-inbound")
    flex_back=flexible.locator("#inbound-rows .station-row")
    assert flex_back.count()==3
    flex_back.nth(1).locator("[data-action=set-end]").click()
    assert flex_back.nth(1).locator("[data-official-end=true]").count()==1
    assert flex_back.nth(2).locator("[data-action=set-end]").count()==1
    assert flex_back.nth(2).locator("[data-field=station]").input_value()=="矢崎(班次进入)"
    flexible.click("#save-route")
    flexible.reload()
    assert flex_back.nth(1).locator("[data-official-end=true]").count()==1
    flexible.click("#tab-announcement")
    flexible.select_option("#announce-direction","inbound")
    flexible.click("#announce-next")
    assert flexible.locator("#announce-station-name").inner_text()=="万吉工业区"
    assert flexible.locator("#announce-next-name").inner_text()=="终点站"
    flexible.click("#announce-next")
    assert flexible.locator("#announce-station-name").inner_text()=="矢崎(班次进入)"
    assert flexible.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
    flexible.close()

    # Direction labels must follow the actual destination for double-ended dispatch.
    double_ctx=browser.new_context(viewport={"width":1366,"height":950})
    double_page=double_ctx.new_page()
    double_errors=[]
    double_page.on("pageerror",lambda error:double_errors.append(str(error)))
    double_route={"id":"double-ended","number":"4","start":"华新城","end":"火车站","dispatchMode":"bidirectional","inboundProvisional":True,
      "outbound":{"heading":"","stops":[{"station":"华新城","road":"潮汕路","movement":""},{"station":"火车站","road":"珠江路","movement":"左转"}]},
      "inbound":{"heading":"","stops":[{"station":"火车站","road":"珠江路","movement":""},{"station":"华新城","road":"潮汕路","movement":"右转"}]}}
    double_data={"format":"shantou-bus-route-records","version":1,"routes":[double_route],"draft":double_route,"draftRevision":2}
    double_page.add_init_script("if (!localStorage.getItem('shantou-bus-route-records-v1')) localStorage.setItem('shantou-bus-route-records-v1',"+json.dumps(json.dumps(double_data,ensure_ascii=False))+")")
    double_page.goto("http://127.0.0.1:8765/")
    expect(double_page.locator("#outbound-title")).to_have_text("往火车站方向")
    expect(double_page.locator("#inbound-title")).to_have_text("往华新城方向（待校对）")
    expect(double_page.locator("#inbound-provisional")).to_be_checked()
    double_page.click("#tab-diagram")
    expect(double_page.locator("#diagram-direction option[value=outbound]")).to_have_text("往火车站方向")
    expect(double_page.locator("#diagram-direction option[value=inbound]")).to_have_text("往华新城方向")
    double_page.click("#tab-announcement")
    expect(double_page.locator("#announce-direction option[value=inbound]")).to_have_text("往华新城方向")
    double_page.click("#tab-entry")
    double_page.select_option("#dispatch-mode","dual-loop")
    expect(double_page.locator("#outbound-title")).to_have_text("往火车站方向")
    expect(double_page.locator("#copy-to-inbound")).to_be_disabled()
    expect(double_page.locator("#copy-to-outbound")).to_be_disabled()
    double_page.locator("#inbound-provisional").uncheck()
    double_page.click("#save-route")
    double_page.reload()
    expect(double_page.locator("#dispatch-mode")).to_have_value("dual-loop")
    expect(double_page.locator("#inbound-title")).to_have_text("往华新城方向")
    expect(double_page.locator("#inbound-provisional")).not_to_be_checked()
    assert not double_errors,double_errors
    double_ctx.close()
    # Verified historic alias: same Chao Shan Road marker, different source names.
    alias_ctx=browser.new_context(viewport={"width":1366,"height":950})
    alias=alias_ctx.new_page()
    alias_errors=[]
    alias.on("pageerror",lambda error:alias_errors.append(str(error)))
    def alias_route(rid,number,outname,backname):
        def direction(first,name,last):
            return {"heading":"","stops":[{"station":first,"road":"潮汕路","movement":""},{"station":name,"road":"潮汕路","movement":"直行"},{"station":last,"road":"潮汕路","movement":"直行"}]}
        return {"id":rid,"number":number,"start":"电视塔","end":"下岐","outbound":direction("电视塔",outname,"下岐"),"inbound":direction("下岐",backname,"电视塔")}
    alias_one=alias_route("alias-13","13","农业科技园","农业科学园")
    alias_two=alias_route("alias-42","42","农业科学园","农业科学园")
    alias_data={"format":"shantou-bus-route-records","version":1,"routes":[alias_one,alias_two],"draft":alias_one,"draftRevision":2}
    alias.add_init_script("if (!localStorage.getItem('shantou-bus-route-records-v1')) localStorage.setItem('shantou-bus-route-records-v1',"+json.dumps(json.dumps(alias_data,ensure_ascii=False))+")")
    alias.goto("http://127.0.0.1:8765/")
    expect(alias.locator("#outbound-rows .station-row").nth(1).locator("[data-field=station]")).to_have_value("农业科技园")
    expect(alias.locator("#inbound-rows .station-row").nth(1).locator("[data-field=station]")).to_have_value("农业科学园")
    alias.click("#tab-diagram")
    overlay_alias=alias.locator('.overlay-station[data-station-name="农业科技园"][data-station-road="潮汕路"]')
    expect(overlay_alias).to_have_count(1)
    expect(overlay_alias).to_have_attribute("data-shared","true")
    expect(overlay_alias.locator("title")).to_contain_text("农业科学园")
    expect(alias.locator('.overlay-station[data-station-name="农业科学园"]')).to_have_count(0)
    alias.click("#tab-network")
    draw_network(alias)
    network_alias=alias.locator('.network-station[data-station-name="农业科技园"][data-station-road="潮汕路"]')
    expect(network_alias).to_have_count(1)
    expect(network_alias).to_have_attribute("data-route-count","2")
    expect(network_alias.locator(":scope > title")).to_contain_text("农业科学园")
    assert not alias_errors,alias_errors
    alias_ctx.close()
    browser.close()
print("PASS: 22-row bulk entry, independent counts, protected shrink, dropdown movements, draft persistence, analysis, export, legacy data, reverse copy, route colors, directional arrows, trackpad zoom/pan, mouse drag, direct insertion, independent list folding, both-direction overlay, historical periods with changed route identity, company classification, company-and-period scoped audio, legacy/V2/V3/V4/V5 audio backup, multilingual route-specific templates, explicit cross-operator audio fallback, same-era multiple named formats, atomic mocked GitHub save and recovery, mobile layout")

