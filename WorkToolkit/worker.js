importScripts('trace/background.js');

let openingBatch=false;
chrome.commands.onCommand.addListener(async (command,tab)=>{
  if(command==='collect-receipts'){
    if(openingBatch)return;
    openingBatch=true;
    try{
      const url=chrome.runtime.getURL('batch.html');
      const pages=(await chrome.tabs.query({})).filter(t=>(t.url || t.pendingUrl || '').split('#')[0]===url);
      if(pages.some(t=>(t.url || t.pendingUrl || '').endsWith('#running')))return;
      const waiting=pages.find(t=>!(t.url || '').endsWith('#complete'));
      if(waiting)await chrome.tabs.update(waiting.id,{active:true});
      else await chrome.tabs.create({url});
    }finally{openingBatch=false;}
    return;
  }
  if(!tab)return;
  if(command==='crop-orders'){
    if(ReceiptTrace.safeURL(tab.url)?.kind!=='naver')return;
    const params=new URLSearchParams({source:tab.id,window:tab.windowId,url:tab.url});
    await chrome.tabs.create({windowId:tab.windowId,active:false,url:chrome.runtime.getURL('result.html?'+params)});
    return;
  }
  if(command!=='select-region')return;
  const result=chrome.runtime.getURL('result.html');
  if(tab.url?.startsWith(result+'?')){
    const p=new URL(tab.url).searchParams;
    await chrome.runtime.sendMessage({selectSource:Number(p.get('source')),sourceURL:p.get('url'),recipient:tab.id});
    return;
  }
  if(ReceiptTrace.safeURL(tab.url)?.kind!=='naver')return;
  const p=new URLSearchParams({source:tab.id,window:tab.windowId,url:tab.url});
  const related=(await chrome.tabs.query({windowId:tab.windowId})).find(t=>{
    if(!t.url?.startsWith(result+'?'))return false;
    const q=new URL(t.url).searchParams;
    return q.get('source')===String(tab.id) && q.get('url')===tab.url;
  });
  if(related){
    await chrome.runtime.sendMessage({selectSource:tab.id,sourceURL:tab.url,recipient:related.id});
  }else{
    p.set('manual','1');
    await chrome.tabs.create({url:result+'?'+p,windowId:tab.windowId,active:false});
  }
});

chrome.downloads.onDeterminingFilename.addListener((file,suggest)=>{
  chrome.storage.session.get('receiptFilename').then(({receiptFilename:job})=>{
    const fromReceipt=job && (file.referrer===job.href || file.url===job.href);
    const fromPay=/^(blob:)?https:\/\/([\w-]+\.)*pay\.naver\.com\//i.test(file.url) &&
      (!file.referrer || file.referrer==='https://pay.naver.com/');
    if(job && Date.now()-job.started<65000 && (fromReceipt || fromPay) && (/pdf/i.test(file.mime)||/\.pdf$/i.test(file.filename))){
      suggest({filename:job.name,conflictAction:'uniquify'});
    }else suggest();
  },()=>suggest());
  return true;
});
