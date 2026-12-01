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
    window.RibbonBoardarchive = { ok: true, commit: lock.commit, protocolVersion: compat.PROTOCOL_VERSION };
    if (note) note.remove();
    show(`아카이브 연결 ✓ ${lock.commit.slice(0, 7)} · 통신 v${compat.PROTOCOL_VERSION}`);
  } catch (error) {
    window.RibbonBoardarchive = { ok: false, error: String(error && error.message || error) };
    if (note) note.textContent = '보드게임 코드를 불러오지 못했어. 인터넷을 확인하고 앱을 다시 열어 줘.';
    show('아카이브 코드 없음');
  }
})();
