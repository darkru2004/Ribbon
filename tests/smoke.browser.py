# 리본 기본 점검: 빌드 → 탭마다 열기 → 보드게임 흔적 없음 · 콘솔 오류 없음
#   python3 tests/smoke.browser.py
import os, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright
RIBBON = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
site = tempfile.mkdtemp()
subprocess.run([sys.executable, os.path.join(RIBBON, "build.py"), os.path.join(site, "index.html")], check=True)
PORT = 8261
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"], cwd=site, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
errors, results = [], []
def check(name, fn):
    try: fn(); results.append((name, True, ""))
    except Exception as e: results.append((name, False, str(e)[:300]))
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    p = br.new_page(viewport={"width": 390, "height": 844})
    p.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    p.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and "404" not in m.text else None)
    p.on("response", lambda r: errors.append("404: " + r.url) if r.status == 404 and not r.url.endswith("favicon.ico") else None)
    p.goto(f"http://127.0.0.1:{PORT}/index.html"); p.wait_for_selector("[data-view-button]")
    def tabs():
        views = p.eval_on_selector_all("[data-view-button]", "els => els.map(e => e.dataset.viewButton)")
        assert "board" not in views, views
        assert len(views) >= 3, views
        for v in [x for x in views if x != "parent"]:   # 부모 관리는 잠금(PIN) 화면이 먼저 뜸
            p.click(f"[data-view-button={v}]"); p.wait_for_timeout(150)
            assert p.locator(f"[data-pane={v}]").first.is_visible(), v
    check("탭마다 열림 · 보드게임 탭 없음", tabs)
    def no_board():
        html = p.content()
        for w in ["rb-net", "rb-ek-package", "INLINE_BOARD", "ba/core"]: assert w not in html, w
        assert not os.path.exists(os.path.join(site, "ba")), "ba/ 폴더가 배포에 남음"
        sw = open(os.path.join(site, "sw.js")).read(); assert "ba/" not in sw
    check("보드게임 코드·ba/ 파일 없음(오프라인 목록 포함)", no_board)
    br.close()
srv.terminate()
for n, ok, m in results: print(("  ✅ " if ok else "  ❌ ") + n + ("" if ok else "  → " + m))
if errors: print("\n".join(errors[:10]))
print(f"합계: {sum(r[1] for r in results)}/{len(results)} 통과" + (f" · 콘솔 오류 {len(errors)}" if errors else ""))
sys.exit(0 if all(r[1] for r in results) and not errors else 1)
