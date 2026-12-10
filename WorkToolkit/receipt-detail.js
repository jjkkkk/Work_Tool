// These functions are injected into the currently authorized Naver receipt tabs.
function inspectReceiptMenu(){
  if(location.hostname!=='pay.naver.com')return [];
  const out=[], seen=new Set();
  for(const a of document.querySelectorAll('a[href]')){
    const href=new URL(a.href,location.href);
    if(href.origin!==location.origin || !a.getClientRects().length || seen.has(href.href))continue;
    const text=(a.textContent||'').replace(/\s/g,'');
    const path=href.pathname.replace(/\/$/,'');
    let kind;
    if(/\/integrated\/card$/i.test(path) && /카드영수증/.test(text)) kind='integrated';
    else if(/\/card$/i.test(path) && /카드영수증/.test(text)) kind='card';
    else if(/\/purchase$/i.test(path) && /구매영수증/.test(text)) kind='purchase';
    if(!kind && /영수증|매출전표/.test(text) && text!=='영수증')kind='unknown';
    if(!kind)continue;
    seen.add(href.href);
    out.push({kind,href:href.href});
  }
  return out;
}
function openReceiptMenu(){
  const controls=[...document.querySelectorAll('button,a,[role=button]')].filter(el=>
    (el.textContent||'').replace(/\s/g,'')==='영수증' && el.getClientRects().length && !el.disabled);
  if(controls.length!==1)return false;
  controls[0].click();
  return true;
}
async function collectReceiptPdf(){
  if(location.hostname!=='pay.naver.com' || !/\/(?:card|purchase)\/?$/i.test(location.pathname))return {error:'지원되는 영수증 상세 화면이 아닙니다.'};
  const control=[...document.querySelectorAll('button,a,[role=button]')].find(el=>
    (el.textContent||'').replace(/\s/g,'')==='PDF로저장' && el.getClientRects().length && !el.disabled);
  if(!control)return {error:'PDF로 저장 버튼을 찾지 못했습니다.'};
  const originalClick=HTMLAnchorElement.prototype.click;
  const originalBlob=URL.createObjectURL;
  const pdfBlobs=new Map();
  let settle, fail;
  const result=new Promise((resolve,reject)=>{settle=resolve;fail=reject;});
  const timer=setTimeout(()=>fail(Error('저장 버튼에서 PDF 파일을 확인하지 못했습니다.')),10000);
  let capturing=false;
  async function capture(blob){
    if(capturing)return;
    capturing=true;
    try{
      if(blob.size>25*1024*1024)throw Error('영수증 한 건이 25MB를 초과합니다.');
      const bytes=new Uint8Array(await blob.arrayBuffer());
      if(new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-')throw Error('저장 결과가 PDF 형식이 아닙니다.');
      const parts=[];
      for(let i=0;i<bytes.length;i+=16384)parts.push(String.fromCharCode(...bytes.subarray(i,i+16384)));
      settle({base64:btoa(parts.join(''))});
    }catch(error){fail(error);}
  }
  const intercept=anchor=>{
    const href=anchor.href;
    if(!href || href===location.href)return false;
    const blob=pdfBlobs.get(href);
    if(blob && (/application\/pdf/i.test(blob.type) || /\.pdf$/i.test(anchor.download))){
      capture(blob);
      return true;
    }
    const url=new URL(href,location.href);
    if(!(anchor.hasAttribute('download') || anchor===control))return false;
    if(url.protocol==='blob:' && anchor.download.toLowerCase().endsWith('.pdf')){
      fetch(href).then(response=>response.blob()).then(capture).catch(fail);
      return true;
    }
    if(url.protocol==='data:' && /^data:application\/pdf[;,]/i.test(href)){
      fetch(href).then(response=>response.blob()).then(capture).catch(fail);
      return true;
    }
    if(url.origin===location.origin && /\.pdf$/i.test(url.pathname)){
      fetch(url,{credentials:'same-origin',redirect:'error'}).then(response=>{
        if(!response.ok)throw Error('네이버 PDF 다운로드 응답을 열 수 없습니다.');
        return response.blob();
      }).then(capture).catch(fail);
      return true;
    }
    return false;
  };
  function wrappedBlob(blob){
    const url=Reflect.apply(originalBlob,URL,[blob]);
    if(blob instanceof Blob && blob.size<=25*1024*1024){
      pdfBlobs.set(url,blob);
      if(/application\/pdf/i.test(blob.type)) capture(blob);
    }
    return url;
  }
  function wrappedClick(){
    if(!intercept(this))return Reflect.apply(originalClick,this,[]);
  }
  function onClick(event){
    const anchor=event.target instanceof Element ? event.target.closest('a[href]') : null;
    if(anchor && intercept(anchor))event.preventDefault();
  }
  try{
    HTMLAnchorElement.prototype.click=wrappedClick;
    URL.createObjectURL=wrappedBlob;
    document.addEventListener('click',onClick,true);
    control.click();
    return await result;
  }catch(error){return {error:error.message};}
  finally{
    clearTimeout(timer);
    if(HTMLAnchorElement.prototype.click===wrappedClick)HTMLAnchorElement.prototype.click=originalClick;
    if(URL.createObjectURL===wrappedBlob)URL.createObjectURL=originalBlob;
    document.removeEventListener('click',onClick,true);
  }
}
