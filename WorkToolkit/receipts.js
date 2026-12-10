const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const source=Number(params.get('source'));
const sourceURL=params.get('url');
function isNaverURL(value){
  if(!value) return false;
  try{
    const url=new URL(value);
    return url.protocol==='https:' && (url.hostname==='naver.com' || url.hostname.endsWith('.naver.com'));
  }catch{return false;}
}
const documents=[];
const seen=new Set();
let busy=false;
let candidates=[];
let menuTabId;
function download(blob,name){
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function render(){
  $('collect').disabled=busy || !source || !isNaverURL(sourceURL);
  $('auto').disabled=$('single').disabled=$('collect').disabled;
  $('files').disabled=busy;
  $('find').disabled=busy || !source || !isNaverURL(sourceURL);
  $('retry').disabled=busy || !candidates.some(item=>item.state==='failed');
  $('merge').disabled=busy || !documents.length;
  $('documents').replaceChildren(...documents.map((doc,index)=>{
    const item=document.createElement('li'), label=document.createElement('strong');
    label.textContent=doc.name+' · '+doc.pdf.getPageCount()+'쪽';
    const controls=document.createElement('div');
    controls.className='toolbar';
    if(doc.adjusted){
      const save=document.createElement('button');
      save.textContent='크기 보정 PDF 저장';
      save.onclick=async()=>download(new Blob([await doc.pdf.save()],{type:'application/pdf'}),'통합영수증_크기보정.pdf');
      controls.append(save);
    }
    for(const [title,offset] of [['위로',-1],['아래로',1],['제거',0]]){
      const button=document.createElement('button');
      button.textContent=title;
      button.disabled=busy || (offset!==0 && !documents[index+offset]);
      button.onclick=()=>{
        if(offset) [documents[index],documents[index+offset]]=[documents[index+offset],documents[index]];
        else{
          documents.splice(index,1);
          if(doc.address) seen.delete(doc.address);
        }
        render();
      };
      controls.append(button);
    }
    item.append(label,controls);return item;
  }));
}
async function addPdf(name,bytes,address){
  const pdf=await PDFLib.PDFDocument.load(bytes);
  if(!pdf.getPageCount()) throw Error('빈 PDF');
  const adjusted=/통합|일괄/.test(name)?await fitIntegratedReceipt(pdf):pdf;
  documents.push({name,pdf:adjusted,address,adjusted:adjusted!==pdf});
  if(address) seen.add(address);
}
async function onTab(tabId,func,{args=[],world='ISOLATED'}={}){
  const [result]=await chrome.scripting.executeScript({target:{tabId},func,args,world});
  return result?.result;
}
async function execute(func,args=[]){
  const tab=await chrome.tabs.get(source);
  if(tab.url!==sourceURL) throw Error('네이버 화면이 바뀌었습니다. 조회 결과에서 확장 아이콘을 다시 눌러주세요.');
  return onTab(source,func,{args});
}
$('collect').onclick=async()=>{
  busy=true;render();
  try{
    $('status').textContent='현재 화면의 PDF 링크를 확인하는 중입니다.';
    const links=(await execute(currentReceiptLinks)).filter(address=>!seen.has(address));
    let added=0,failed=0;
    for(const [index,address] of links.entries()){
      $('status').textContent='영수증 가져오는 중 '+(index+1)+' / '+links.length;
      try{
        const result=await execute(fetchReceiptFromPage,[address]);
        if(!result.base64) throw Error(result.error);
        const bytes=Uint8Array.from(atob(result.base64),c=>c.charCodeAt(0));
        await addPdf('네이버_영수증_'+String(documents.length+1).padStart(2,'0')+'.pdf',bytes,address);
        added++;
      }catch{failed++;}
    }
    $('status').textContent=links.length
      ? added+'건을 추가했습니다.'+(failed?' '+failed+'건은 네이버에서 PDF로 저장한 뒤 추가하세요.':'')
      : '새로 가져올 영수증 PDF 링크가 없습니다. 네이버에서 일괄 출력해 PDF로 저장한 뒤 추가할 수 있습니다.';
  }catch(error){$('status').textContent=error.message;}
  finally{busy=false;render();}
};
$('files').onchange=async()=>{
  busy=true;render();
  let added=0;const failures=[];
  try{
    for(const file of $('files').files){
      try{await addPdf(file.name,await file.arrayBuffer());added++;}
      catch{failures.push(file.name);}
    }
    $('status').textContent=added+'개 파일을 추가했습니다.'+(failures.length?' 열 수 없는 파일 '+failures.join(', '):'');
  }finally{$('files').value='';busy=false;render();}
};
$('merge').onclick=async()=>{
  busy=true;render();
  try{
    const merged=await PDFLib.PDFDocument.create();
    for(const {pdf} of documents){
      for(const page of await merged.copyPages(pdf,pdf.getPageIndices())) merged.addPage(page);
    }
    let page=1;
    const pages=documents.map(doc=>{
      const first=page;
      page+=doc.pdf.getPageCount();
      return {receipt:candidates.find(item=>item.href===doc.address)?.label || '추가 PDF',first,last:page-1};
    });
    download(new Blob([await merged.save()],{type:'application/pdf'}),'네이버_영수증_합본.pdf');
    report.pages=pages; await persist();
    $('status').textContent=documents.length+'개 파일을 '+merged.getPageCount()+'쪽 PDF로 합쳤습니다.';
  }catch{$('status').textContent='영수증을 합치지 못했습니다.';}
  finally{busy=false;render();}
};
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function readReceiptDetail(id,href){
  for(let i=0;i<25;i++){
    const tab=await chrome.tabs.get(id);
    if(tab.url===href && tab.status==='complete'){
      const ready=await onTab(id,()=>[...document.querySelectorAll('button,a,[role=button]')].some(el=>
        (el.textContent||'').replace(/\s/g,'')==='PDF로저장' && el.getClientRects().length && !el.disabled)).catch(()=>false);
      if(ready)return onTab(id,collectReceiptPdf,{world:'MAIN'});
    }
    await sleep(350);
  }
  return {error:'영수증 상세 화면을 불러오지 못했습니다.'};
}
const names={integrated:'통합',card:'개별',purchase:'구매',unknown:'종류 확인 필요'};
const report={version:chrome.runtime.getManifest().version,started:new Date().toISOString(),events:[],pages:[]};
function persist(){
  report.items=candidates.map(({label,state})=>({label,state}));
  return chrome.storage.local.set({receiptReport:report});
}
async function record(stage,item,error){
  report.events.push({time:new Date().toISOString(),receipt:item?.label,stage,error});
  await persist();
}
function counts(){
  const summary=['integrated','card'].map(kind=>{
    const rows=candidates.filter(item=>item.kind===kind);
    return names[kind]+' '+rows.filter(item=>item.state==='saved').length+'/'+rows.length;
  });
  for(const kind of ['purchase','unknown']){
    summary.push(names[kind]+' '+candidates.filter(item=>item.kind===kind).length+'건'+(kind==='purchase'?' 제외':''));
  }
  $('counts').textContent=summary.join(' · ')+' (현재 목록 기준 · 전체 건수 확인 불가)';
}
async function discover(){
  const tab=await chrome.tabs.get(source);
  if(tab.url!==sourceURL)throw Error('주문 화면 변경');
  async function scan(){
    const tabs=[tab,...(await chrome.tabs.query({})).filter(t=>t.openerTabId===source)];
    for(const t of tabs){
      const rows=await onTab(t.id,inspectReceiptMenu).catch(()=>[]);
      if(rows?.length){menuTabId=t.id;return rows;}
    }
  }
  let rows=await scan();
  if(rows)return rows;
  if(!await onTab(source,openReceiptMenu))throw Error('영수증 목록 버튼을 찾지 못했습니다.');
  for(let i=0;i<25;i++){
    await sleep(350);
    rows=await scan();
    if(rows)return rows;
  }
  throw Error('영수증 목록 열기 시간 초과');
}
function showStep(item,state,detail){
  item.state=state;
  item.detail=detail;
  $('status').textContent=item.label+' · '+detail;
  counts();
  $('liveRows').replaceChildren(...candidates.filter(i=>i.detail).map(i=>{
    const row=document.createElement('li');
    row.dataset.state=i.state;
    row.textContent=i.label+' · '+i.detail;
    return row;
  }));
}
async function saveReceipt(item){
  let tab,stage='상세 화면 열기';
  let closeAfterSave=item.kind!=='integrated';
  try{
    showStep(item,'active',stage);
    if(item.kind==='integrated'){
      if(sourceURL===item.href){
        tab=await chrome.tabs.update(source,{active:true});
      }else{
        const before=new Set((await chrome.tabs.query({})).map(t=>t.id));
        await chrome.tabs.update(menuTabId,{active:true});
        const clicked=await onTab(menuTabId,href=>{
          const link=[...document.querySelectorAll('a[href]')].find(a=>a.href===href && a.getClientRects().length);
          if(!link)return false;
          link.click();
          return true;
        },{args:[item.href]});
        if(!clicked)throw Error('통합영수증 링크를 찾지 못했습니다.');
        for(let i=0;i<50 && !tab;i++){
          const opened=(await chrome.tabs.query({})).filter(t=>t.url===item.href &&
            (t.openerTabId===menuTabId || t.id===menuTabId || !before.has(t.id)));
          if(opened.length===1)tab=opened[0];
          if(!tab)await sleep(200);
        }
        if(!tab)throw Error('네이버에서 연 통합영수증 창을 확인하지 못했습니다.');
        closeAfterSave=!before.has(tab.id);
      }
    }else{
      tab=await chrome.tabs.create({url:item.href,active:true});
    }
    stage='네이버 PDF 저장 버튼 찾기';
    showStep(item,'active',stage);
    let clicked=false;
    const started=new Date().toISOString();
    if(params.has('batch'))await chrome.storage.session.set({receiptFilename:{
      href:item.href,name:params.get('batch')+'_'+item.label.replaceAll(' ','_')+'.pdf',started:Date.now()
    }});
    for(let i=0;i<40 && !clicked;i++){
      const info=await chrome.tabs.get(tab.id);
      if(info.status==='complete' && info.url===item.href && info.active){
        clicked=await onTab(tab.id,()=>{
          if(document.visibilityState!=='visible')return false;
          const button=[...document.querySelectorAll('button,a,[role=button]')].find(el=>
            el.getClientRects().length && !el.disabled && /^(PDF로저장|PDF저장|PDF다운로드)$/i.test(el.textContent.replace(/\s/g,'')));
          if(!button)return false;
          button.click();
          return true;
        }).catch(()=>false);
      }
      if(!clicked)await sleep(300);
    }
    if(!clicked)throw Error('PDF 저장 버튼을 찾지 못했습니다.');
    stage='네이버 저장 버튼 클릭 · 브라우저 다운로드 확인 중';
    showStep(item,'active',stage);
    await record('네이버 저장 버튼 클릭',item);
    let observed=false;
    let otherDownloads=false;
    for(let i=0;i<90;i++){
      const recent=await chrome.downloads.search({startedAfter:started});
      const matching=recent.filter(d=>{
        const fromReceipt=d.referrer===item.href || d.url===item.href;
        const fromNaver=[d.url,d.finalUrl].some(url=>url && /^(blob:)?https:\/\/([\w-]+\.)*pay\.naver\.com\//i.test(url));
        return (fromReceipt || (fromNaver && (!d.referrer || d.referrer==='https://pay.naver.com/'))) && (/pdf/i.test(d.mime)||/\.pdf$/i.test(d.filename));
      });
      if(matching.length>1)throw Error('동시에 시작한 PDF가 여러 건이라 확인할 수 없습니다.');
      const entry=matching[0];
      observed ||= Boolean(entry);
      otherDownloads ||= recent.length>0;
      if(entry?.state==='interrupted')throw Error('다운로드 중단 · '+(entry.error||'원인 미확인'));
      if(entry?.state==='complete'){
        showStep(item,'saved','성공 · PDF 다운로드 완료');
        await record('저장 완료',item);
        return;
      }
      if(entry && item.detail!=='파일 다운로드 중')showStep(item,'active','파일 다운로드 중');
      await sleep(500);
    }
    throw Error(observed?'다운로드가 시작됐지만 완료 대기 시간이 지났습니다.':otherDownloads?'새 다운로드와 이 영수증을 연결하지 못했습니다.':'저장 버튼 클릭 후 새 브라우저 다운로드 기록이 없습니다.');
  }catch(error){
    const reason=String(error.message).replace(/https?:\S+/g,'[주소]').slice(0,160);
    showStep(item,'failed','확인 실패 · '+reason);
    await record(stage,item,reason);
  }finally{
    if(params.has('batch'))await chrome.storage.session.remove('receiptFilename');
    if(tab && closeAfterSave && item.state==='saved')await chrome.tabs.remove(tab.id).catch(()=>{});
  }
}
function readSellerNumber(){
  const root=document.querySelector('main,[role=main]') || document.body;
  const text=root.innerText.normalize('NFKC');
  const sections=text.split(/(?:판매자|공급자)\s*(?:정보|내역)/);
  if(sections.length<2)return '';
  const ids=new Set();
  for(const section of sections.slice(1)){
    const seller=section.split(/가맹점\s*(?:정보|내역)|결제\s*정보|고객센터|(?:^|\n)\s*금액\s*(?:\n|$)/)[0];
    const matches=[...seller.matchAll(/사업자\s*등록\s*번호[\s:：]*(\d{3})[\s‐‑–-]*(\d{2})[\s‐‑–-]*(\d{5})(?!\d)/g)];
    if(!matches.length)return '';
    for(const match of matches)ids.add(match.slice(1).join(''));
  }
  return ids.size===1?[...ids][0]:'';
}
async function sellerNumber(item){
  const tab=await chrome.tabs.create({url:item.href,active:false});
  try{
    for(let i=0;i<25;i++){
      const current=await chrome.tabs.get(tab.id);
      if(current.status==='complete' && current.url===item.href){
        const number=await onTab(tab.id,readSellerNumber);
        if(number)return number;
      }
      await sleep(200);
    }
  }catch{return '';}finally{await chrome.tabs.remove(tab.id).catch(()=>{});}
  return '';
}
async function automaticKind(){
  const cards=candidates.filter(i=>i.kind==='card');
  const integrated=candidates.filter(i=>i.kind==='integrated');
  if(integrated.length!==1)return 'card';
  if(!cards.length)throw Error('사업자별 영수증 목록이 필요합니다. 주문상세에서 자동 받기를 실행하세요.');
  let first;
  for(const item of cards){
    $('status').textContent=item.label+' 사업자등록번호 확인 중';
    const id=await sellerNumber(item);
    if(!id || (first && first!==id))return 'card';
    first=id;
  }
  return 'integrated';
}
async function run(retry,single=false){
  if(busy)return;
  busy=true;render();
  try{
    if(!retry){
      $('status').textContent='영수증 목록 확인 중';
      const direct=new URL(sourceURL);
      const rows=direct.hostname==='pay.naver.com' && /\/card\/?$/.test(direct.pathname)
        ? [{kind:direct.pathname.includes('/integrated/')?'integrated':'card',href:sourceURL}]
        : await discover();
      const previous=new Map(candidates.map(item=>[item.href,item]));
      const numbers={};
      candidates=rows.map(({kind,href})=>{
        numbers[kind]=(numbers[kind]||0)+1;
        return previous.get(href)||{kind,href,label:names[kind]+' 영수증 '+numbers[kind],state:['card','integrated'].includes(kind)?'pending':'excluded'};
      });
      await record(single?'1건 다운로드 목록 확인':'전체 다운로드 목록 확인');
    }
    counts();
    let queue=candidates.filter(i=>i.state==='failed'||(!retry && i.state==='pending'));
    if(!retry){
      const kind=single==='auto'?await automaticKind():single?'integrated':'card';
      queue=queue.filter(item=>item.kind===kind);
    }
    if(params.has('batch')){
      if(!queue.length)throw Error('다운로드할 카드영수증을 찾지 못했습니다.');
      queue=queue.filter(item=>!parent.current.order.done.has(item.href));
    }
    for(const item of queue){
      $('status').textContent=item.label+' 처리 중';
      await saveReceipt(item);
      if(params.has('batch') && item.state==='saved')parent.current.order.done.add(item.href);
      
    }
    const successes=queue.filter(i=>i.state==='saved').length;
    $('status').textContent=queue.length?'결과 · 성공 '+successes+'건 / 확인 실패 '+queue.filter(i=>i.state==='failed').length+'건 · 대기 '+queue.filter(i=>i.state==='pending').length+'건':'새로 받을 영수증이 없습니다.';
    if(params.has('batch') && queue.some(i=>i.state!=='saved'))throw Error('일부 영수증 저장 실패');
    return true;
  }catch(e){
    $('status').textContent='전체 건수 확인 불가 · '+e.message;
    await record('목록 확인 실패',null,String(e.message).replace(/https?:\S+/g,'[주소]').slice(0,160));
  }finally{busy=false;render();}
}
$('auto').onclick=()=>run(false,'auto');
$('single').onclick=()=>run(false,true);
$('find').onclick=()=>run(false);
$('retry').onclick=()=>run(true);
render();

if(source && isNaverURL(sourceURL)){
  run(false,'auto').then(ok=>{
    if(params.has('batch'))parent.current.finish(ok?'':$('status').textContent);
  }).catch(error=>{if(params.has('batch'))parent.current.finish(error.message);});
}
