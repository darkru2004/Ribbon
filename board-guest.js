// Vendored from Boardarchive 368d5cb3db6ca1b2a8d846a48151566e71a98cf6, protocol v1. No external scripts or storage.
(function(){
// Boardarchive LAN multiplayer v1. No third-party signaling or relay by default.
const VERSION=1, LIMIT=60000;
function clone(x){return JSON.parse(JSON.stringify(x));}

function decodeSignal(raw, type){
  if(typeof raw!=="string"||raw.length>LIMIT) throw Error("연결 코드 길이가 올바르지 않습니다.");
  let s;try{s=JSON.parse(raw.trim());}catch{throw Error("연결 코드를 다시 복사하세요.");}
  if(s?.v!==VERSION||s.type!==type||typeof s.sdp!=="string"||!s.sdp.startsWith("v=0"))throw Error("연결 코드 종류 또는 버전이 맞지 않습니다.");
  return {type:s.type,sdp:s.sdp};
}

class LanLink {
  constructor({Peer=globalThis.RTCPeerConnection,iceServers=[]}={}){
    if(!Peer)throw Error("이 브라우저는 WebRTC를 지원하지 않습니다.");
    this.pc=new Peer({iceServers});this.channel=null;this.listeners=new Map();this.closed=false;this.phase="new";
    this.pc.onconnectionstatechange=()=>{if(!this.closed)this.emit("status",this.pc.connectionState);};
    this.pc.ondatachannel=e=>{if(this.channel||e.channel.label!=="boardarchive-v1"){e.channel.close();return;}this.bind(e.channel);};
  }
  on(event,fn){if(!this.listeners.has(event))this.listeners.set(event,new Set());const s=this.listeners.get(event);s.add(fn);return()=>s.delete(fn);}
  emit(event,value){for(const fn of this.listeners.get(event)||[])fn(value);}
  get ready(){return !this.closed&&this.channel?.readyState==="open";}
  bind(ch){
    this.channel=ch;
    ch.onopen=()=>{if(!this.closed)this.emit("status","open");};
    ch.onclose=()=>{if(!this.closed)this.emit("status","closed");};
    ch.onerror=()=>{if(!this.closed)this.emit("status","error");};
    ch.onmessage=e=>{
      if(this.closed||typeof e.data!=="string"||e.data.length>LIMIT)return;
      let m;try{m=JSON.parse(e.data);}catch{return;}
      if(m&&m.v===VERSION&&typeof m.kind==="string"&&!Array.isArray(m))this.emit("message",m);
    };
  }
  async localCode(desc){
    await this.pc.setLocalDescription(desc);
    await new Promise((resolve,reject)=>{
      let timer;
      const done=(err)=>{clearTimeout(timer);this.pc.removeEventListener("icegatheringstatechange",check);err?reject(err):resolve();};
      const check=()=>{if(this.pc.iceGatheringState==="complete")done();};
      timer=setTimeout(()=>done(Error("연결 정보 수집 시간 초과. 다시 시작하세요.")),15000);
      this.pc.addEventListener("icegatheringstatechange",check);check();
    });
    if(this.closed)throw Error("연결이 닫혔습니다.");
    const d=this.pc.localDescription,code=JSON.stringify({v:VERSION,type:d.type,sdp:d.sdp});
    if(code.length>LIMIT)throw Error("연결 코드가 너무 큽니다.");
    return code;
  }
  async offer(){
    if(this.phase!=="new")throw Error("이미 연결 준비 중입니다.");
    this.phase="offer";this.bind(this.pc.createDataChannel("boardarchive-v1",{ordered:true}));
    return this.localCode(await this.pc.createOffer());
  }
  async answer(code){
    if(this.phase!=="new")throw Error("이미 연결 준비 중입니다.");
    const desc=decodeSignal(code,"offer");this.phase="answer";
    await this.pc.setRemoteDescription(desc);return this.localCode(await this.pc.createAnswer());
  }
  async accept(code){
    if(this.phase!=="offer")throw Error("먼저 방을 만드세요.");
    const desc=decodeSignal(code,"answer");
    await this.pc.setRemoteDescription(desc);this.phase="accepted";
  }
  send(kind,payload){
    if(!this.ready)throw Error("상대와 연결되지 않았습니다.");
    const s=JSON.stringify({v:VERSION,kind,payload});
    if(s.length>LIMIT||this.channel.bufferedAmount>262144)throw Error("전송 데이터가 너무 큽니다.");
    this.channel.send(s);
  }
  close(){if(this.closed)return;this.closed=true;this.channel?.close();this.pc.close();this.emit("status","closed");this.listeners.clear();}
}

function makeHostSession({link,initial,project,reduce,onView=()=>{},onError=()=>{}}){
  // reduce must return a NEW state or throw; it must not mutate the original state.
  // project is an explicit allowlist. Never return the full state to a remote seat.
  let state=clone(initial),rev=0,active=true;
  const view=seat=>clone(project(clone(state),seat));
  function publish(){
    const local=view(0),remote=view(1);
    if(link.ready){try{link.send("snapshot",{rev,view:remote});}catch(e){onError(e);}}
    onView(local,rev);
  }
  function apply(seat,action,expected){
    if(!active||expected!==rev)return false;
    let next;
    try{next=reduce(clone(state),seat,clone(action));if(next===undefined||next===null)return false;next=clone(next);project(clone(next),0);project(clone(next),1);}
    catch{return false;}
    state=next;rev++;publish();return true;
  }
  const offMessage=link.on("message",m=>{
    if(!active)return;
    if(m.kind==="sync"){publish();return;}
    if(m.kind!=="action")return;
    const p=m.payload;
    if(!p||!Number.isSafeInteger(p.rev)||!apply(1,p.action,p.rev)){
      if(link.ready){try{link.send("reject",{rev});}catch(e){onError(e);}}publish();
    }
  });
  const offStatus=link.on("status",s=>{if(s==="open"&&active)publish();});
  return {local:action=>apply(0,action,rev),refresh:publish,close(){active=false;offMessage();offStatus();}};
}

function makeGuestSession({link,onView=()=>{},onReject=()=>{},onError=()=>{}}){
  let rev=-1,active=true;
  const offMessage=link.on("message",m=>{
    if(!active)return;
    const p=m.payload;
    if(m.kind==="snapshot"&&p&&Number.isSafeInteger(p.rev)&&p.rev>=0&&p.rev>=rev){rev=p.rev;onView(clone(p.view),rev);}
    else if(m.kind==="reject")onReject();
  });
  const sync=()=>{try{link.send("sync",null);}catch(e){onError(e);}};
  const offStatus=link.on("status",s=>{if(s==="open"&&active)sync();});
  if(link.ready)sync();
  return {act(action){if(!active||rev<0||!link.ready)return false;try{link.send("action",{rev,action});return true;}catch(e){onError(e);return false;}},close(){active=false;offMessage();offStatus();}};
}


function mountBoardGuest(LanLink,makeGuestSession){
  const $=id=>document.getElementById(id);
  if(!$("rb-join"))return;
  let link=null,session=null,epoch=0,busy=false,online=false,latest=null,revision=-1,pending=false;
  const state=t=>$("rb-state").textContent=t;
  const msg=t=>$("rb-message").textContent=String(t?.message||t||"");
  function controls(){
    $("rb-indicator").dataset.connected=String(online);
    $("rb-join").disabled=busy||!!link;
    $("rb-invite").disabled=busy||!!link;
    $("rb-paste").disabled=busy||!!link;
    $("rb-leave").disabled=!link&&!busy;
    $("rb-leave").textContent=online?"방 나가기":"연결 초기화";
    $("rb-copy").disabled=!$("rb-answer").value;
    $("rb-share").hidden=typeof navigator.share!=="function";
    $("rb-share").disabled=!$("rb-answer").value;
    $("rb-draw").disabled=!online||!link?.ready||pending||!latest||latest.turn!==1||latest.remaining<=0;
  }
  function leave(){
    epoch++;session?.close();session=null;link?.close();link=null;busy=false;online=false;pending=false;latest=null;revision=-1;
    $("rb-invite").value="";$("rb-answer").value="";$("rb-answer-panel").hidden=true;
    $("rb-connect").hidden=false;$("rb-play").hidden=true;$("rb-hand").replaceChildren();
    state("연결 대기 중");msg("");controls();
  }
  function showView(view,rev){
    pending=false;
    // v1 lab projection only; an unknown game view must never become playable.
    if(!view||![0,1].includes(view.turn)||!Array.isArray(view.hand)||view.hand.length>20||
       view.hand.some(x=>!Number.isInteger(x)||x<1||x>20)||!Number.isInteger(view.otherCount)||
       view.otherCount<0||view.otherCount>20||!Number.isInteger(view.remaining)||view.remaining<0||view.remaining>20){
      latest=null;$("rb-play").hidden=true;msg("이 게임 화면은 아직 리본에서 지원하지 않아.");controls();return;
    }
    latest=view;revision=rev;$("rb-play").hidden=false;
    $("rb-turn").textContent=view.remaining===0?"테스트 완료!":view.turn===1?"내 차례야!":"아빠 차례야.";
    $("rb-counts").textContent="남은 덱 "+view.remaining+"장 · 내 카드 "+view.hand.length+"장 · 아빠 카드 "+view.otherCount+"장";
    $("rb-hand").replaceChildren(...view.hand.map(n=>{const el=document.createElement("span");el.className="rb-card";el.textContent=String(n);return el;}));
    $("rb-revision").textContent="동기화 번호 "+revision;controls();
  }
  async function join(){
    if(busy||link)return;
    const code=$("rb-invite").value.trim();
    if(!code){msg("아빠에게 받은 초대 코드를 먼저 붙여 넣어 줘.");return;}
    const token=++epoch;
    busy=true;msg("");state("연결 코드 확인 중");controls();
    try{
      const own=new LanLink();link=own;
      own.on("status",s=>{
        if(epoch!==token)return;
        if(s==="open"||(s==="connected"&&own.ready)){
          const was=online;online=true;state("아빠와 연결됐어!");$("rb-connect").hidden=true;msg("");
          if(s==="connected"&&!was){try{own.send("sync",null);}catch(e){msg(e);}}
        }else if(["disconnected","failed","closed","error"].includes(s)){
          online=false;pending=false;state(s==="disconnected"?"연결이 잠시 끊겼어":"연결이 종료됐어");
          $("rb-connect").hidden=false;msg("연결 초기화 후 다시 참가할 수 있어.");
        }else if(s==="connecting")state("아빠와 연결 중");
        controls();
      });
      session=makeGuestSession({link:own,onView:(view,rev)=>{if(epoch===token)showView(view,rev);},onReject:()=>{if(epoch!==token)return;pending=false;msg("아직 내 차례가 아니거나 이미 처리된 행동이야.");controls();},onError:e=>{if(epoch!==token)return;pending=false;msg(e);controls();}});
      const answer=await own.answer(code);
      if(epoch!==token)return;
      $("rb-answer").value=answer;$("rb-answer-panel").hidden=false;
      if(!online)state("응답 코드를 아빠에게 보내 줘");
    }catch(e){
      if(epoch!==token)return;
      const original=String(e?.message||e);session?.close();session=null;link?.close();link=null;online=false;state("연결 준비 실패");msg(original+" · 초대 코드를 확인해 줘.");
    }finally{if(epoch===token){busy=false;controls();}}
  }
  $("rb-join").onclick=join;
  $("rb-leave").onclick=leave;
  $("rb-draw").onclick=()=>{
    if(!online||pending||!latest||latest.turn!==1||latest.remaining<=0)return;
    pending=true;controls();msg("");
    if(!session?.act({type:"draw"})){pending=false;msg("연결 상태를 확인해 줘.");controls();}
  };
  $("rb-paste").onclick=async()=>{
    const token=epoch;
    try{const value=await navigator.clipboard.readText();if(epoch===token&&!link&&!busy)$("rb-invite").value=value.slice(0,60000);}
    catch{if(epoch===token){$("rb-invite").focus();msg("입력 칸을 길게 눌러 붙여 넣어 줘.");}}
  };
  $("rb-copy").onclick=async()=>{
    const value=$("rb-answer").value;if(!value)return;
    try{await navigator.clipboard.writeText(value);msg("응답 코드를 복사했어.");}
    catch{
      $("rb-answer").focus();$("rb-answer").select();
      let copied=false;try{copied=document.execCommand("copy");}catch{}
      msg(copied?"응답 코드를 복사했어.":"선택된 코드를 길게 눌러 복사해 줘.");
    }
  };
  $("rb-share").onclick=async()=>{
    if(!$("rb-answer").value)return;
    try{await navigator.share({title:"리본 아틀리에 연결 코드",text:$("rb-answer").value});}
    catch(e){if(e?.name!=="AbortError")msg("코드 복사로 아빠에게 보내 줘.");}
  };
  window.addEventListener("pagehide",leave);
  controls();
}
mountBoardGuest(LanLink,makeGuestSession);
})();
