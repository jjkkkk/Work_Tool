const $=id=>document.getElementById(id);
const request=async(command,args={})=>{
  const response=await chrome.runtime.sendMessage({command,...args});
  if(response?.error)throw Error(response.error);
  return response;
};
const names={start:'기록 시작',stop:'기록 종료',click:'클릭',selection:'선택 변경',screen:'영수증 관련 화면',
  route:'페이지 표시',navigation:'페이지 이동',tab_open:'새 탭 또는 팝업',tab_close:'탭 닫힘',tab_add:'팝업 수동 추가',edit:'입력란 변경',attachment:'첨부파일 선택',submit:'양식 전송',
  print_open:'인쇄 시작',print_close:'인쇄 화면 닫힘',user_mark:'사용자 표시'};
function show(state){
  $('state').textContent=(state.active?'기록 중':state.start?'기록 종료':'기록 대기')+' · '+state.events.length+'단계'+(state.dropped?' · 초과 '+state.dropped+'단계':'');
  $('start').disabled=state.active;
  $('stop').disabled=$('mark').disabled=$('include').disabled=!state.active;
  $('save').disabled=state.active||!state.start;
  $('events').replaceChildren(...state.events.slice(-12).reverse().map(event=>{
    const item=document.createElement('li');
    item.textContent=(names[event.type]||event.type)+' '+(event.control?.labels?.[0]||event.page?.path||'');
    return item;
  }));
}
function bind(id,run){
  $(id).onclick=async()=>{
    $(id).disabled=true;
    try{await run();}
    catch(error){$('state').textContent=error.message;$(id).disabled=false;}
  };
}
for(const command of ['crop','receipts']){
  bind(command,async()=>{
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    await request(command,{tabId:tab?.id});
    window.close();
  });
}
bind('start',async()=>{
  const previous=await request('state');
  if(previous.start && !window.confirm('새 기록을 시작하면 이전 기록이 지워집니다. 시작할까요?')){show(previous);return;}
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  const state=await request('start',{tabId:tab?.id});
  $('note').value='';show(state);
});
bind('stop',async()=>{await request('note',{value:$('note').value});show(await request('stop'));});
bind('mark',async()=>show(await request('mark')));
bind('include',async()=>{
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  show(await request('include',{tabId:tab?.id}));
});
bind('save',async()=>{
  await request('note',{value:$('note').value});
  const state=await request('state');
  const data={format:'work-toolkit-trace-v1',extensionVersion:chrome.runtime.getManifest().version,
    start:new Date(state.start).toISOString(),durationMs:state.end-state.start,notes:state.notes,
    dropped:state.dropped,events:state.events,captureDiagnostics:(await chrome.storage.local.get("captureDiagnostics")).captureDiagnostics};
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const a=document.createElement('a');
  a.href=url;a.download='업무도구_작업기록.json';document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
  show(state);
});
$('note').oninput=()=>request('note',{value:$('note').value}).catch(()=>{});
request('state').then(state=>{$('note').value=state.notes;show(state);}).catch(error=>{$('state').textContent=error.message;});

$('reload').onclick=()=>chrome.runtime.reload();

document.getElementById('shortcuts').onclick=()=>chrome.tabs.create({url:/Whale/i.test(navigator.userAgent)?'whale://extensions/shortcuts':'chrome://extensions/shortcuts'});
