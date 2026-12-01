// 보드게임 손님 탭 시작: 게임 코드(폭발 고양이·우노 패키지 실행기, 연결·중계, 호환 검사)는 리본에 복사해 두지 않고
// 고정 커밋의 Boardarchive 파일(배포 폴더 ba/, boardarchive.lock.json)을 그대로 불러 쓴다. 아카이브와 리본이 같은 코드 = 같은 연결 규칙.
// 이 파일은 build.py가 <script type="module"> 안에 넣는다(주소는 페이지 기준).
(async () => {
  const line = document.getElementById('web-version'), note = document.getElementById('rb-load');
  const show = text => { if (line) line.textContent = line.textContent.replace(/ · 아카이브.*$/, '') + ' · ' + text; };
  try {
    const lock = await (await fetch('./ba/lock.json', { cache: 'no-store' })).json();
    const [compat, mp, ek, uno] = await Promise.all([
      import('./ba/core/compat.js'), import('./ba/core/multiplayer.js'),
      import('./ba/src/ek-package.js'), import('./ba/src/uno-package.js')
    ]);
    ek.mountEkPackage(document.getElementById('rb-ek-package'), 'guest', { app: 'ribbon' });
    uno.mountUnoPackage(document.getElementById('rb-uno-package'), 'guest', { app: 'ribbon' });
    // 이전 연결 실험실(카드 뽑기): Boardarchive multiplayer-lab과 같은 판 정보
    window.mountRibbonBoardGuest?.(mp.LanLink, mp.makeGuestSession, compat.compatInfo({ id: 'lab-draw', version: '1.0', compatVersion: 1 }, 'ribbon'));
    await mountNetJoin(lock).catch(e => console.error('Wi-Fi 참가 준비 실패', e));
    window.RibbonBoardarchive = { ok: true, commit: lock.commit, protocolVersion: compat.PROTOCOL_VERSION };
    if (note) note.remove();
    show(`아카이브 연결 ✓ ${lock.commit.slice(0, 7)} · 통신 v${compat.PROTOCOL_VERSION}`);
  } catch (error) {
    window.RibbonBoardarchive = { ok: false, error: String(error && error.message || error) };
    if (note) note.textContent = '보드게임 코드를 불러오지 못했어. 인터넷을 확인하고 앱을 다시 열어 줘.';
    show('아카이브 코드 없음');
  }
})();

// 정식 게임 Wi-Fi 손님: 아빠 아카이브가 만든 방(6자리)에 들어가서, 아카이브와 같은 게임 파일(ba/games/…)로 같은 화면을 띄운다.
// 연결·검증은 ba/src/netroom.js, 손님 세션은 ba/core/netplay.js, 게임 실행 정보는 ba/src/netguest.js(아카이브와 같은 코드).
// 리본이 가진 게임 = lock.files에 있는 games/*.js 뿐. 없는 게임의 방이면 양쪽에 "업데이트" 안내.
async function mountNetJoin(lock) {
  const box = document.getElementById('rb-net'); if (!box) return;
  const [room, play, guest] = await Promise.all([import('./ba/src/netroom.js'), import('./ba/core/netplay.js'), import('./ba/src/netguest.js')]);
  const idx = await (await fetch('./ba/games/index.json')).json();
  const have = new Set(lock.files.filter(f => f.startsWith('games/') && f.endsWith('.js')).map(f => f.slice(6)));
  const games = (Array.isArray(idx) ? idx : idx.games).filter(g => !g.test && g.net && have.has(g.file));
  const $ = id => document.getElementById(id);
  const input = $('rb-net-room'), go = $('rb-net-join'), msg = $('rb-net-msg'), screen = $('rb-net-game'), host = $('rb-net-host'), state = $('rb-net-state');
  $('rb-net-games').textContent = games.length ? '할 수 있는 게임: ' + games.map(g => g.name).join(' · ') : '';
  box.hidden = !games.length;
  let busy = false, cur = null;
  input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, 6); });
  const leave = () => {
    if (cur) { try { cur.instance && cur.instance.destroy && cur.instance.destroy(); } catch {} try { cur.session.close(); } catch {} try { cur.link.close(); } catch {} cur = null; }
    host.replaceChildren(); screen.hidden = true; document.body.style.overflow = ''; document.querySelectorAll('.rb-net-result').forEach(e => e.remove());
  };
  let armed = false;
  $('rb-net-leave').onclick = () => {
    if (cur && !cur.ended && !armed) { armed = true; $('rb-net-leave').textContent = '정말 나갈까?'; setTimeout(() => { armed = false; $('rb-net-leave').textContent = '나가기'; }, 3000); return; }
    armed = false; $('rb-net-leave').textContent = '나가기'; leave();
  };
  function result(players, res) {
    const rows = (res && res.ranking || []).slice().sort((a, b) => a.rank - b.rank);
    const me = rows.find(r => players[r.seat] && players[r.seat].human);
    const d = document.createElement('div'); d.className = 'rb-net-result';
    const card = document.createElement('div');
    const h = document.createElement('h3'); h.textContent = me && me.rank === 1 ? '이겼다! 🎉' : me ? `${me.rank}등!` : '끝!'; card.append(h);
    for (const r of rows) { const p = document.createElement('p'), b = document.createElement('b'), n = document.createElement('span'); b.textContent = r.rank + '등'; n.textContent = players[r.seat] ? players[r.seat].name : '?'; p.append(b, n); card.append(p); }
    const btn = document.createElement('button'); btn.className = 'save'; btn.textContent = '닫기'; btn.onclick = leave; card.append(btn);
    d.append(card); document.body.append(d);
  }
  go.onclick = async () => {
    if (busy) return; busy = true; go.disabled = true; msg.textContent = '';
    try {
      const j = await room.joinRoom({ win: window, room: input.value, games, app: 'ribbon', has: g => have.has(g.file), onStatus: t => { msg.textContent = t; } });
      msg.textContent = '아빠 화면을 받는 중…';
      const session = play.makeNetGuest({ link: j.link, compat: j.compat });
      await new Promise((ok, no) => {
        const to = setTimeout(() => no(Error('아빠 화면을 받지 못했어. 다시 해 줘.')), 15000);
        const check = () => { if (session.start && session.view) { clearTimeout(to); ok(); } };
        session.on('start', check); session.on('view', check);
        session.on('compat', c => { if (!c.ok) { clearTimeout(to); no(Error(c.message)); } });
        session.on('lost', () => { clearTimeout(to); no(Error('아빠와 연결이 끊겼어.')); });
      }).catch(e => { session.close(); j.link.close(); throw e; });
      const mod = (await import('./ba/games/' + j.entry.file)).default;
      const players = guest.guestPlayers(session.start).map(p => (p.remote && p.name === '방장' ? { ...p, name: '아빠', initial: '아' } : p));   // 리본에서는 방장 = 아빠
      cur = { session, link: j.link, instance: null, ended: false };
      const ctx = guest.guestCtx({ session, entry: j.entry, players, app: 'ribbon', onFinish: r => result(players, r) });
      session.on('end', () => { if (cur) cur.ended = true; });
      session.on('lost', () => { if (cur && !cur.ended) state.textContent = '아빠와 연결이 끊겼어 · 나가기를 눌러 줘'; });
      $('rb-net-title').textContent = j.entry.name; state.textContent = `${players.length}명 · 아빠 방`;
      screen.hidden = false; document.body.style.overflow = 'hidden'; host.replaceChildren();
      cur.instance = mod.mount(host, ctx);
      msg.textContent = ''; input.value = '';
    } catch (e) { msg.textContent = e.message || String(e); }
    busy = false; go.disabled = false;
  };
}
