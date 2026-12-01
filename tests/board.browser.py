# 리본 보드게임 손님 탭 ↔ Boardarchive 실제 연결 시험 (Playwright + Chrome).
#   python3 tests/board.browser.py <boardarchive.lock.json 커밋으로 받아 둔 Boardarchive 폴더>
# 하는 일: 리본을 build.py로 만들고(ba/ 포함) Boardarchive와 각자 다른 주소로 띄운 뒤, 가짜 ntfy 중계로
#   ① 리본이 ba/ 코드를 불러오고 다른 탭이 멀쩡한지 ② 폭발 고양이·우노 방 번호 연결(첫 인사 포함)
#   ③ 규칙 버전이 다르면 양쪽에 이유가 뜨고 코드가 안 넘어가는지 ④ 카드 뽑기 실험실 손님이 ba/ 연결 코드로 붙었는지 를 본다.
# ⑤ 한 번 연 뒤 오프라인으로 다시 열리는지(서비스 워커).
# 실제 WebRTC 연결(주소 수집)은 이 시험 환경에서 안 되므로 폰에서 확인한다.
# 실제 게임 패키지 JSON은 비공개라 가짜 패키지를 만들고, 띄운 복사본의 고정 해시만 그 해시로 바꾼다.
import subprocess, sys, time, re, os, json, hashlib, shutil, tempfile
from playwright.sync_api import sync_playwright
RIBBON = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BA = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(RIBBON, "..", "boardarchive"))
tmp = tempfile.mkdtemp(); site = os.path.join(tmp, "rb"); ba = os.path.join(tmp, "ba")
subprocess.run([sys.executable, os.path.join(RIBBON, "build.py"), os.path.join(site, "index.html"), "--boardarchive", BA], check=True)
shutil.copytree(BA, ba, ignore=shutil.ignore_patterns(".git", "node_modules"))
lock = json.load(open(os.path.join(RIBBON, "boardarchive.lock.json")))

def fake(key):   # 게임 대신: 앱(부모)에 부탁하는 ask()만 가진 페이지
    return ('<!doctype html><html><head><title>t</title></head><body><div id="r"></div><script>let n=0;'
            'window.ask=(op,p)=>new Promise((res,rej)=>{const id="t"+(++n);setTimeout(()=>rej(Error("timeout "+op)),30000);addEventListener("message",function h(e){const d=e.data;if(!d||d.' + key + 'BridgeReply!==id)return;'
            'removeEventListener("message",h);d.error?rej(Error(d.error)):res(d.value)});parent.postMessage({' + key + 'Bridge:op,id,payload:p},"*")});'
            'document.getElementById("r").textContent="ready";</script></body></html>')
packs = {}
for key, gid, schema, ver, js in [("ek", "exploding-kittens", "boardarchive-ek-package-v1", "0.8", "src/ek-package.js"), ("uno", "uno", "boardarchive-uno-package-v1", "1.0", "src/uno-package.js")]:
    html = fake(key); digest = hashlib.sha256(html.encode()).hexdigest()
    packs[key] = os.path.join(tmp, key + ".json"); json.dump({"schema": schema, "version": ver, "gameId": gid, "html": html}, open(packs[key], "w"))
    for root in (os.path.join(site, "ba"), ba):
        f = os.path.join(root, js); s = open(f).read(); open(f, "w").write(re.sub(r'EXPECTED_HASH="[0-9a-f]{64}"', f'EXPECTED_HASH="{digest}"', s))

P_BA, P_RB, P_NTFY = 8291, 8292, 8293
procs = [subprocess.Popen([sys.executable, "-m", "http.server", str(P_BA), "--bind", "127.0.0.1"], cwd=ba, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL),
         subprocess.Popen([sys.executable, "-m", "http.server", str(P_RB), "--bind", "127.0.0.1"], cwd=site, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL),
         subprocess.Popen(["node", os.path.join(BA, "tests/fixtures/fake-ntfy.mjs")], env={**os.environ, "PORT": str(P_NTFY)}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)]
time.sleep(1.2)
res = []; errs = []
def check(name, fn):
    try: fn(); res.append(True); print("✅", name)
    except Exception as e: res.append(False); print("❌", name, "—", repr(e)[:400])
RELAY = f"window.__EK_RELAY=window.__UNO_RELAY=window.__BA_RELAY='http://127.0.0.1:{P_NTFY}';"
try:
    with sync_playwright() as pw:
        br = pw.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True, args=["--no-sandbox", "--disable-features=WebRtcHideLocalIpsWithMdns", "--allow-loopback-in-peer-connection"])
        def ctx():
            c = br.new_context(viewport={"width": 420, "height": 900}, service_workers="block"); c.add_init_script(RELAY)
            c.route(re.compile(r"https://(fonts|cdn)\..*"), lambda r: r.fulfill(status=200, body="", content_type="text/css")); return c
        host = ctx().new_page(); guest = ctx().new_page()
        for p in (host, guest):
            # service_workers="block"이 sandbox iframe 안에서 내는 Playwright 자체 오류는 빼고 센다
            p.on("pageerror", lambda e: None if "serviceWorker" in str(e) else errs.append(str(e))); p.on("dialog", lambda d: d.accept())
        guest.goto(f"http://127.0.0.1:{P_RB}/", wait_until="domcontentloaded"); host.goto(f"http://127.0.0.1:{P_BA}/?fast=1"); host.wait_for_selector("#allGrid")

        def a():
            guest.wait_for_function("window.RibbonBoardarchive", timeout=10000)
            assert guest.evaluate("RibbonBoardarchive.ok"), guest.evaluate("RibbonBoardarchive.error")
            assert f"아카이브 연결 ✓ {lock['commit'][:7]}" in guest.inner_text("#web-version"), guest.inner_text("#web-version")
            guest.click("[data-view-button=board]")
            assert guest.locator("#rb-load").count() == 0
            for sel in ("#rb-ek-package .paper", "#rb-uno-package .paper"): assert guest.locator(sel).count() == 1, sel
            assert guest.locator("#rb-ek-package button:has-text('게임 실행 · 방 참가')").count() == 1
        check("리본이 고정 커밋 ba/의 폭발 고양이·우노 실행기를 불러와 손님 패널로 띄운다", a)
        def b():
            for v in ("tasks", "english", "wardrobe"):
                guest.click(f"[data-view-button={v}]"); assert guest.locator(f"[data-pane={v}]").is_visible(), v
            guest.click("[data-view-button=board]")
        check("다른 탭(계획표·영어·옷장)은 그대로 열린다", b)

        def frame_of(p, ov):
            p.wait_for_selector(f"#{ov} iframe"); fr = [x for x in p.frames if x != p.main_frame and x.parent_frame == p.main_frame][-1]
            fr.wait_for_function("document.getElementById('r')?.textContent==='ready'"); return fr
        def install(p, scope, pack):
            p.set_input_files(f"{scope} input[type=file]", pack); p.wait_for_function(f"document.querySelector('{scope} small').textContent.includes('저장 완료')", timeout=10000)
        def open_pair(key):
            gid = "exploding-kittens-wifi" if key == "ek" else "uno-wifi"   # 아카이브 홈의 Wi-Fi 패키지 카드(정식 게임 카드와 따로)
            host.click(f"#allGrid [data-id={gid}]"); host.wait_for_selector("#setupHolder section"); install(host, "#setupHolder", packs[key])
            host.click("#setupHolder button:has-text('게임 실행 · 방 만들기')")
            install(guest, f"#rb-{key}-package", packs[key]); guest.click(f"#rb-{key}-package button:has-text('게임 실행 · 방 참가')")
            ov = "ekOverlay" if key == "ek" else "unoOverlay"
            return frame_of(host, ov), frame_of(guest, ov), ov
        def close_pair(ov):
            for p in (host, guest):
                p.click(f"#{ov} button:has-text('게임 나가기')"); p.wait_for_selector(f"#{ov}", state="detached")
            host.goto(f"http://127.0.0.1:{P_BA}/?fast=1"); host.wait_for_selector("#allGrid")
        def connect(key):
            P = "EK1:" if key == "ek" else "UNO1:"
            hf, gf, ov = open_pair(key)
            room = hf.evaluate(f"ask('relayPut','{P}offer')"); assert re.fullmatch(r"\d{6}", room), room
            hf.evaluate("window.got=null;ask('relayWait',%r).then(v=>window.got=v,e=>window.got='ERR:'+e.message);0" % room)
            assert gf.evaluate(f"ask('relayGet','{room}')") == P + "offer"
            gf.evaluate(f"ask('relayAnswer',{{room:'{room}',code:'{P}answer'}})")
            hf.wait_for_function("window.got", timeout=10000); assert hf.evaluate("window.got") == P + "answer", hf.evaluate("window.got")
            close_pair(ov)
        check("폭발 고양이: 아카이브 방장 ↔ 리본 손님 방 번호 연결(첫 인사 통과)", lambda: connect("ek"))
        check("우노: 아카이브 방장 ↔ 리본 손님 방 번호 연결(첫 인사 통과)", lambda: connect("uno"))

        def d():
            f = os.path.join(ba, "src/uno-package.js"); s = open(f).read(); open(f, "w").write(s.replace('version:"1.0",compatVersion:1,', 'version:"1.1",compatVersion:2,'))
            host.goto(f"http://127.0.0.1:{P_BA}/?fast=1&v=2"); host.wait_for_selector("#allGrid")
            hf, gf, ov = open_pair("uno")
            room = hf.evaluate("ask('relayPut','UNO1:offer')")
            hf.evaluate("window.got=null;ask('relayWait',%r).then(v=>window.got=v,e=>window.got='ERR:'+e.message);0" % room)
            err = gf.evaluate(f"ask('relayGet','{room}').then(v=>'GOT:'+v,e=>e.message)")
            assert "규칙 버전이 달라요(나 1, 상대 2)" in err and "내 앱을 업데이트" in err, err
            hf.wait_for_function("window.got", timeout=10000); got = hf.evaluate("window.got")
            assert got.startswith("ERR:") and "상대 앱을 업데이트" in got, got
            close_pair(ov); open(f, "w").write(s)
        check("우노: 아카이브만 규칙 버전이 오르면 손님은 코드를 못 받고 양쪽에 이유가 뜬다", d)

        # ---------- 정식 게임 Wi-Fi(아카이브 공통 기반): 리본이 ba/games/uno.js로 같은 화면을 띄워 손님으로 끝까지 ----------
        G = ".g-uno"
        def act(p, scope=""):
            sc = (scope + " " if scope else "") + G
            ov = p.locator(f"{sc} .un-ov:not([hidden])")
            if ov.count() and not ov.locator("[data-a=finish]").count():
                for sel in ["[data-m=accept]", "[data-color]", "[data-a=close]"]:
                    if ov.locator(sel).count(): ov.locator(sel).first.click(); return True
            if not p.locator(f"{sc} .un-handbox.on").count(): return False
            if p.locator(f"{sc} [data-a=uno]:not([disabled])").count() and "on" not in (p.get_attribute(f"{sc} [data-a=uno]", "class") or ""): p.click(f"{sc} [data-a=uno]")
            ok = p.locator(f"{sc} .un-hand button.ok")
            if ok.count(): ok.first.click(); return True
            if p.locator(f"{sc} [data-a=pass]:not([disabled])").count(): p.click(f"{sc} [data-a=pass]"); return True
            if p.locator(f"{sc} .un-deck:not([disabled])").count(): p.click(f"{sc} .un-deck"); return True
            return False
        def g():
            host.goto(f"http://127.0.0.1:{P_BA}/?fast=1&v=3"); host.wait_for_selector("#allGrid")
            guest.click("[data-view-button=board]")
            assert guest.locator("#rb-net").is_visible(), "Wi-Fi 참가 칸"
            assert "우노" in guest.inner_text("#rb-net-games")
            host.click("#allGrid [data-id=uno]"); host.wait_for_selector("#setup .seat"); host.click("button[data-n='3']"); host.click("#btnHostNet")
            host.wait_for_selector("#netRoom", timeout=20000); room = host.inner_text("#netRoom").strip()
            guest.fill("#rb-net-room", room); guest.click("#rb-net-join")
            guest.wait_for_selector(f"#rb-net-host {G} .un-hand button", timeout=30000); host.wait_for_selector(f"{G} .un-hand button", timeout=30000)
            guest.screenshot(path="/tmp/ribbon-uno-start.png")
            assert "아빠" in guest.inner_text(f"#rb-net-host {G} .un-opps")
            mv = 0
            for _ in range(4000):
                if host.locator(f"{G} [data-a=finish]").count() and guest.locator(f"#rb-net-host {G} [data-a=finish]").count(): break
                act(host); mv += 1 if act(guest, "#rb-net-host") else 0
                host.wait_for_timeout(15)
            else: raise AssertionError("끝나지 않음")
            assert mv > 0, "리본 손님이 한 번도 못 둠"
            guest.click(f"#rb-net-host {G} [data-a=finish]"); guest.wait_for_selector(".rb-net-result", timeout=5000)
            guest.screenshot(path="/tmp/ribbon-uno-end.png")
            assert "등" in guest.inner_text(".rb-net-result")
            guest.click(".rb-net-result button"); assert guest.locator("#rb-net-game").is_hidden()
            host.click(f"{G} [data-a=finish]"); host.wait_for_selector(".modal .rank-row", timeout=5000)
            assert "(Wi-Fi)" in host.inner_text(".modal")
            host.goto(f"http://127.0.0.1:{P_BA}/?fast=1"); host.wait_for_selector("#allGrid")
        check("정식 우노 Wi-Fi: 아카이브 방장 ↔ 리본 손님 방 번호 → 같은 게임 화면으로 끝까지 → 결과", g)

        def e():
            # 이 시험 환경에는 WebRTC 주소 수집이 안 돼(네트워크 장치 없음) 실제 연결은 폰에서 본다. 여기서는 손님 화면이 ba/ LanLink·호환 정보로 붙었는지만 본다.
            guest.evaluate("document.querySelector('#rb-connect').closest('details').open=true")
            guest.fill("#rb-invite", '{"v":1,"type":"offer","sdp":"x"}'); guest.click("#rb-join")
            guest.wait_for_function("document.getElementById('rb-message').textContent.includes('초대 코드를 확인')", timeout=8000)
            assert not guest.is_disabled("#rb-join")   # 실패 뒤 다시 시도할 수 있다
            guest.fill("#rb-invite", '{"v":9,"type":"offer","sdp":"v=0"}'); guest.click("#rb-join")
            guest.wait_for_function("document.getElementById('rb-message').textContent.includes('버전이 맞지')", timeout=8000)
        check("카드 뽑기 실험실 손님: ba/ 연결 코드(LanLink)로 동작하고 잘못된 코드·다른 통신 버전은 안내한다", e)
        def f():
            c = br.new_context(viewport={"width": 420, "height": 900})   # 서비스 워커 허용
            c.route(re.compile(r"https://(fonts|cdn)\..*"), lambda r: r.fulfill(status=200, body="", content_type="text/css"))
            p = c.new_page(); p.on("pageerror", lambda e: errs.append(str(e)))
            p.goto(f"http://127.0.0.1:{P_RB}/", wait_until="domcontentloaded")
            p.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller", timeout=15000)
            p.wait_for_function("window.RibbonBoardarchive && RibbonBoardarchive.ok", timeout=10000)
            c.set_offline(True)
            p.reload(wait_until="domcontentloaded")
            p.wait_for_function("window.RibbonBoardarchive", timeout=15000)
            assert p.evaluate("RibbonBoardarchive.ok"), p.evaluate("RibbonBoardarchive.error")
            p.click("[data-view-button=board]"); assert p.locator("#rb-ek-package .paper").count() == 1
            p.click("[data-view-button=wardrobe]"); assert p.locator("[data-pane=wardrobe]").is_visible()
            c.close()
        check("오프라인: 한 번 연 뒤 인터넷이 끊겨도 앱과 보드게임 패널이 열린다(서비스 워커)", f)
        check("화면 오류 없음", lambda: (_ for _ in ()).throw(AssertionError(errs[:3])) if errs else None)
        br.close()
finally:
    for p in procs: p.terminate()
    shutil.rmtree(tmp, ignore_errors=True)
print(f"리본 보드게임 연결: {sum(res)}/{len(res)}"); sys.exit(0 if all(res) else 1)
