from argparse import ArgumentParser
from base64 import b64encode
import json
import mimetypes
import os
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
FILES = {
    "/* INLINE_PHOTO */": "photo-import.js",
    "/* INLINE_STYLE */": "style.css",
    "/* INLINE_CATALOG */": "catalog.json",
    "/* INLINE_BACKUP */": "backup.js",
    "/* INLINE_ECONOMY */": "economy.js",
    "/* INLINE_AUDIO */": "audio.js",
    "/* INLINE_APP */": "app.js",
    "/* INLINE_BOARD_GUEST */": "board-guest.js",
    "/* INLINE_BOARD_LOADER */": "board-loader.js",
}


def english_template():
    source = (ROOT / "english-dictation-9.html").read_text()
    css = re.search(r"<style>(.*?)</style>", source, re.S).group(1)
    css = css.replace(":root{", ":host{", 1).replace("body{", ".english-shell{", 1)
    body = re.search(r"<main>(.*?)</main>", source, re.S).group(1)
    body = re.sub(r'<header class="masthead">.*?</header>', '', body, count=1, flags=re.S)
    body = body.replace('시험 볼 장을 하나 또는 여러 개 골라 줘. 같은 단어는 한 번만 나와.', '시험 볼 장을 골라 줘. 시험·오답 복습 보상은 하루 최대 15코인이야.')
    body = body.replace('<p id="result-note"', '<p id="coin-reward" class="coin-reward" role="status"></p>\n  <p id="result-note"', 1)
    body = body.replace('<div id="transcript" class="transcript"', '<button type="button" class="subtle" id="use-keyboard">키보드로 쓰기</button>\n    <div id="transcript" class="transcript"', 1)
    body = body.replace('기록과 단어장은 이 브라우저에 저장돼. 파일을 옮길 때는 백업을 가져가면 돼.', '기존 단어장 파일에서 만든 JSON도 가져올 수 있어. 가져온 시험 기록은 코인 보상에 포함되지 않아.')
    theme = (ROOT / "english-theme.css").read_text()
    return f"<style>{css}\n{theme}</style><div class=\"english-shell\"><main>{body}</main></div>"


def english_script():
    source = (ROOT / "english-dictation-9.html").read_text()
    script = re.search(r"<script>(.*?)</script>", source, re.S).group(1)
    script = script.replace("document.getElementById(id)", "root.getElementById(id)", 1)
    pointer_handler = "ink.addEventListener('pointerdown', event => {"
    if script.count(pointer_handler) != 1:
        raise ValueError("Unable to find the English pen input handler.")
    script = script.replace(pointer_handler, pointer_handler + "\n  if (event.pointerType !== 'pen') return;")
    script = re.sub(r"(\w+)\.replaceChildren\(\);", r"\1.textContent = '';", script)
    save_body = "  persistBook({...book, history: [record, ...book.history]});"
    if script.count(save_body) != 1:
        raise ValueError("Unable to attach the English result hook.")
    script = script.replace(save_body, save_body + "\n  settleReward(record);")
    script = script.replace("  resultSaved = false;\n", "  resultSaved = false;\n  byId('coin-reward').textContent = '';\n")
    script = re.sub(r"readBook\(\);\s*loadEditor\(\);\s*openHome\(false\);", (ROOT / "english-bridge.js").read_text().strip(), script)
    return "function mountRibbonEnglish(root, reward) {\n" + script + "\n}\n"


def compile_wardrobe(catalog, root=ROOT):
    """Resolve fitted masters into items; reject geometry-changing variants."""
    canvas = tuple(catalog["canvas"])
    if canvas != (1024, 1536):
        raise ValueError("The avatar canvas is fixed at 1024 x 1536")
    clothes = {"top", "bottom", "outfit"}
    masters = catalog["silhouettes"]
    cache = {}

    def alpha(path):
        if path not in cache:
            from PIL import Image
            if not path.startswith("assets/") or not path.lower().endswith(".png"):
                raise ValueError(f"Garment and mask must be PNG: {path}")
            with Image.open(root / path) as image:
                if image.format != "PNG" or image.size != canvas or image.mode != "RGBA":
                    raise ValueError(f"Expected {canvas} RGBA PNG: {path}")
                cache[path] = image.getchannel("A").tobytes()
        return cache[path]

    for key, master in masters.items():
        slot = master["slot"]
        if slot not in clothes or set(master) - {"slot", "layers", "masks"}:
            raise ValueError(f"Invalid silhouette: {key}")
        layers = master["layers"]
        if not layers and key not in {"starter-top", "starter-bottom"}:
            raise ValueError(f"Empty garment silhouette: {key}")
        if len({layer["id"] for layer in layers}) != len(layers):
            raise ValueError(f"Duplicate layer in {key}")
        allowed_layers = {
            "top": {"top": 43, "hood-back": 15, "top-back": 15},
            "bottom": {"bottom": 40},
            "outfit": {"dress": 43, "dress-back": 15},
        }[slot]
        for layer in layers:
            if (set(layer) != {"id", "path", "z"}
                    or allowed_layers.get(layer["id"]) != layer["z"]):
                raise ValueError(f"Invalid layer in {key}: {layer}")
            if not any(alpha(layer["path"])):
                raise ValueError(f"Empty garment image: {layer['path']}")
        if layers and not any(layer["id"] in {"top", "bottom", "dress"} for layer in layers):
            raise ValueError(f"Missing front layer: {key}")
        for target, path in master.get("masks", {}).items():
            if target != "body" or not any(alpha(path)):
                raise ValueError(f"Invalid body coverage mask: {key}")

    items = catalog["items"]
    if len({item["id"] for item in items}) != len(items):
        raise ValueError("Duplicate item ID")
    for item in items:
        if item["slot"] not in clothes:
            continue
        if item["id"] == catalog["separateOutfit"]:
            if item["slot"] != "outfit" or item.get("layers") != [] or item.get("hidesSlots"):
                raise ValueError("Invalid separates selector")
            continue
        forbidden = {"includesBody", "layers", "masks", "hidesLayers", "hidesSlots", "clip"}
        if forbidden.intersection(item):
            raise ValueError(f"Clothing geometry belongs to its master: {item['id']}")
        master = masters[item["silhouette"]]
        if master["slot"] != item["slot"]:
            raise ValueError(f"Wrong silhouette slot: {item['id']}")
        variants = item.get("variantLayers", {})
        if set(variants) - {layer["id"] for layer in master["layers"]}:
            raise ValueError(f"Unknown variant layer: {item['id']}")
        item["layers"] = []
        for layer in master["layers"]:
            path = variants.get(layer["id"], layer["path"])
            if alpha(path) != alpha(layer["path"]):
                raise ValueError(f"Variant changed the silhouette alpha: {path}")
            item["layers"].append({**layer, "path": path})
        item["masks"] = master.get("masks", {})
        if item["slot"] == "outfit":
            item["hidesSlots"] = ["top", "bottom"]
    by_id = {item["id"]: item for item in items}
    for slot, id in catalog["defaults"].items():
        item = by_id[id]
        if item["slot"] != slot or item["price"] != 0:
            raise ValueError(f"Default must be a free item in its slot: {id}")
    return catalog


IMPORT_RE = re.compile(r"""(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|new\s+URL\(\s*)["'](\.{1,2}/[^"']+)["']""")


def missing_imports(source, files):
    """받은 모듈이 상대 경로로 부르는 파일이 모두 lock 목록에 있는지(빠지면 폰에서 그 게임만 조용히 깨진다)."""
    out = set()
    for name in files:
        if not name.endswith(".js"):
            continue
        for ref in IMPORT_RE.findall((Path(source) / name).read_text()):
            target = os.path.normpath(os.path.join(os.path.dirname(name), ref)).replace(os.sep, "/")
            if target not in files:
                out.add(f"{target} ({name})")
    return out


def vendor_boardarchive(output, source):
    """고정 커밋의 Boardarchive 파일을 배포 폴더 ba/ 아래로 복사한다(보드게임 손님 탭이 이 코드를 그대로 쓴다).

    source: 그 커밋으로 받아 둔 Boardarchive 폴더(없으면 건너뜀 → 화면에 '아카이브 코드 없음').
    """
    lock = json.loads((ROOT / "boardarchive.lock.json").read_text())
    if not source:
        return None
    source = Path(source)
    head = (source / ".git" / "HEAD").read_text().strip() if (source / ".git" / "HEAD").is_file() else ""
    if head.startswith("ref:"):
        head = (source / ".git" / head[5:]).read_text().strip()
    if not head:   # git worktree 등 .git이 파일인 경우
        import subprocess
        head = subprocess.run(["git", "-C", str(source), "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    if head != lock["commit"]:
        raise ValueError(f"Boardarchive commit {head[:7] or '?'} != lock {lock['commit'][:7]}")
    dest = output.parent / "ba"
    files = set(lock["files"])
    for name in lock["files"]:
        if name.startswith("/") or ".." in Path(name).parts:
            raise ValueError(f"Bad Boardarchive path: {name}")
        target = dest / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes((source / name).read_bytes())
    missing = sorted(missing_imports(source, files))
    if missing:
        raise ValueError("boardarchive.lock.json files에 빠진 파일: " + ", ".join(missing))
    (dest / "lock.json").write_text(json.dumps({"commit": lock["commit"], "files": lock["files"]}))
    return lock["commit"]


def build(output, external=False, boardarchive=None):
    catalog = compile_wardrobe(json.loads((ROOT / "catalog.json").read_text()))
    paths = set()

    def collect(value):
        if isinstance(value, str) and value.startswith("assets/"):
            paths.add(value)
        elif isinstance(value, dict):
            for part in value.values():
                collect(part)
        elif isinstance(value, list):
            for part in value:
                collect(part)

    collect(catalog)
    assets = {}
    for path in sorted(paths):
        file = ROOT / path
        if not file.is_file():
            raise FileNotFoundError(file)
        if not external:
            mime, _ = mimetypes.guess_type(file.name)
            if file.suffix == ".ogg":
                mime = "audio/ogg"
            assets[path] = f"data:{mime};base64,{b64encode(file.read_bytes()).decode('ascii')}"
    html = (ROOT / "index.template.html").read_text()
    commit = os.environ.get("GITHUB_SHA", "")
    build_id = commit[:7] if re.fullmatch(r"[0-9a-f]{40}", commit) else "로컬 빌드"
    html = html.replace("/* WEB_VERSION */", f"웹 v1.7 · {build_id}")
    for marker, filename in FILES.items():
        content = (ROOT / filename).read_text()
        if filename == "catalog.json":
            content = json.dumps(catalog, ensure_ascii=False).replace("<", "\\u003c")
        html = html.replace(marker, content)
    html = html.replace("/* INLINE_ENGLISH_TEMPLATE */", english_template())
    html = html.replace("/* INLINE_ENGLISH_APP */", english_script())
    html = html.replace("/* INLINE_ART */", json.dumps(assets, separators=(",", ":")))
    output.parent.mkdir(parents=True, exist_ok=True)
    vendor_boardarchive(output, boardarchive)
    output.write_text(html)
    write_service_worker(output, build_id)


def write_service_worker(output, build_id):
    """오프라인 실행용 sw.js: 배포 번호와 미리 저장할 파일(index.html + ba/ 전부)을 채워 넣는다."""
    files = ["./", "./" + output.name]
    ba = output.parent / "ba"
    if ba.is_dir():
        files += sorted("./" + p.relative_to(output.parent).as_posix() for p in ba.rglob("*") if p.is_file())
    stamp = build_id if build_id != "로컬 빌드" else "local-" + str(len(output.read_bytes()))
    sw = (ROOT / "sw.js").read_text()
    sw = sw.replace("/* BUILD */'dev'", json.dumps(stamp)).replace("/* PRECACHE */['./', './index.html']", json.dumps(files))
    (output.parent / "sw.js").write_text(sw)


if __name__ == "__main__":
    parser = ArgumentParser(description="Build the offline Ribbon Atelier dressing room.")
    parser.add_argument("output", nargs="?", type=Path, default=ROOT / "Ribbon-Atelier.html")
    parser.add_argument("--external", action="store_true", help="Keep PNG and WebP files beside the HTML.")
    parser.add_argument("--boardarchive", type=Path, help="Pinned Boardarchive checkout (see boardarchive.lock.json).")
    args = parser.parse_args()
    build(args.output, args.external, args.boardarchive)
