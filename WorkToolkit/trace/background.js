importScripts(chrome.runtime.getURL('trace/shared.js'));
const store=chrome.storage.session;
let queue=Promise.resolve();
const blank=()=>({active:false,start:0,end:0,tabs:{},events:[],dropped:0,eventSize:0,notes:''});
const load=async()=> (await store.get('recording')).recording ?? blank();
const persist=state=>store.set({recording:state});
function enqueue(task){
  const pending=queue.then(task);
  queue=pending.catch(()=>{});
  return pending;
}
function record(state,type,tab,data={},frame){
  const event={step:state.events.length+1,ms:Math.max(0,Date.now()-state.start),type,
    ...(tab===null?{}:{tab}),...(frame?{frame}:{}),...data};
  const size=new TextEncoder().encode(JSON.stringify(event)).byteLength;
  if(state.events.length>=600 || state.eventSize+size>3000000){state.dropped++;return;}
  state.eventSize+=size;
  state.events.push(event);
}
function tell(tabId,active){
  return chrome.tabs.sendMessage(Number(tabId),{command:'active',active}).catch(()=>{});
}
function badge(text){return chrome.action.setBadgeText({text}).catch(()=>{});}
async function stop(state){
  state.active=false;state.end=Date.now();
  record(state,'stop',null);
  await persist(state);
  await badge('');
  await Promise.all(Object.keys(state.tabs).map(tab=>tell(tab,false)));
}
async function process(message,sender){
  const state=await load();
  const tabId=sender.tab?.id;
  const tab=state.tabs[tabId];
  const command=message.command;
  if(command==='hello'){
    if(state.active && tab!==undefined && ['naver','ecount'].includes(ReceiptTrace.safeURL(sender.url)?.kind)) return {active:true};
    return {active:false};
  }
  if(command==='event'){
    if(!state.active || tab===undefined || !['naver','ecount'].includes(ReceiptTrace.safeURL(sender.url)?.kind))return {};
    if(!['click','selection','screen','route','print_open','print_close','edit','attachment','submit'].includes(message.type))return {};
    if(JSON.stringify(message.data).length>50000)return {};
    record(state,message.type,tab,message.data,sender.frameId);
    await persist(state);return {};
  }
  if(!sender.url?.startsWith(chrome.runtime.getURL('trace/popup.html'))) return {};
  if(command==='state')return state;
  if(command==='crop' || command==='receipts'){
    const source=await chrome.tabs.get(message.tabId);
    const page=ReceiptTrace.safeURL(source.url);
    if(page?.kind!=='naver')throw Error('네이버 주문내역이나 영수증 화면을 먼저 열어주세요.');
    const params=new URLSearchParams({source:source.id,window:source.windowId,url:source.url});
    await chrome.tabs.create({windowId:source.windowId,active:command==='receipts',
      url:chrome.runtime.getURL((command==='crop'?'result.html':'receipts.html')+'?'+params)});
    return {};
  }
  if(command==='start'){
    if(state.active)throw Error('이미 기록 중입니다.');
    const source=await chrome.tabs.get(message.tabId);
    const page=ReceiptTrace.safeURL(source.url);
    if(!['naver','ecount'].includes(page?.kind))throw Error('네이버페이 또는 이카운트 업무 화면에서 시작하세요.');
    const next=blank();next.active=true;next.start=Date.now();next.tabs[source.id]=1;
    record(next,'start',1,{page});
    await persist(next);
    await chrome.action.setBadgeBackgroundColor({color:'#b13828'});
    await badge('REC');
    await tell(source.id,true);
    return next;
  }
  if(command==='include' && state.active){
    const extra=await chrome.tabs.get(message.tabId);
    const page=ReceiptTrace.safeURL(extra.url);
    if(!['naver','ecount'].includes(page?.kind))throw Error('네이버페이 또는 이카운트 팝업에서 이 버튼을 눌러주세요.');
    if(state.tabs[extra.id]===undefined){
      state.tabs[extra.id]=Object.keys(state.tabs).length+1;
      record(state,'tab_add',state.tabs[extra.id],{page});
      await persist(state);
      await tell(extra.id,true);
    }
    return state;
  }
  if(command==='stop'){
    if(state.active)await stop(state);
    return state;
  }
  if(command==='note'){
    state.notes=String(message.value??'').slice(0,4000);
    await persist(state);return {};
  }
  if(command==='mark' && state.active){
    record(state,'user_mark',null);
    await persist(state);
    return state;
  }
  return {};
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  enqueue(()=>process(message,sender)).then(reply,error=>reply({error:error.message}));
  return true;
});
chrome.tabs.onCreated.addListener(tab=>enqueue(async()=>{
  const state=await load();
  const parent=state.tabs[tab.openerTabId];
  if(!state.active || parent===undefined)return;
  const id=Object.keys(state.tabs).length+1;
  state.tabs[tab.id]=id;
  record(state,'tab_open',id,{from:parent,page:ReceiptTrace.safeURL(tab.pendingUrl||tab.url)});
  await persist(state);
  await tell(tab.id,true);
}));
chrome.tabs.onUpdated.addListener((id,change)=>enqueue(async()=>{
  if(!change.url)return;
  const state=await load(),tab=state.tabs[id];
  if(!state.active || tab===undefined)return;
  record(state,'navigation',tab,{page:ReceiptTrace.safeURL(change.url)});
  await persist(state);
}));
chrome.tabs.onRemoved.addListener(id=>enqueue(async()=>{
  const state=await load(),tab=state.tabs[id];
  if(!state.active || tab===undefined)return;
  record(state,'tab_close',tab);
  await persist(state);
}));
