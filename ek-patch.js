// 폭발 고양이 연결 보강 패치 — 게임 파일(패키지 JSON)은 그대로 두고, 실행할 때 iframe 끝에 끼워 넣는다.
// 하는 일: ① 연결 코드를 짧게(수 KB → 약 170자) ② 코드를 QR로 보여 주고 카메라로 읽기 ③ 공유·붙여넣기 버튼 ④ 주소 수집이 느려도 모은 만큼으로 진행.
// 카메라·공유·클립보드는 격리된 iframe 안에서 못 쓰므로 앱(부모, src/ek-bridge.js)에 부탁한다.
// 게임의 LanLink 클래스와 decodeSignal 함수를 그대로 쓰고, localCode와 decodeSignal만 바꿔 끼운다(게임 코드는 건드리지 않음).
// 외부 라이브러리 없음(QR 만들기는 아래에 직접 구현). QR 읽기는 앱 쪽에서 브라우저의 BarcodeDetector를 쓴다(안드로이드 크롬 지원). 없으면 코드 붙여넣기로 대신한다.
(function(G){
'use strict';
const RS={"L":[[1,26,19],[1,44,34],[1,70,55],[1,100,80],[1,134,108],[2,86,68],[2,98,78],[2,121,97],[2,146,116],[2,86,68,2,87,69],[4,101,81],[2,116,92,2,117,93],[4,133,107],[3,145,115,1,146,116],[5,109,87,1,110,88],[5,122,98,1,123,99],[1,135,107,5,136,108],[5,150,120,1,151,121],[3,141,113,4,142,114],[3,135,107,5,136,108]],"M":[[1,26,16],[1,44,28],[1,70,44],[2,50,32],[2,67,43],[4,43,27],[4,49,31],[2,60,38,2,61,39],[3,58,36,2,59,37],[4,69,43,1,70,44],[1,80,50,4,81,51],[6,58,36,2,59,37],[8,59,37,1,60,38],[4,64,40,5,65,41],[5,65,41,5,66,42],[7,73,45,3,74,46],[10,74,46,1,75,47],[9,69,43,4,70,44],[3,70,44,11,71,45],[3,67,41,13,68,42]]};
const ALIGN=[[],[6,18],[6,22],[6,26],[6,30],[6,34],[6,22,38],[6,24,42],[6,26,46],[6,28,50],[6,30,54],[6,32,58],[6,34,62],[6,26,46,66],[6,26,48,70],[6,26,50,74],[6,30,54,78],[6,30,56,82],[6,30,58,86],[6,34,62,90]];

// ───────── 1. QR 만들기 (바이트 모드, 오류 정정 L/M, 버전 1~20) ─────────
const EXP=new Uint8Array(512),LOG=new Uint8Array(256);
{let x=1;for(let i=0;i<255;i++){EXP[i]=x;LOG[x]=i;x<<=1;if(x&256)x^=0x11d;}for(let i=255;i<512;i++)EXP[i]=EXP[i-255];}
const gmul=(a,b)=>a&&b?EXP[LOG[a]+LOG[b]]:0;
function rsEc(data,n){
  let g=[1];for(let i=0;i<n;i++){const ng=new Array(g.length+1).fill(0);for(let j=0;j<g.length;j++){ng[j]^=g[j];ng[j+1]^=gmul(g[j],EXP[i]);}g=ng;}
  const r=new Array(n).fill(0);
  for(const b of data){const f=b^r[0];r.shift();r.push(0);if(f)for(let i=0;i<n;i++)r[i]^=gmul(g[i+1],f);}
  return r;
}
const MASKS=[(i,j)=>(i+j)%2===0,(i,j)=>i%2===0,(i,j)=>j%3===0,(i,j)=>(i+j)%3===0,(i,j)=>(Math.floor(i/2)+Math.floor(j/3))%2===0,(i,j)=>(i*j)%2+(i*j)%3===0,(i,j)=>((i*j)%2+(i*j)%3)%2===0,(i,j)=>((i+j)%2+(i*j)%3)%2===0];
const bchLen=n=>{let l=0;while(n){l++;n>>=1;}return l;};
function bchFormat(data){let d=data<<10;while(bchLen(d)-bchLen(0x537)>=0)d^=0x537<<(bchLen(d)-bchLen(0x537));return((data<<10)|d)^0x5412;}
function bchVersion(v){let d=v<<12;while(bchLen(d)-bchLen(0x1f25)>=0)d^=0x1f25<<(bchLen(d)-bchLen(0x1f25));return(v<<12)|d;}
function blocksOf(ver,ec){const t=RS[ec][ver-1],out=[];for(let i=0;i<t.length;i+=3)for(let k=0;k<t[i];k++)out.push({total:t[i+1],data:t[i+2]});return out;}
function pickVersion(len,ec){
  for(let v=1;v<=20;v++){const cap=blocksOf(v,ec).reduce((s,b)=>s+b.data,0),bits=4+(v<10?8:16)+8*len;if(bits<=cap*8)return v;}
  throw Error('연결 정보가 QR에 담기에는 너무 커요.');
}
function dataCodewords(bytes,ver,ec){
  const cap=blocksOf(ver,ec).reduce((s,b)=>s+b.data,0),bits=[];
  const put=(v,n)=>{for(let i=n-1;i>=0;i--)bits.push((v>>i)&1);};
  put(4,4);put(bytes.length,ver<10?8:16);for(const b of bytes)put(b,8);
  const max=cap*8;for(let i=0;i<4&&bits.length<max;i++)bits.push(0);
  while(bits.length%8)bits.push(0);
  const out=[];for(let i=0;i<bits.length;i+=8){let b=0;for(let k=0;k<8;k++)b=(b<<1)|bits[i+k];out.push(b);}
  for(let p=0;out.length<cap;p++)out.push(p%2?0x11:0xec);
  return out;
}
function interleave(data,ver,ec){
  const bl=blocksOf(ver,ec),ds=[],es=[];let pos=0;
  for(const b of bl){const d=data.slice(pos,pos+b.data);pos+=b.data;ds.push(d);es.push(rsEc(d,b.total-b.data));}
  const out=[],md=Math.max(...ds.map(d=>d.length)),me=Math.max(...es.map(e=>e.length));
  for(let i=0;i<md;i++)for(const d of ds)if(i<d.length)out.push(d[i]);
  for(let i=0;i<me;i++)for(const e of es)if(i<e.length)out.push(e[i]);
  return out;
}
function buildMatrix(cw,ver,ec,mask){
  const n=17+4*ver,m=Array.from({length:n},()=>new Array(n).fill(null));
  const finder=(r,c)=>{for(let i=-1;i<=7;i++)for(let j=-1;j<=7;j++){const y=r+i,x=c+j;if(y<0||x<0||y>=n||x>=n)continue;m[y][x]=(i>=0&&i<=6&&(j===0||j===6)||j>=0&&j<=6&&(i===0||i===6)||i>=2&&i<=4&&j>=2&&j<=4);}};
  finder(0,0);finder(0,n-7);finder(n-7,0);
  const pos=ALIGN[ver-1];
  for(const r of pos)for(const c of pos){if(m[r][c]!==null)continue;for(let i=-2;i<=2;i++)for(let j=-2;j<=2;j++)m[r+i][c+j]=Math.max(Math.abs(i),Math.abs(j))!==1;}
  for(let i=8;i<n-8;i++){if(m[6][i]===null)m[6][i]=i%2===0;if(m[i][6]===null)m[i][6]=i%2===0;}
  // 형식·버전 정보 자리(0으로 두었다가 아래에서 채움)
  const fmt=bchFormat(((ec==='L'?1:0)<<3)|mask);
  for(let i=0;i<15;i++){
    const d=((fmt>>i)&1)===1;
    if(i<6)m[i][8]=d;else if(i<8)m[i+1][8]=d;else m[n-15+i][8]=d;
    if(i<8)m[8][n-i-1]=d;else if(i<9)m[8][15-i]=d;else m[8][15-i-1]=d;
  }
  m[n-8][8]=true;
  if(ver>=7){const vi=bchVersion(ver);for(let i=0;i<18;i++){const d=((vi>>i)&1)===1;m[Math.floor(i/3)][i%3+n-11]=d;m[i%3+n-11][Math.floor(i/3)]=d;}}
  // 데이터 배치(아래→위 지그재그), 마스크 적용
  let inc=-1,row=n-1,bit=7,byte=0;
  for(let col=n-1;col>0;col-=2){
    if(col<=6)col--;
    for(;;){
      for(let k=0;k<2;k++){const c=col-k;if(m[row][c]===null){let dark=false;if(byte<cw.length)dark=((cw[byte]>>bit)&1)===1;if(MASKS[mask](row,c))dark=!dark;m[row][c]=dark;if(--bit<0){byte++;bit=7;}}}
      row+=inc;if(row<0||row>=n){row-=inc;inc=-inc;break;}
    }
  }
  return m;
}
function penalty(m){
  const n=m.length;let p=0;
  for(let a=0;a<2;a++){
    for(let i=0;i<n;i++){let run=1;for(let j=1;j<n;j++){const x=a?m[j][i]:m[i][j],y=a?m[j-1][i]:m[i][j-1];if(x===y){run++;}else{if(run>=5)p+=run-2;run=1;}}if(run>=5)p+=run-2;}
  }
  for(let i=0;i<n-1;i++)for(let j=0;j<n-1;j++){const c=m[i][j];if(c===m[i+1][j]&&c===m[i][j+1]&&c===m[i+1][j+1])p+=3;}
  const A=[1,0,1,1,1,0,1,0,0,0,0],B=[0,0,0,0,1,0,1,1,1,0,1];
  for(let a=0;a<2;a++)for(let i=0;i<n;i++)for(let j=0;j<=n-11;j++){let x=true,y=true;for(let k=0;k<11;k++){const v=(a?m[j+k][i]:m[i][j+k])?1:0;if(v!==A[k])x=false;if(v!==B[k])y=false;if(!x&&!y)break;}if(x)p+=40;if(y)p+=40;}
  let dark=0;for(const r of m)for(const v of r)if(v)dark++;
  p+=Math.floor(Math.abs(dark*100/(n*n)-50)/5)*10;
  return p;
}
function qr(text,opts){
  opts=opts||{};const ec=opts.ec||'L';
  const bytes=Array.from(new TextEncoder().encode(text));
  const ver=opts.version||pickVersion(bytes.length,ec),cw=interleave(dataCodewords(bytes,ver,ec),ver,ec);
  let best=null,bm=-1,bp=Infinity;
  for(let k=0;k<8;k++){if(opts.mask!=null&&opts.mask!==k)continue;const m=buildMatrix(cw,ver,ec,k),p=penalty(m);if(p<bp){bp=p;best=m;bm=k;}}
  return{matrix:best,version:ver,mask:bm,ec};
}
function drawQr(canvas,text,px){
  const q=qr(text),n=q.matrix.length,quiet=4,s=Math.max(2,Math.floor(px/(n+quiet*2))),w=(n+quiet*2)*s;
  canvas.width=canvas.height=w;const c=canvas.getContext('2d');c.fillStyle='#fff';c.fillRect(0,0,w,w);c.fillStyle='#000';
  for(let i=0;i<n;i++)for(let j=0;j<n;j++)if(q.matrix[i][j])c.fillRect((j+quiet)*s,(i+quiet)*s,s,s);
  canvas.style.width=canvas.style.height=Math.round(w/(G.devicePixelRatio||1))+'px';
  return q;
}

// ───────── 2. 연결 코드 줄이기 ─────────
// 데이터 채널 전용 SDP에서 꼭 필요한 것(비밀번호·지문·주소)만 뽑아 짧게 만들고, 받는 쪽에서 같은 모양의 SDP로 복원한다.
const PREFIX='EK1:';
const b64u=a=>{let s='';for(const b of a)s+=String.fromCharCode(b);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');};
const unb64u=t=>{const s=atob(t.replace(/-/g,'+').replace(/_/g,'/'));const a=new Uint8Array(s.length);for(let i=0;i<s.length;i++)a[i]=s.charCodeAt(i);return a;};
function compact(type,sdp){
  const line=k=>{const m=new RegExp('^a='+k+':(.+)$','m').exec(sdp);return m&&m[1].trim();};
  const ufrag=line('ice-ufrag'),pwd=line('ice-pwd'),fp=(line('fingerprint')||'').split(' ');
  if(!ufrag||!pwd||fp[0]!=='sha-256'||!fp[1])throw Error('연결 정보를 만들지 못했어요.');
  const cands=[],seen=new Set();
  for(const l of sdp.split(/\r?\n/)){
    const m=/^a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ host/.exec(l);if(!m)continue;
    const ip=m[1];if(/^fe80:/i.test(ip)||seen.has(ip+m[2]))continue;seen.add(ip+m[2]);cands.push([ip,+m[2]]);
  }
  if(!cands.length)throw Error('Wi-Fi 연결 주소를 찾지 못했어요. Wi-Fi에 연결돼 있는지 확인하세요.');
  cands.sort((a,b)=>(/^\d+\.\d+\.\d+\.\d+$/.test(b[0])?1:0)-(/^\d+\.\d+\.\d+\.\d+$/.test(a[0])?1:0));   // IPv4 먼저
  const fpBytes=fp[1].split(':').map(h=>parseInt(h,16));
  const flat=[];for(const c of cands.slice(0,3))flat.push(c[0],c[1]);
  const body=JSON.stringify([type==='offer'?0:1,ufrag,pwd,b64u(fpBytes),flat]);
  return PREFIX+b64u(new TextEncoder().encode(body));
}
const RE_UF=/^[A-Za-z0-9+\/]{4,64}$/,RE_PW=/^[A-Za-z0-9+\/]{22,128}$/,RE_HOST=/^[A-Za-z0-9:.\-]{2,80}$/;
function expand(raw,wantType){
  if(typeof raw!=='string'||raw.length>20000)throw Error('연결 코드 길이가 올바르지 않습니다.');
  const t=raw.trim().replace(/\s+/g,'');
  if(t[0]==='{'){   // 예전 긴 코드(JSON)도 그대로 받는다
    let s;try{s=JSON.parse(raw.trim());}catch{throw Error('연결 코드를 다시 복사하세요.');}
    if(s?.v!==1||s.type!==wantType||typeof s.sdp!=='string'||!s.sdp.startsWith('v=0'))throw Error('연결 코드 종류가 맞지 않습니다.');
    return{type:s.type,sdp:s.sdp};
  }
  if(!t.startsWith(PREFIX))throw Error('연결 코드를 다시 복사하세요. (EK1: 로 시작해야 해요)');
  let a;try{a=JSON.parse(new TextDecoder().decode(unb64u(t.slice(PREFIX.length))));}catch{throw Error('연결 코드가 깨졌어요. 다시 복사하세요.');}
  if(!Array.isArray(a)||a.length!==5)throw Error('연결 코드 형식이 맞지 않습니다.');
  const[kind,ufrag,pwd,fpB,flat]=a;
  if((wantType==='offer'?0:1)!==kind)throw Error(wantType==='offer'?'이건 초대 코드가 아니라 응답 코드예요.':'이건 응답 코드가 아니라 초대 코드예요.');
  if(!RE_UF.test(ufrag)||!RE_PW.test(pwd)||typeof fpB!=='string')throw Error('연결 코드가 올바르지 않습니다.');
  const fb=unb64u(fpB);if(fb.length!==32)throw Error('연결 코드가 올바르지 않습니다.');
  if(!Array.isArray(flat)||!flat.length||flat.length>8||flat.length%2)throw Error('연결 코드가 올바르지 않습니다.');
  const lines=[];
  for(let i=0;i<flat.length;i+=2){const ip=flat[i],port=flat[i+1];if(typeof ip!=='string'||!RE_HOST.test(ip)||!Number.isInteger(port)||port<1||port>65535)throw Error('연결 코드가 올바르지 않습니다.');lines.push(`a=candidate:${1000+i/2} 1 udp ${2113937151-i/2} ${ip} ${port} typ host generation 0`);}
  const fp=Array.from(fb,b=>b.toString(16).padStart(2,'0').toUpperCase()).join(':');
  const sdp=['v=0','o=- '+(Math.floor(Math.random()*9e15)+1e15)+' 2 IN IP4 127.0.0.1','s=-','t=0 0','a=group:BUNDLE 0','a=extmap-allow-mixed','a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel','c=IN IP4 0.0.0.0',...lines,'a=ice-ufrag:'+ufrag,'a=ice-pwd:'+pwd,'a=ice-options:trickle','a=fingerprint:sha-256 '+fp,
    'a=setup:'+(kind===0?'actpass':'active'),'a=mid:0','a=sctp-port:5000','a=max-message-size:262144',''].join('\r\n');
  return{type:wantType,sdp};
}

// ───────── 3. 게임의 연결 클래스에 끼워 넣기 ─────────
function install(){
  if(typeof LanLink==='undefined'||LanLink.__ekPatched)return;
  LanLink.__ekPatched=true;
  // 주소 수집: 끝까지 기다리지 않고, 주소가 하나라도 모였고 1.5초 동안 새 주소가 없으면 그만큼으로 진행한다(느린 네트워크 때문에 15초 실패하는 일을 막는다).
  LanLink.prototype.localCode=async function(desc){
    const pc=this.pc;await pc.setLocalDescription(desc);
    await new Promise((resolve,reject)=>{
      let quiet=null,timer=null;
      const fin=err=>{clearTimeout(quiet);clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',check);pc.removeEventListener('icecandidate',onCand);err?reject(err):resolve();};
      const check=()=>{if(pc.iceGatheringState==='complete')fin();};
      const onCand=e=>{if(!e.candidate){fin();return;}clearTimeout(quiet);quiet=setTimeout(()=>fin(),1500);};
      pc.addEventListener('icegatheringstatechange',check);pc.addEventListener('icecandidate',onCand);
      timer=setTimeout(()=>{/a=candidate:/.test(pc.localDescription?.sdp||'')?fin():fin(Error('연결 주소를 찾지 못했어요. Wi-Fi 연결을 확인하고 다시 시작하세요.'));},12000);
      check();
    });
    if(this.closed)throw Error('연결이 닫혔습니다.');
    const d=pc.localDescription;return compact(d.type,d.sdp);
  };
  G.decodeSignal=(raw,type)=>expand(raw,type);
  watch();
}

// ───────── 4. 화면: QR 표시 · QR 스캔 · 공유 · 붙여넣기 ─────────
function mk(tag,css,text){const e=document.createElement(tag);if(css)e.style.cssText=css;if(text!=null)e.textContent=text;return e;}
// 이 iframe은 격리되어 카메라·클립보드·공유 권한을 직접 못 받는다. 앱(부모)에 부탁하고 결과만 받는다.
function ask(op,payload,ms){
  return new Promise((resolve,reject)=>{
    if(!G.parent||G.parent===G){reject(Error('이 화면에서는 쓸 수 없는 기능이에요.'));return;}
    const id=Math.random().toString(36).slice(2,12);
    const h=e=>{const d=e.data;if(!d||d.ekBridgeReply!==id)return;G.removeEventListener('message',h);clearTimeout(to);d.error?reject(Error(d.error)):resolve(d.value);};
    const to=setTimeout(()=>{G.removeEventListener('message',h);reject(Error('응답이 없어요.'));},ms||180000);
    G.addEventListener('message',h);G.parent.postMessage({ekBridge:op,id,payload},'*');
  });
}
function enhance(panel,out,inp){
  panel.dataset.ekq='1';
  const apply=[...panel.querySelectorAll('button')].find(b=>b.textContent.trim()==='코드 적용');
  const note=out.previousElementSibling&&out.previousElementSibling.tagName==='LABEL'?out.previousElementSibling:null;
  // QR 표시
  const box=mk('div','display:none;text-align:center;margin:10px 0');const cv=mk('canvas','background:#fff;border-radius:12px;max-width:100%');const cap=mk('small','display:block;margin-top:6px;opacity:.85','가까이 있다면 상대 폰이 이 QR을 찍게 해 주세요');
  box.append(cv,cap);out.after(box);
  // 도구 버튼
  const cls=apply?apply.className.replace(/\bprimary\b/,'').trim():'';
  const b=(t,fn)=>{const x=mk('button','margin:6px 6px 6px 0',t);x.type='button';x.className=cls;x.onclick=fn;return x;};
  const status=panel.querySelector('p.notice');const say=t=>{if(status)status.textContent=t;};
  const row=mk('div','margin:4px 0');
  const paste=b('붙여넣기',async()=>{try{const t=await ask('paste');if(t){inp.value=t;say('붙여넣었어요. 코드 적용을 눌러 주세요.');}}catch{inp.focus();say('입력 칸을 길게 눌러 붙여넣어 주세요.');}});
  const scan=b('QR 스캔',async()=>{try{const raw=await ask('scan');inp.value=raw;say('QR을 읽었어요.');apply&&!apply.disabled&&apply.click();}catch(e){say(String(e.message||e));}});
  const share=b('공유',async()=>{try{if(!out.value.startsWith(PREFIX))throw 0;const r=await ask('share',out.value);if(r==='copied')say('복사했어요.');}catch{say('공유할 수 없어요. 코드 복사를 눌러 주세요.');}});
  row.append(scan,paste,share);inp.after(row);
  // 방 번호로 연결(인터넷 필요): 방장은 번호를 만들어 알려 주고, 참가자는 번호만 입력한다. 연결 정보는 앱이 중계를 거쳐 대신 주고받는다.
  const kindOf=v=>{try{if(!v.startsWith(PREFIX))return -1;return JSON.parse(new TextDecoder().decode(unb64u(v.slice(PREFIX.length))))[0];}catch{return -1;}};
  const rb=mk('div','margin:12px 0;padding:10px;border:1px dashed currentColor;border-radius:12px');
  rb.append(mk('div','font-weight:700;margin-bottom:6px','방 번호로 연결 (인터넷 필요)'));
  const big=mk('div','display:none;font:800 34px/1.2 system-ui;letter-spacing:.12em;text-align:center;margin:8px 0');
  const hostBtn=b('방 번호 만들기',async()=>{
    hostBtn.disabled=true;
    try{
      say('방 번호를 만드는 중이에요…');
      const room=await ask('relayPut',out.value);
      big.textContent=room.slice(0,3)+' '+room.slice(3);big.style.display='block';
      say('상대에게 이 번호를 알려 주세요. 상대가 들어오면 자동으로 연결돼요.');
      const ans=await ask('relayWait',room,620000);
      inp.value=ans;say('상대가 들어왔어요. 연결 중…');apply&&!apply.disabled&&apply.click();
    }catch(e){say(String(e.message||e));hostBtn.disabled=false;}
  });
  const joinIn=mk('input','width:9em;min-height:44px;padding:0 10px;margin:6px 6px 6px 0;border-radius:10px;border:1px solid currentColor;font:700 20px system-ui;text-align:center;letter-spacing:.1em;background:transparent;color:inherit');
  joinIn.inputMode='numeric';joinIn.maxLength=7;joinIn.placeholder='방 번호';joinIn.setAttribute('aria-label','방 번호 6자리');
  const joinBtn=b('번호로 참가',async()=>{
    const room=joinIn.value.replace(/\D/g,'');
    if(room.length!==6){say('방 번호는 숫자 6자리예요.');return;}
    joinBtn.disabled=true;
    try{
      say('방을 찾는 중이에요…');
      const offer=await ask('relayGet',room,40000);
      inp.value=offer;apply&&!apply.disabled&&apply.click();
      say('방을 찾았어요. 연결 준비 중…');
      let ans='';for(let i=0;i<100&&!ans;i++){await new Promise(r=>setTimeout(r,200));if(kindOf(out.value)===1)ans=out.value;}
      if(!ans)throw Error('응답을 만들지 못했어요. 다시 시도해 주세요.');
      await ask('relayAnswer',{room,code:ans});
      say('방장 폰에 알렸어요. 곧 연결돼요…');
    }catch(e){say(String(e.message||e));}
    joinBtn.disabled=false;
  });
  const hostRow=mk('div','display:none');hostRow.append(hostBtn,big);
  const joinRow=mk('div','display:block');joinRow.append(joinIn,joinBtn);
  rb.append(hostRow,joinRow);row.after(rb);
  // 보낼 코드가 생기면 QR로 그린다
  let last='';
  const iv=setInterval(()=>{
    if(!panel.isConnected){clearInterval(iv);return;}
    if(out.value===last)return;last=out.value;
    const k=kindOf(last);hostRow.style.display=k===0?'block':'none';joinRow.style.display=k===0?'none':'block';
    if(!last.startsWith(PREFIX)){box.style.display='none';return;}
    try{drawQr(cv,last,Math.min(320,Math.max(200,(G.innerWidth||360)-72)));box.style.display='block';}catch(e){box.style.display='none';say(String(e.message||e));}
  },250);
}
let watching=false;
function watch(){
  if(watching)return;watching=true;
  const scanAll=()=>{document.querySelectorAll('section.setup').forEach(p=>{if(p.dataset.ekq)return;const t=p.querySelectorAll('textarea.ek-net-code');if(t.length===2)enhance(p,t[0],t[1]);});};
  new MutationObserver(scanAll).observe(document.body,{childList:true,subtree:true});scanAll();
}

G.__EK_PATCH={qr,drawQr,compact,expand,PREFIX,install};
install();
})(globalThis);
