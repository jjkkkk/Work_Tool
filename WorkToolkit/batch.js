const $=id=>document.getElementById(id);
const orders=new Map();
window.current=null;
function identify(){
  const text=document.body.innerText;
  if(!/주문\s*상세/.test(text) || !/영수증/.test(text))return '';
  const match=text.match(/(?:^|\n)\s*주문\s*번호\s*[:：]?\s*([0-9]{8,24})(?!\d)/);
  if(match)return match[1];
  if(!/주문\s*상품/.test(text))return '';
  const url=new URL(location.href);
  return [url.searchParams.get('orderNo'),url.searchParams.get('orderId'),url.pathname.match(/\/(\d{12,20})(?:\/|$)/)?.[1]].find(v=>/^\d{8,24}$/.test(v||''))||'';
}
async function discoverOrders(){
  const tabs=await chrome.tabs.query({url:['https://*.pay.naver.com/*','https://*.shopping.naver.com/*']});
  for(const tab of tabs){
    const [frame]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:identify}).catch(()=>[]);
    const number=frame?.result;
    if(!number || orders.has(number))continue;
    const row=document.createElement('li');$('rows').append(row);
    orders.set(number,{tab,number,row,done:new Set(),png:false,pdf:false});
  }
}
async function phase(order,type){
  const {tab,number}=order;
  if((await chrome.tabs.get(tab.id)).url!==tab.url)throw Error('주문 탭 주소가 바뀌었습니다.');
  await chrome.windows.update(tab.windowId,{focused:true});
  await chrome.tabs.update(tab.id,{active:true});
  const frame=document.createElement('iframe');frame.hidden=true;
  const query=new URLSearchParams({source:tab.id,window:tab.windowId,url:tab.url,batch:number});
  frame.src=(type==='png'?'result.html':'receipts.html')+'?'+query;
  try{
    await new Promise((resolve,reject)=>{
      current={order,finish:error=>error?reject(Error(error)):resolve()};
      frame.onerror=()=>current.finish('작업 화면을 열지 못했습니다.');
      document.body.append(frame);
    });
  }finally{frame.remove();current=null;}
}
async function processOrders(){
  $('retry').hidden=true;
  for(const order of orders.values()){
    const errors=[];
    for(const type of ['png','pdf']){
      if(order[type])continue;
      order.row.textContent=order.number+' · '+type.toUpperCase()+' 저장 중';
      try{await phase(order,type);order[type]=true;}
      catch(error){errors.push(type.toUpperCase()+' · '+error.message);}
    }
    order.row.textContent=order.number+' · '+(errors.join(' / ')||'저장 완료');
  }
  $('retry').hidden=[...orders.values()].every(o=>o.png && o.pdf);
  $('status').textContent=orders.size?'처리 완료 · 주문 '+orders.size+'건':'열려 있는 네이버 주문상세 탭을 찾지 못했습니다.';
  const own=await chrome.tabs.getCurrent();
  await chrome.tabs.update(own.id,{active:true});await chrome.windows.update(own.windowId,{focused:true});
}
async function start(retry=false){
  await navigator.locks.request('npay-orders',{ifAvailable:true},async lock=>{
    if(!lock){$('status').textContent='다른 창에서 이미 일괄 저장 중입니다.';return;}
    location.hash='running';
    if(!retry)await discoverOrders();
    await processOrders();
    location.hash='complete';
  });
}
const access={origins:['<all_urls>']};
$('grant').onclick=async()=>{
  if(await chrome.permissions.request(access)){ $('grant').hidden=true;await start(); }
};
$('retry').onclick=()=>start(true);
chrome.permissions.contains(access).then(ok=>{
  if(ok)return start();
  $('status').textContent='브라우저에서 여러 탭의 상품 사진을 캡처하려면 최초 한 번 권한을 허용해 주세요.';
  $('grant').hidden=false;
});
