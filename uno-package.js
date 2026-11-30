(function(){
// 우노 v1.0 개인용 패키지: 고양이 방번호 연결 방식 이식, 별도 UNO 네임스페이스.
// 방 번호(6자리)로 연결: 연결 정보(수백 자)를 무료 공개 중계(ntfy)에 잠깐 맡기고 상대가 번호로 꺼내 간다.
// 게임 내용은 폰끼리 직접 오가고, 중계에는 연결 정보만 지나간다. 내용은 방 번호로 만든 열쇠로 암호화해서 올린다.
// 중계가 멈추거나 인터넷이 없으면 이 기능만 안 되고, QR·코드 붙여넣기 방식은 그대로 쓸 수 있다.
const DEFAULT_BASE = 'https://ntfy.sh';
const enc = new TextEncoder(), dec = new TextDecoder();
const hex = u => Array.from(u, b => b.toString(16).padStart(2, '0')).join('');
const b64 = u => { let s = ''; for (const b of u) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64 = t => { const s = atob(t.replace(/-/g, '+').replace(/_/g, '/')); const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; };

function createRelay(win) {
  const subtle = win.crypto && win.crypto.subtle;
  const keys = new Map(), roomSince = new Map();
  const base = () => String(win.__UNO_RELAY || DEFAULT_BASE).replace(/\/+$/, '');
  const need = () => { if (!subtle) throw Error('보안 연결(HTTPS)에서만 방 번호를 쓸 수 있어요.'); };
  const okRoom = r => typeof r === 'string' && /^\d{6}$/.test(r);
  async function topic(room) { need(); return 'ba-uno1-' + hex(new Uint8Array(await subtle.digest('SHA-256', enc.encode('topic:' + room)))).slice(0, 32); }
  async function key(room) {
    need(); if (keys.has(room)) return keys.get(room);
    const raw = await subtle.importKey('raw', enc.encode('uno:' + room), 'PBKDF2', false, ['deriveKey']);
    const k = await subtle.deriveKey({ name: 'PBKDF2', salt: enc.encode('boardarchive-uno-relay-v1'), iterations: 100000, hash: 'SHA-256' }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    keys.set(room, k); return k;
  }
  async function seal(room, type, text) {
    const iv = win.crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(type) }, await key(room), enc.encode(text)));
    const all = new Uint8Array(12 + ct.length); all.set(iv); all.set(ct, 12);
    return type + '.' + b64(all);
  }
  async function open(room, msg) {
    try {
      const m = /^([oa])\.([A-Za-z0-9_-]+)$/.exec(String(msg).trim()); if (!m || m[2].length > 8000) return null;
      const all = unb64(m[2]); if (all.length < 29) return null;
      const pt = await subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12), additionalData: enc.encode(m[1]) }, await key(room), all.slice(12));
      return { type: m[1], text: dec.decode(pt) };
    } catch { return null; }
  }
  const newRoom = () => { const a = win.crypto.getRandomValues(new Uint32Array(1))[0]; return String(100000 + (a % 900000)); };
  async function post(room, type, text) {
    if (!okRoom(room)) throw Error('방 번호 오류');
    if (type === 'o') roomSince.set(room, Math.floor(Date.now()/1000)-1);
    const r = await win.fetch(base() + '/' + await topic(room), { method: 'POST', body: await seal(room, type, text) });
    if (!r.ok) throw Error('중계 서버에 올리지 못했어요. 인터넷 연결을 확인하세요.');
  }
  // 해당 방에서 type 메시지가 올 때까지 기다린다(이미 올라와 있으면 바로).
  function wait(room, type, ms, signal) {
    return new Promise((resolve, reject) => {
      const ctl = new win.AbortController(); let done = false;
      const end = (fn, v) => { if (done) return; done = true; clearTimeout(to); ctl.abort(); signal && signal.removeEventListener('abort', onAbort); fn(v); };
      const onAbort = () => end(reject, Error('취소했어요.'));
      const to = setTimeout(() => end(reject, Error(type === 'o' ? '그 번호의 방을 찾지 못했어요. 번호와 인터넷 연결을 확인하세요.' : '시간이 지나서 방이 닫혔어요. 다시 만들어 주세요.')), ms);
      if (signal) { if (signal.aborted) return onAbort(); signal.addEventListener('abort', onAbort); }
      (async () => {
        const t = await topic(room);
        while (!done) {
          try {
            const res = await win.fetch(base() + '/' + t + '/json?since=all', { signal: ctl.signal });
            if (!res.ok || !res.body) throw 0;
            const rd = res.body.getReader(), td = new TextDecoder(); let buf = '';
            for (;;) {
              const { value, done: eof } = await rd.read(); if (eof) break;
              buf += td.decode(value, { stream: true });
              let i; while ((i = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, i); buf = buf.slice(i + 1);
                let ev; try { ev = JSON.parse(line); } catch { continue; }
                if (ev.event !== 'message' || typeof ev.message !== 'string') continue;
                const now=Math.floor(Date.now()/1000), since=type==='a'?(roomSince.get(room)||now-600):now-600;
                if (!Number.isFinite(ev.time)||ev.time<since||ev.time>now+60) continue;
                const o = await open(room, ev.message);
                if (o && o.type === type) return end(resolve, o.text);
              }
            }
          } catch { if (done) return; }
          await new Promise(r => setTimeout(r, 2000));
        }
      })().catch(e => end(reject, e));
    });
  }
  return { newRoom, okRoom, post, wait };
}

// 우노 iframe(격리된 sandbox, 출처 없음)은 카메라·클립보드·공유 권한을 직접 받을 수 없다("Invalid security origin").
// 그래서 이런 기능은 앱(부모) 쪽에서 대신 처리하고 결과만 iframe에 돌려준다. 게임이 부탁할 수 있는 것은 아래 세 가지뿐이다.
//   scan  → 카메라로 QR을 읽어 'UNO1:' 연결 코드 한 줄만 돌려준다(다른 내용은 돌려주지 않음)
//   share → 보낼 연결 코드를 공유창(없으면 복사)으로 내보낸다
//   paste → 클립보드의 글자를 돌려준다
const PREFIX = 'UNO1:';

async function scanQr(doc) {
  const win = doc.defaultView, BD = win.BarcodeDetector;
  const fmts = BD && BD.getSupportedFormats ? await BD.getSupportedFormats().catch(() => []) : [];
  if (!BD || !fmts.includes('qr_code')) throw Error('이 기기는 QR 읽기를 지원하지 않아요. 코드를 복사해서 붙여넣어 주세요.');
  let stream;
  try { stream = await win.navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }); }
  catch (e) { throw Error(e && e.name === 'NotAllowedError' ? '카메라 권한이 필요해요. 허용한 뒤 다시 눌러 주세요.' : '카메라를 열지 못했어요.'); }
  return new Promise((resolve, reject) => {
    const mk = (tag, css, text) => { const e = doc.createElement(tag); if (css) e.style.cssText = css; if (text != null) e.textContent = text; return e; };
    const ov = mk('div', 'position:fixed;inset:0;z-index:2147483600;background:#000d;display:grid;grid-template-rows:minmax(0,1fr) auto;gap:8px;padding:12px;box-sizing:border-box');
    ov.id = 'unoScan';
    const v = mk('video', 'width:100%;height:100%;object-fit:cover;border-radius:14px;background:#000;min-height:0'); v.muted = true; v.playsInline = true; v.srcObject = stream;
    const bar = mk('div', 'display:flex;gap:10px;align-items:center;justify-content:space-between;color:#fff');
    const msg = mk('span', 'font:600 14px system-ui', '상대 폰의 QR을 화면 안에 맞춰 주세요');
    const close = mk('button', 'min-height:44px;padding:0 16px;border-radius:10px;border:1px solid #fff8;background:#222;color:#fff;font:700 14px system-ui', '닫기'); close.type = 'button';
    bar.append(msg, close); ov.append(v, bar); doc.body.append(ov); v.play().catch(() => {});
    const det = new BD({ formats: ['qr_code'] }); let busy = false, done = false, t = 0;
    const end = val => { if (done) return; done = true; clearInterval(t); stream.getTracks().forEach(x => x.stop()); ov.remove(); val ? resolve(val) : reject(Error('스캔을 닫았어요.')); };
    close.onclick = () => end(null);
    t = setInterval(async () => {
      if (busy || done || v.readyState < 2) return; busy = true;
      try { const r = await det.detect(v); const hit = r.find(x => x.rawValue && x.rawValue.trim().startsWith(PREFIX)); if (hit) end(hit.rawValue.trim()); else if (r.length) msg.textContent = '이 QR은 연결 코드가 아니에요'; } catch {}
      busy = false;
    }, 160);
  });
}

// frame: 게임 iframe 요소. 돌려주는 함수를 부르면 연결을 끊는다.
function attachBridge(frame, doc) {
  const win = doc.defaultView, relay = createRelay(win); let disposed = false;
  let ctl = null;
  const stopWait = () => { if (ctl) { ctl.abort(); ctl = null; } };
  const okCode = c => typeof c === 'string' && c.startsWith(PREFIX) && c.length <= 4000;
  const reply = (id, o) => { if(disposed)return; try { frame.contentWindow && frame.contentWindow.postMessage({ unoBridgeReply: id, ...o }, '*'); } catch {} };
  const on = async e => {
    if (!frame.contentWindow || e.source !== frame.contentWindow) return;      // 이 게임 iframe이 보낸 것만
    const d = e.data; if (!d || typeof d.unoBridge !== 'string' || typeof d.id !== 'string' || d.id.length > 40) return;
    try {
      if (d.unoBridge === 'scan') reply(d.id, { value: await scanQr(doc) });
      else if (d.unoBridge === 'paste') { const t = String(await win.navigator.clipboard.readText() || '').trim(); if (!okCode(t)) throw Error('클립보드에 우노 연결 코드가 없어요.'); reply(d.id, { value: t }); }
      else if (d.unoBridge === 'share') {
        const text = String(d.payload || ''); if (!text.startsWith(PREFIX) || text.length > 20000) throw Error('보낼 수 없는 내용이에요.');
        if (win.navigator.share) { try { await win.navigator.share({ title: '우노 연결 코드', text }); reply(d.id, { value: 'shared' }); } catch (err) { if (err && err.name === 'AbortError') reply(d.id, { value: 'cancel' }); else throw err; } }
        else { await win.navigator.clipboard.writeText(text); reply(d.id, { value: 'copied' }); }
      } else if (d.unoBridge === 'relayPut') {
        if (!okCode(d.payload)) throw Error('보낼 수 없는 내용이에요.');
        const room = relay.newRoom(); await relay.post(room, 'o', d.payload); reply(d.id, { value: room });
      } else if (d.unoBridge === 'relayWait') {
        if (!relay.okRoom(d.payload)) throw Error('방 번호가 올바르지 않아요.');
        stopWait(); ctl = new win.AbortController(); const mine = ctl;
        try { reply(d.id, { value: await relay.wait(d.payload, 'a', 600000, mine.signal) }); } finally { if (ctl === mine) ctl = null; }
      } else if (d.unoBridge === 'relayGet') {
        if (!relay.okRoom(d.payload)) throw Error('방 번호는 숫자 6자리예요.');
        stopWait(); ctl = new win.AbortController(); const mine = ctl;
        try { reply(d.id, { value: await relay.wait(d.payload, 'o', 25000, mine.signal) }); } finally { if (ctl === mine) ctl = null; }
      } else if (d.unoBridge === 'relayAnswer') {
        const p = d.payload || {}; if (!relay.okRoom(p.room) || !okCode(p.code)) throw Error('보낼 수 없는 내용이에요.');
        await relay.post(p.room, 'a', p.code); reply(d.id, { value: 'ok' });
      } else if (d.unoBridge === 'relayStop') { stopWait(); reply(d.id, { value: 'ok' });
      } else return;
    } catch (err) { reply(d.id, { error: String((err && err.message) || err) }); }
  };
  win.addEventListener('message', on);
  return () => { disposed=true; stopWait(); win.removeEventListener('message', on); doc.getElementById('unoScan')?.querySelector('button')?.click(); };
}

const EXPECTED_HASH="fe9cc99cbdfb77b8481a19bde89ecd344a48e6437e02b4a9befc8d321fdc1153";
// <head> 뒤에 보안 정책·역할을 끼워 넣는다. <head lang="ko"> 처럼 속성이 있어도, <head>가 아예 없어도 동작해야 한다.
function injectHead(html,extra){
 const m=/<head(\s[^>]*)?>/i.exec(html);
 if(m)return html.slice(0,m.index+m[0].length)+extra+html.slice(m.index+m[0].length);
 const h=/<html(\s[^>]*)?>/i.exec(html);
 if(h)return html.slice(0,h.index+h[0].length)+"<head>"+extra+"</head>"+html.slice(h.index+h[0].length);
 return "<!doctype html><head>"+extra+"</head>"+html;
}
// 독립 우노 패키지: 부모 앱만 중계 서버에 접근.
const DBS=new Map();   // 홈을 다시 그릴 때마다 DB 연결이 새로 열리지 않게 역할별로 하나만 쓴다
const META={id:"uno",name:"우노",version:"1.0",players:{min:2,max:4},mode:"wifi",theme:{accent:"#f0b36a",table:"#245840",table2:"#112b20",glyph:"🃏"}};
let current=null;   // 지금 떠 있는 설치 패널(하나만)
// 게임 목록에 들어가는 정식 카드. 누르면 패널(가져오기·실행)이 holder에 열린다.
function unoCard(h,no,onOpen){
 return h("button",{class:"pol gcard","data-id":META.id,"aria-label":"우노 플레이",onclick:onOpen},
  h("div",{class:"no"},String(no).padStart(2,"0")),
  h("div",{class:"st"},"PACKAGE",h("span",{class:"tag test"},"Wi-Fi")),
  h("div",{class:"pic",style:`background:radial-gradient(80% 70% at 40% 35%,${META.theme.table},${META.theme.table2})`},h("span",{class:"big cover",style:`color:${META.theme.accent}`},META.theme.glyph)),
  h("div",{class:"ttl"},META.name),
  h("div",{class:"meta"},"2~4인 · Wi-Fi 대전"));
}
function openUnoPanel(holder,role="host"){
 if(current){current.destroy();current=null;}
 holder.replaceChildren();
 current=mountUnoPackage(holder,role);
 holder.scrollIntoView?.({behavior:"smooth",block:"center"});
 return current;
}
function mountUnoPackage(root,role){
 if(!root)return;
 const doc=root.ownerDocument,$=(tag,text)=>{const e=doc.createElement(tag);if(text!=null)e.textContent=text;return e;};
 const box=$("section");box.style.cssText="border:1px solid #b4a29380;border-radius:16px;padding:14px;margin:10px 0;background:#f5e9db;color:#392b28;display:grid;gap:10px;box-sizing:border-box";
 const title=$("strong","🃏 우노 · v1.0");title.style.fontSize="18px";
 const note=$("p",role==="host"?"혼자 또는 리본과 Wi-Fi로 함께 플레이. 처음 한 번 게임 패키지 JSON을 가져오세요.":"아빠가 만든 Wi-Fi 방에 참가하거나 혼자 연습해. 처음 한 번 게임 패키지 JSON을 가져와.");
 note.style.cssText="font-size:13px;line-height:1.5;margin:0";
 const status=$("small","게임 패키지 확인 중…");status.setAttribute("role","status");
 const input=$("input");input.type="file";input.accept="application/json,.json";input.hidden=true;
 const buttons=$("div");buttons.style.cssText="display:flex;gap:8px;flex-wrap:wrap";
 function btn(t){const b=$("button",t);b.type="button";b.style.cssText="border:1px solid #b8a293;border-radius:10px;background:#fff7eb;color:#563d32;padding:10px 14px;font-weight:bold;min-height:44px;cursor:pointer";return b;}
 const load=btn("게임 패키지 가져오기"),play=btn(role==="host"?"게임 실행 · 방 만들기":"게임 실행 · 방 참가");
 play.style.background="#e9c597";play.disabled=true;buttons.append(load,play);box.append(title,note,status,input,buttons);root.append(box);
 let pack=null,overlay=null,disposed=false;
 const DB="uno-platform-package-v1-"+role,STORE="packages",KEY="uno10";
 function db(){if(!DBS.has(DB))DBS.set(DB,new Promise((resolve,reject)=>{const req=indexedDB.open(DB,1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE)};req.onsuccess=()=>{req.result.onclose=()=>DBS.delete(DB);resolve(req.result)};req.onerror=()=>{DBS.delete(DB);reject(req.error)};}));return DBS.get(DB);}
 async function stored(){const d=await db();return new Promise((resolve,reject)=>{const q=d.transaction(STORE,"readonly").objectStore(STORE).get(KEY);q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});}
 async function save(p){const d=await db();return new Promise((resolve,reject)=>{const t=d.transaction(STORE,"readwrite");t.objectStore(STORE).put(p,KEY);t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error);});}
 async function validate(p){
  if(p?.schema!=="boardarchive-uno-package-v1"||p.version!=="1.0"||p.gameId!=="uno"||typeof p.html!=="string"||p.html.length>8000000)throw Error("우노 v1.0 패키지가 아닙니다.");
  if(!globalThis.crypto?.subtle)throw Error("보안 연결(HTTPS)에서 게임을 가져오세요.");
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(p.html));const hex=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
  if(hex!==EXPECTED_HASH)throw Error("게임 패키지 내용이 다릅니다. 제공된 원본 JSON을 가져오세요.");
  return p;
 }
 const ready=(p,persistent=true)=>{pack=p;play.disabled=false;status.textContent=persistent?"v1.0 설치됨 · 이 기기에 저장 완료":"v1.0 준비됨 · 저장 실패로 이번 실행만 사용 가능";};
 load.onclick=()=>input.click();
 input.onchange=async()=>{const f=input.files?.[0];input.value="";if(!f)return;load.disabled=true;status.textContent="파일 확인 중…";try{if(f.size>8500000)throw Error("파일이 너무 큽니다.");const p=await validate(JSON.parse(await f.text()));let persisted=true;try{await save(p);}catch{persisted=false;}ready(p,persisted);}catch(e){status.textContent=String(e?.message||e);if(!pack)play.disabled=true;}finally{load.disabled=false;}};
 let detach=null;
 function close(){if(detach){detach();detach=null;}if(overlay){overlay.remove();overlay=null;}doc.body.style.overflow=oldOverflow;}
 let oldOverflow="";
 play.onclick=()=>{if(disposed||!pack||overlay||doc.getElementById('unoOverlay')||doc.getElementById('ekOverlay'))return;oldOverflow=doc.body.style.overflow;doc.body.style.overflow="hidden";
  overlay=$("div");overlay.id="unoOverlay";overlay.style.cssText="position:fixed;inset:0;z-index:2147483000;display:grid;grid-template-rows:auto minmax(0,1fr);background:#171b26;color:#fff4df;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
  const bar=$("div");bar.style.cssText="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:5px 10px;background:#242937";const label=$("strong",role==="host"?"BOARDARCHIVE · 우노":"RIBBON ATELIER · 우노");label.style.fontSize="12px";
  const out=btn("게임 나가기");out.onclick=()=>{if(confirm("게임을 종료할까요? 연결 중인 방도 종료됩니다."))close();};bar.append(label,out);
  const frame=$("iframe");frame.title="우노";frame.setAttribute("sandbox","allow-scripts");frame.setAttribute("allow","fullscreen; clipboard-write");frame.style.cssText="border:0;width:100%;height:100%;min-height:0;background:#171b26";
  // opaque origin isolates parent storage. The fixed digest limits imports to the supplied package.
  const policy="<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; connect-src data: blob:; font-src data:; object-src 'none'; base-uri 'none'; form-action 'none'\">";
  const tag="<scr"+"ipt>window.UNO_PLATFORM_ROLE="+JSON.stringify(role)+";</scr"+"ipt>";
  frame.srcdoc=injectHead(pack.html,policy+tag);
  overlay.append(bar,frame);doc.body.append(overlay);detach=attachBridge(frame,doc);
 };
 stored().then(async p=>{if(disposed||pack)return;if(p){try{ready(await validate(p));}catch{status.textContent="저장된 패키지가 이전 버전입니다. 새 JSON을 가져오세요.";}}else status.textContent="아직 설치되지 않았습니다.";}).catch(()=>{if(!pack)status.textContent="게임 패키지를 가져오세요. 이 기기에서 저장이 제한될 수 있습니다.";});
 return {close,destroy(){disposed=true;if(overlay)close();box.remove();}};
}

mountUnoPackage(document.getElementById('rb-uno-package'),'guest');
})();
