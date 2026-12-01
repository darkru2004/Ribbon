// 보드게임 손님 탭의 "이전 연결 실험실"(카드 뽑기 연결 시험) 화면.
// 연결 코드(LanLink·makeGuestSession)와 호환 정보는 고정 커밋의 Boardarchive(ba/core/)에서 받아 온다 → index.template.html의 모듈이 불러 준다.
// 예전처럼 Boardarchive 코드를 여기에 복사해 두지 않는다.
(function(){
function mountBoardGuest(LanLink,makeGuestSession,compat){
  const $=id=>document.getElementById(id);
  if(!$("rb-join"))return;
  let link=null,session=null,epoch=0,busy=false,online=false,latest=null,revision=-1,pending=false,helloTimer=0;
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
    epoch++;clearTimeout(helloTimer);session?.close();session=null;link?.close();link=null;busy=false;online=false;pending=false;latest=null;revision=-1;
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
          if(compat&&!was){clearTimeout(helloTimer);helloTimer=setTimeout(()=>{if(epoch===token&&!session?.compat)msg("아빠 앱에서 버전 확인이 오지 않았어. 아빠 앱을 새로고침해 줘.");},6000);}
          if(s==="connected"&&!was){try{own.send("sync",null);}catch(e){msg(e);}}
        }else if(["disconnected","failed","closed","error"].includes(s)){
          online=false;pending=false;state(s==="disconnected"?"연결이 잠시 끊겼어":"연결이 종료됐어");
          $("rb-connect").hidden=false;msg("연결 초기화 후 다시 참가할 수 있어.");
        }else if(s==="connecting")state("아빠와 연결 중");
        controls();
      });
      session=makeGuestSession({link:own,compat,onCompat:c=>{if(epoch!==token)return;clearTimeout(helloTimer);if(!c.ok){msg(c.message);state("버전이 맞지 않아");}else if(c.note)msg(c.note);},onView:(view,rev)=>{if(epoch===token)showView(view,rev);},onReject:()=>{if(epoch!==token)return;pending=false;msg("아직 내 차례가 아니거나 이미 처리된 행동이야.");controls();},onError:e=>{if(epoch!==token)return;pending=false;msg(e);controls();}});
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
window.mountRibbonBoardGuest=mountBoardGuest;
})();
