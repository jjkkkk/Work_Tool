function currentReceiptLinks() {
  const links=new Set();
  for(const anchor of document.querySelectorAll('a[href]')){
    const url=new URL(anchor.href,location.href);
    if(url.origin!==location.origin || url.protocol!=='https:') continue;
    const label=[anchor.textContent,anchor.title,anchor.getAttribute('aria-label'),anchor.download].join(' ').replace(/\s/g,'');
    const receipt=/영수증|매출전표|receipt/i.test(label+url.pathname);
    const file=/\.pdf(?:$|[?#])|format=pdf|type=pdf/i.test(url.href) || /\.pdf$/i.test(anchor.download);
    const download=anchor.hasAttribute('download') || /영수증다운로드|매출전표다운로드/.test(label);
    if(receipt && (file || download) && anchor.getClientRects().length) links.add(url.href.split('#')[0]);
  }
  // A directly embedded receipt PDF does not always have a download anchor.
  if(/receipt|영수증|매출전표/i.test(location.pathname+' '+document.title)){
    for(const element of document.querySelectorAll('embed[src],object[data],iframe[src]')){
      const url=new URL(element.src||element.data,location.href);
      if(url.origin===location.origin && /\.pdf$/i.test(url.pathname)) links.add(url.href.split('#')[0]);
    }
  }
  return [...links];
}
async function fetchReceiptFromPage(address){
  const url=new URL(address);
  if(url.origin!==location.origin) return {error:'다른 사이트의 파일입니다.'};
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),20000);
  try{
    const response=await fetch(url,{credentials:'same-origin',redirect:'error',signal:controller.signal});
    if(!response.ok) return {error:'파일을 열 수 없습니다.'};
    const limit=25*1024*1024;
    if(Number(response.headers.get('content-length'))>limit) return {error:'25MB를 초과합니다.'};
    const reader=response.body.getReader();
    const chunks=[];
    let size=0;
    while(true){
      const {value,done}=await reader.read();
      if(done) break;
      size+=value.length;
      if(size>limit){await reader.cancel();return {error:'25MB를 초과합니다.'};}
      chunks.push(value);
    }
    const bytes=new Uint8Array(size);
    let offset=0;
    for(const block of chunks){bytes.set(block,offset);offset+=block.length;}
    if(new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-') return {error:'링크가 PDF 파일을 반환하지 않았습니다.'};
    const parts=[];
    for(let i=0;i<bytes.length;i+=16384) parts.push(String.fromCharCode(...bytes.subarray(i,i+16384)));
    return {base64:btoa(parts.join(''))};
  }catch{return {error:'영수증 PDF를 가져오지 못했습니다.'};}
  finally{clearTimeout(timer);}
}
