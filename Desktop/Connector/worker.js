'use strict';
const patterns=['https://*.shopping.naver.com/*','https://*.pay.naver.com/*','https://*.ecount.com/*'];
const product=(navigator.userAgent.match(/(?:Whale|Edg)\/[\d.]+/)||navigator.userAgent.match(/Chrome\/[\d.]+/)||['Chromium'])[0];
let port, task, choices=new Map(), timer;
const auth=()=>{throw Error('auth')};
function allowed(url) {
  try {
    const u=new URL(url);
    return u.protocol==='https:'&&!u.port&&/(^|\.)(shopping\.naver\.com|pay\.naver\.com|ecount\.com)$/.test(u.hostname);
  } catch {return false}
}
// Runs in an isolated world. Never read credentials, storage or cookie values.
function inspect() {
  const text=(document.body?.innerText||'').replace(/[ \t]+/g,' ');
  const flat=text.replace(/\s/g,'');
  const challenge=/로그인이필요|로그인해주|로그인후이용|로그인해주세요|본인인증|본인확인필요|보호조치|보호해제|비정상적인접근|자동입력방지|보안문자|2단계인증|계정잠금|이용이제한|접근이제한|세션이만료|로그인시간이만료|추가인증이필요/i;
  if(!flat||challenge.test(flat)||/(^|\n)\s*(네이버\s*)?로그인\s*($|\n)/.test(text)||/\b(login|signin|captcha|challenge|verify)\b/i.test(location.pathname)||
     [...document.querySelectorAll('input[type=password],input[autocomplete=one-time-code],iframe[src*="captcha"]')].some(e=>e.getClientRects().length))
    return null;
  if(/(^|\.)ecount\.com$/.test(location.hostname)){
    if(flat.includes('지출결의서')&&flat.includes('제목'))return '결의서';
    if(flat.includes('제목'))return '기안';
    return null;
  }
  if(location.href.toLowerCase().includes('cart')&&document.querySelector('[role=checkbox],input[type=checkbox],[data-shp-area-id=pdselect]'))return '장바구니';
  if(flat.includes('주문상세')&&flat.includes('영수증')){
    const n=text.match(/(?:^|\n)\s*주문\s*번호\s*[:：]?\s*([0-9]{8,24})(?!\d)/)?.[1]||
      new URL(location.href).searchParams.get('orderNo')||new URL(location.href).searchParams.get('orderId')||location.pathname.match(/\/(\d{12,20})(?:\/|$)/)?.[1];
    if(/^\d{8,24}$/.test(n||''))return '주문 '+n;
  }
  if(/영수증|PDF로저장|PDF다운로드|PDF저장/.test(flat))return '영수증';
  return null;
}
async function probe(id){
  const t=await chrome.tabs.get(id);
  if(!allowed(t.url)||t.discarded||t.pendingUrl)return null;
  const [r]=await chrome.scripting.executeScript({target:{tabId:id},func:inspect});
  return r?.result ? {id,url:t.url,kind:r.result,doc:r.documentId,title:t.title||'',win:t.windowId}:null;
}
async function list(mode){
  const items=[];
  choices.clear();
  for(const t of await chrome.tabs.query({url:patterns})){
    if(t.discarded)continue;
    if(t.status!=='complete')await new Promise(r=>setTimeout(r,350));
    try{
      const p=await probe(t.id);
      if(p&&(mode==='결의서'||mode==='장바구니'?p.kind===mode:p.kind.startsWith('주문 '))){
        choices.set(t.id,p);
        items.push({id:t.id,label:product+' · 창 '+t.windowId+' · '+p.kind+' · '+p.title.slice(0,65)});
      }
    }catch(e){console.warn('classification',e.name)}
  }
  return items;
}
function arm(){
  clearTimeout(timer);
  timer=setTimeout(()=>finish(false),90000);
}
async function finish(restore){
  const old=task;
  task=null;
  clearTimeout(timer);
  if(!old)return;
  await Promise.allSettled([...old.attached].map(tabId=>chrome.debugger.detach({tabId})));
  if(restore&&!old.blocked){
    for(const [win,id] of old.original){
      try{
        const [now]=await chrome.tabs.query({windowId:win,active:true});
        if(now&&old.touched.has(now.id)&&now.id!==id&&(await chrome.tabs.get(id)).windowId===win)
          await chrome.tabs.update(id,{active:true});
      }catch{}
    }
  }
}
async function verify(id){
  if(!task||task.blocked)auth();
  const prev=task.tabs.get(id);
  if(!prev)auth();
  const p=await probe(id).catch(()=>null);
  if(!p||p.url!==prev.url||p.doc!==prev.doc||p.kind!==prev.kind)auth();
  return p;
}
async function begin(ids){
  await finish(false);
  task={tabs:new Map(),original:new Map(),attached:new Set(),touched:new Set(),created:new Map(),blocked:false};
  arm();
  for(const t of await chrome.tabs.query({active:true}))task.original.set(t.windowId,t.id);
  for(const id of ids){
    if(!choices.has(id))auth();
    task.tabs.set(id,choices.get(id));
    await verify(id);
  }
}
chrome.tabs.onCreated.addListener(t=>{
  const exp=task?.expected;
  if(!exp||Date.now()>exp.until)return;
  if(t.openerTabId===exp.parent||(!t.openerTabId&&exp.url)){
    task.created.set(t.id,exp);
  }
});
chrome.tabs.onUpdated.addListener((id,change)=>{
  if(task?.tabs.has(id)&&change.url&&change.url!==task.tabs.get(id).url)task.blocked=true;
});
chrome.tabs.onRemoved.addListener(id=>{
  if(task?.tabs.has(id))task.blocked=true;
  task?.created.delete(id);
});
async function pages(){
  if(!task||task.blocked)auth();
  const exp=task.expected;
  if(exp?.url){
    const matches=(await chrome.tabs.query({url:patterns})).filter(t=>
      t.url===exp.url&&!exp.before.includes(t.id));
    if(matches.length>1)auth();
    if(matches.length===1)task.created.set(matches[0].id,exp);
  }
  for(const [id,{parent,url}] of task.created){
    const t=await chrome.tabs.get(id).catch(()=>null);
    if(!t||t.pendingUrl)continue;
    if(!t.url)continue;
    if(t.status!=='complete'||t.url==='about:blank')continue;
    if(!allowed(t.url))auth();
    if(url&&t.url!==url)auth();
    if(!url&&!/(^|\.)pay\.naver\.com$/.test(new URL(t.url).hostname))auth();
    const p=await probe(id).catch(()=>null);
    if(!p||!['영수증','기안','결의서'].includes(p.kind))auth();
    if(p.kind==='영수증'&&!task.tabs.get(parent)?.url.includes('pay.naver.com'))auth();
    task.expected=null;
    p.openerId=parent;
    task.tabs.set(id,p);
    task.created.delete(id);
    task.touched.add(id);
  }
  for(const id of task.tabs.keys())await verify(id);
  return [...task.tabs.values()];
}
async function call(id,method,params){
  const t=await verify(id);
  if(method==='Expect.menu'||method==='Expect.detail'){
    if(!/(^|\.)pay\.naver\.com$/.test(new URL(t.url).hostname))auth();
    if(params.url&&new URL(params.url).origin!==new URL(t.url).origin)auth();
    const before=(await chrome.tabs.query({})).map(t=>t.id);
    task.expected={parent:id,url:params.url,before,until:Date.now()+12000};
    return {};
  }
  if(method==='Page.bringToFront'){
    await chrome.tabs.update(id,{active:true});
    task.touched.add(id);
    return {};
  }
  if(method==='Page.close'){
    if(!t||task.tabs.get(id).openerId==null)auth();
    task.tabs.delete(id);
    task.attached.delete(id);
    await chrome.tabs.remove(id);
    return {};
  }
  if(method==='Target.createTarget'){
    if(!allowed(params.url)||!/(^|\.)ecount\.com$/.test(new URL(params.url).hostname)||t.kind!=='결의서')auth();
    const tab=await chrome.tabs.create({windowId:t.win,openerTabId:id,url:params.url,active:false});
    task.created.set(tab.id,{parent:id,url:params.url});
    return {targetId:tab.id};
  }
  if(!['Runtime.evaluate','Page.captureScreenshot','Page.printToPDF'].includes(method))auth();
  if(!task.attached.has(id)){
    await chrome.debugger.attach({tabId:id},'1.3');
    task.attached.add(id);
    await verify(id);
  }
  const result=await chrome.debugger.sendCommand({tabId:id},method,params);
  if(task.blocked)auth();
  if(method==='Page.printToPDF'||method==='Page.captureScreenshot'||params.awaitPromise)await verify(id);
  return result;
}
async function run(m){
  if(m.op==='status')return {product,version:chrome.runtime.getManifest().version,count:(await chrome.tabs.query({url:patterns})).length};
  if(m.op==='list')return list(m.mode);
  if(m.op==='begin'){await begin(m.ids);return true}
  if(m.op==='end'){await finish(m.restore);return true}
  if(!task||task.blocked)auth();
  arm();
  if(m.op==='pages')return pages();
  if(m.op==='call')return call(m.id,m.method,m.params);
  auth();
}
function open(){
  if(port)return;
  const link=port=chrome.runtime.connectNative('kr.worktoolkit.tabs');
  link.onDisconnect.addListener(()=>{
    void chrome.runtime.lastError;
    if(port===link){port=null;finish(false);chrome.action.setBadgeText({text:'!'})}
  });
  link.onMessage.addListener(async m=>{
    if(m.op==='hello'){chrome.action.setBadgeText({text:'ON'});return}
    try{link.postMessage({value:await run(m)})}
    catch(e){
      if(task)task.blocked=true;
      const category=e.message==='auth'?'auth':e.name;
      const frame=(e.stack||'').match(/worker[.]js:([0-9]+)/)?.[1]||'0';
      link.postMessage({error:category,frame});
    }
  });
}
chrome.runtime.onStartup.addListener(open);
chrome.runtime.onInstalled.addListener(open);
chrome.action.onClicked.addListener(open);
open();
