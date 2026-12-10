const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const source=Number(params.get('source')), windowId=Number(params.get('window'));
const initialURL=params.get('url');
$('receipts').href='receipts.html?'+params;
const saved=[];
let base='네이버_주문내역';
let lastShot=0;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

function allowed(url) {
  const parsed=new URL(url);
  return parsed.protocol==='https:' && (parsed.hostname==='naver.com' || parsed.hostname.endsWith('.naver.com'));
}
let frameId=0;
async function execute(details) {
  const [response]=await chrome.scripting.executeScript({target:{tabId:source,frameIds:[frameId]},...details});
  return response.result;
}
async function confirmSource() {
  const [tab]=await chrome.tabs.query({windowId,active:true});
  if (tab?.id!==source || tab.url!==initialURL) {
    throw Error('캡처가 중단됐습니다. 원래 네이버 탭에서 확장프로그램 버튼을 다시 눌러주세요.');
  }
}
async function updatePage(attempt,index,part,x,y) {
  return execute({args:[attempt,index,part,x,y],func:async(token,i,section,left,top)=>{
    const state=globalThis.__naverOrderCropCapture;
    if(state?.attempt!==token) throw Error('주문 페이지가 바뀌었습니다.');
    if(left!==null) {
      window.scrollTo({left,top,behavior:'instant'});
      await new Promise(resolve=>setTimeout(resolve,230));
      state.hideOverlays(i,section);
      await new Promise(resolve=>requestAnimationFrame(resolve));
    }
    return {rect:state.measure(i,section),x:scrollX,y:scrollY,width:innerWidth,height:innerHeight};
  }});
}
async function viewport(attempt,index,part,x,y) {
  const page=await updatePage(attempt,index,part,x,y);
  await delay(Math.max(0,550-(Date.now()-lastShot)));
  await confirmSource();
  const screenshot=await chrome.tabs.captureVisibleTab(windowId,{format:'png'});
  lastShot=Date.now();
  await confirmSource();
  const after=await updatePage(attempt,index,part,null,null);
  if(after.x!==page.x || after.y!==page.y || after.width!==page.width || after.height!==page.height ||
      !page.rect || !after.rect || Object.keys(page.rect).some(key=>after.rect[key]!==page.rect[key])) {
    throw Error('캡처 중 페이지 위치가 바뀌었습니다. 주문내역 로딩이 끝나면 다시 실행하세요.');
  }
  const bitmap=await createImageBitmap(await (await fetch(screenshot)).blob());
  return {...page,bitmap,scaleX:bitmap.width/page.width,scaleY:bitmap.height/page.height};
}
function nameFor(index) { return base+'_'+String(index+1).padStart(2,'0')+'.png'; }
async function captureSection(attempt,index,part,cache) {
  const first=await updatePage(attempt,index,part,null,null);
  let rect=first.rect;
  if(!rect) return null;
  let nextY=rect.y;
  let canvas, context, scaleX, scaleY;
  for(let tile=0;nextY<rect.bottom;tile++) {
    if(tile>=30) throw Error('주문 한 개가 너무 길어 캡처할 수 없습니다.');
    const cached=cache.view;
    const fits=cached && rect.x>=cached.x && rect.right<=cached.x+cached.width &&
      nextY>=cached.y && rect.bottom<=cached.y+cached.height;
    if(!fits) {
      cached?.bitmap.close();
      cache.view=null;
      cache.view=await viewport(attempt,index,part,Math.max(0,rect.x-8),Math.max(0,nextY-12));
    }
    const view=cache.view;
    if(!canvas) {
      rect= fits ? rect : view.rect;
      nextY=rect.y;
      scaleX=view.scaleX; scaleY=view.scaleY;
      const width=Math.round((rect.right-rect.x)*scaleX);
      const height=Math.round((rect.bottom-rect.y)*scaleY);
      if(width<1 || height<1 || width*height>40000000 || height>30000) throw Error('주문 이미지 크기가 너무 큽니다.');
      canvas=document.createElement('canvas'); canvas.width=width; canvas.height=height;
      context=canvas.getContext('2d');
    } else if (Object.keys(rect).some(key=>rect[key]!==view.rect[key]) || scaleX!==view.scaleX || scaleY!==view.scaleY) {
      throw Error('캡처 중 주문 위치가 바뀌었습니다. 페이지 로딩이 끝나면 다시 실행하세요.');
    }
    const viewBottom=view.y+view.height;
    const end=rect.bottom<=viewBottom ? rect.bottom : viewBottom-2;
    if(rect.x<view.x || rect.right>view.x+view.width || nextY<view.y || end<=nextY) {
      throw Error('주문 영역을 화면에 담을 수 없습니다. 브라우저 창을 넓히거나 확대 비율을 줄여주세요.');
    }
    const destY=Math.round((nextY-rect.y)*scaleY);
    const destHeight=Math.round((end-rect.y)*scaleY)-destY;
    context.drawImage(view.bitmap,(rect.x-view.x)*scaleX,(nextY-view.y)*scaleY,
      (rect.right-rect.x)*scaleX,(end-nextY)*scaleY,0,destY,canvas.width,destHeight);
    nextY=end;
  }
  return {canvas,cssWidth:rect.right-rect.x};
}
async function captureItem(attempt,index,count,cache) {
  const sections=[];
  for(let part=0;part<count;part++){
    const shot=await captureSection(attempt,index,part,cache);
    if(shot) sections.push(shot);
    else if(part===1) throw Error('상품 영역을 찾지 못했습니다.');
  }
  const width=Math.max(...sections.map(({canvas})=>canvas.width));
  const height=sections.reduce((sum,{canvas})=>sum+canvas.height,0);
  if(width*height>40000000 || height>30000) throw Error('합친 이미지가 너무 큽니다.');
  const canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);
  let y=0;
  for(const {canvas:section} of sections){
    ctx.drawImage(section,0,y);y+=section.height;
    section.width=section.height=0;
  }
  const blob=await canvasBlob(canvas,'image/png');
  return {blob,cssWidth:Math.max(...sections.map(({cssWidth})=>cssWidth)),height};
}
let manualNumber=0;
let editing=0, capturing=true;
function showImage(item) {
  const {name,height}=item;
  let url=URL.createObjectURL(item.blob);
  const li=document.createElement('li'), label=document.createElement('strong'), img=document.createElement('img'), a=document.createElement('a');
  label.textContent=name; img.src=url; img.alt=name; img.loading='lazy';
  a.href=url; a.download=name; a.className='button'; a.textContent='PNG 저장';
  const details=document.createElement('details');
  const summary=document.createElement('summary');summary.textContent='이미지 위아래 경계 수정';
  const editor=document.createElement('div');editor.className='crop-control';
  const controls=['위에서 자를 픽셀','아래에서 자를 픽셀'].map(title=>{
    const field=document.createElement('label');
    field.textContent=title;
    const input=document.createElement('input');input.type='range';input.min=0;input.max=height-1;input.value=0;
    const readout=document.createElement('output');readout.textContent='0';
    input.oninput=()=>{readout.textContent=input.value;};
    field.append(input,readout);editor.append(field);
    return {input,readout};
  });
  const apply=document.createElement('button'), reset=document.createElement('button');
  apply.textContent='경계 적용';reset.textContent='원본 복원';
  async function crop(resetCrop=false){
    if(editing || capturing) return;
    const [top,bottom]=resetCrop?[0,0]:controls.map(({input})=>Number(input.value));
    if(top+bottom>=height){$('status').textContent='위아래 경계가 겹칩니다.';return;}
    editing++;apply.disabled=reset.disabled=true;
    $('save').disabled=$('pdf').disabled=true;
    try{
      if(!top&&!bottom) item.blob=item.original;
      else{
        const bitmap=await createImageBitmap(item.original);
        try{
          const canvas=document.createElement('canvas');
          canvas.width=bitmap.width;canvas.height=height-top-bottom;
          canvas.getContext('2d').drawImage(bitmap,0,top,bitmap.width,canvas.height,0,0,bitmap.width,canvas.height);
          item.blob=await canvasBlob(canvas,'image/png');
        }finally{bitmap.close();}
      }
      if(resetCrop) for(const {input,readout} of controls){input.value=0;readout.textContent='0';}
      URL.revokeObjectURL(url);url=URL.createObjectURL(item.blob);
      img.src=url;a.href=url;
      $('status').textContent=name+' 경계를 반영했습니다.';
    }catch{$('status').textContent='이미지 경계를 수정하지 못했습니다.';}
    finally{editing--;apply.disabled=reset.disabled=false;$('save').disabled=$('pdf').disabled=false;}
  }
  apply.onclick=()=>crop();reset.onclick=()=>crop(true);
  const toolbar=document.createElement('div');toolbar.className='toolbar';toolbar.append(apply,reset);
  details.append(summary,editor,toolbar);const remove=document.createElement('button');
  remove.textContent='이미지 삭제';
  remove.onclick=()=>{
    if(editing || capturing || $('pdf').disabled || $('save').disabled)return;
    saved.splice(saved.indexOf(item),1);
    URL.revokeObjectURL(url);li.remove();
    $('save').disabled=$('pdf').disabled=!saved.length;
    $('status').textContent=name+' 삭제 · 남은 이미지 '+saved.length+'개';
  };
  li.append(label,img,a,remove,details);$('items').append(li);
}
async function saveZip(){
  $('save').disabled=true;
  try {
    const files=[];
    for(const {name,blob} of saved) files.push({name,bytes:new Uint8Array(await blob.arrayBuffer())});
    const url=URL.createObjectURL(makeZip(files));
    const a=document.createElement('a');
    a.href=url;a.download=base+'_분할.zip';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  } finally { $('save').disabled=false; }
}
$('save').onclick=()=>saveZip().catch(()=>{
  $('status').textContent='ZIP을 만들 수 없습니다. 조각별 PNG 저장을 이용하세요.';
});
const marginFields=Object.keys(defaultMargins).map(key=>[key,$('margin-'+key)]);
function readMargins(){
  const margins=Object.fromEntries(marginFields.map(([key,input])=>[key,input.valueAsNumber]));
  if(!Object.values(margins).every(v=>Number.isFinite(v)&&v>=0)||margins.left+margins.right>=210||margins.top+margins.bottom>=297)
    throw Error('A4 여백을 확인하세요. 좌우 합은 210mm 미만, 상하 합은 297mm 미만이어야 합니다.');
  return margins;
}
try{
  const stored=JSON.parse(localStorage.getItem('orderPdfMargins')||'null');
  if(stored)for(const [key,input] of marginFields)if(Number.isFinite(stored[key]))input.value=stored[key];
}catch{}
for(const [,input] of marginFields)input.onchange=()=>{
  try{localStorage.setItem('orderPdfMargins',JSON.stringify(readMargins()));}
  catch(error){$('status').textContent=error.message;}
};
$('pdf').onclick=async()=>{
  $('pdf').disabled=true;
  try {
    $('status').textContent='상품 이미지를 A4 PDF에 배치하는 중입니다.';
    const url=URL.createObjectURL(await makeImagePdf(saved.map(({blob,cssWidth})=>({blob,cssWidth})),readMargins()));
    const a=document.createElement('a');
    a.href=url;a.download=base+'.pdf';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
    $('status').textContent=saved.length+'개 상품을 한 PDF에 담았습니다.';
  } catch(error) { $('status').textContent=error.message||'PDF를 만들 수 없습니다.'; }
  finally { $('pdf').disabled=false; }
};
async function* scanSelections(){
  const seen=new Set();
  const origin=await execute({func:()=>({x:scrollX,y:scrollY})});
  let cursor=null, expected=null, scanningCart=false;
  try{
    for(let pass=0;;pass++){
      if(cursor!==null){
        await execute({args:[cursor],func:async y=>{
          window.scrollTo({top:y,behavior:'instant'});
          await new Promise(resolve=>setTimeout(resolve,320));
        }});
      }
      const result=await execute({files:['capture-page.js']});
      scanningCart=result.cart;
      expected=result.expected ?? expected;
      const indices=[];
      for(let i=0;i<result.count;i++){
        if(result.cart && seen.has(result.keys[i]))continue;
        indices.push(i);
        if(result.cart)seen.add(result.keys[i]);
      }
      yield {result,indices};
      if(!result.cart)break;
      await execute({func:()=>globalThis.__naverOrderCropCapture?.restore()});
      if(expected!==null && expected>0 && seen.size===expected)break;
      if(pass===0 && origin.y>0){cursor=0;continue;}
      if(result.y>=result.bottom-1)break;
      cursor=Math.min(result.bottom,result.y+result.step);
      if(pass>0 && cursor<=result.y)break;
      if(pass>=500)throw Error('장바구니 스크롤 범위를 초과했습니다.');
    }
    if(scanningCart && expected!==null && seen.size!==expected)
      throw Error('주문하기 표시 '+expected+'개 · 연결된 상품 '+seen.size+'개');
  }finally{
    if(scanningCart)await execute({args:[origin],func:pos=>{
      globalThis.__naverOrderCropCapture?.restore();
      window.scrollTo({left:pos.x,top:pos.y,behavior:'instant'});
    }}).catch(()=>{});
  }
}
async function run() {
  let attempt, completed=false;
  const cache={};
  try {
    if(!initialURL || !allowed(initialURL)) throw Error('네이버 주문내역이나 장바구니를 열고 확장프로그램 버튼을 눌러주세요.');
    await confirmSource();
    const cart=/cart|basket/i.test(new URL(initialURL).pathname);
    const frames=await chrome.scripting.executeScript({target:{tabId:source,allFrames:true},func:()=>({
      url:location.href,controls:document.querySelectorAll('input[type=checkbox],[role=checkbox]').length
    })});
    const targets=[{frameId:0},...frames.filter(f=>f.frameId && (!cart || f.result?.controls>0) && f.result?.url.startsWith('https://') && allowed(f.result.url))];
    const diagnostic={inspectedFrames:frames.map(f=>({frame:f.frameId,controls:f.result?.controls,eligible:targets.some(t=>t.frameId===f.frameId)})),mode:cart?'cart':'order',detected:0,captured:0,failed:[],frames:[]};
    for(const target of targets){
      frameId=0;
      if(target.frameId){
        const ready=await execute({args:[target.result.url],func:url=>{
          const matches=[...document.querySelectorAll('iframe')].filter(el=>el.src===url && el.getBoundingClientRect().width>100);
          if(matches.length!==1)return false;
          const el=matches[0],style=el.getAttribute('style');
          globalThis.__restoreCartFrame=()=>{if(style===null)el.removeAttribute('style');else el.setAttribute('style',style);delete globalThis.__restoreCartFrame;};
          for(const [k,v] of Object.entries({position:'fixed',inset:'0',width:'100vw',height:'100vh',border:'0',margin:'0',padding:'0','z-index':'2147483647'}))el.style.setProperty(k,v,'important');
          const box=el.getBoundingClientRect();
          if(Math.abs(box.left)>1 || Math.abs(box.top)>1 || Math.abs(box.width-innerWidth)>2 || Math.abs(box.height-innerHeight)>2){globalThis.__restoreCartFrame();return false;}
          return true;
        }});
        if(!ready){diagnostic.frames.push({frame:target.frameId,status:'위치 확인 실패'});continue;}
      }
      frameId=target.frameId;
      try{
        for await(const {result,indices} of scanSelections()){
          cache.view?.bitmap.close();cache.view=null;
          attempt=result.attempt;
          diagnostic.mode=(cart||result.cart)?'cart':'order';
          base=(cart || result.cart)?'네이버_장바구니':'네이버_주문내역';
          const offset=diagnostic.detected;
          diagnostic.detected+=indices.length;
          diagnostic.frames.push({frame:frameId,selected:result.count,rows:result.rows,markers:result.markers,numbers:result.numbers,checkboxes:result.checkboxes,checked:result.checked});
          $('progress').max=Math.max(1,diagnostic.detected);
          for(const [position,i] of indices.entries()){
            await confirmSource();
            const num=offset+position+1;
            if(params.has('batch') && parent.current.order.done.has('png'+num))continue;
            $('status').textContent='캡처 중 '+num+' / '+diagnostic.detected;
            try{
              const resultImage=await captureItem(attempt,i,result.sectionCount,cache);
              const item={...resultImage,name:nameFor(num-1),original:resultImage.blob};
              if(params.has('batch')){
                const url=URL.createObjectURL(item.blob);
                try{
                  const filename=params.get('batch')+'_상품'+String(num).padStart(2,'0')+'.png';
                  const id=await chrome.downloads.download({url,filename,conflictAction:'uniquify'});
                  for(;;){
                    const [file]=await chrome.downloads.search({id});
                    if(file?.state==='complete')break;
                    if(!file || file.state==='interrupted')throw Error('PNG 다운로드 중단');
                    await delay(350);
                  }
                  parent.current.order.done.add('png'+num);
                }finally{URL.revokeObjectURL(url);}
              }
              saved.push(item);showImage(item);diagnostic.captured++;
            }catch(e){
              await confirmSource();
              diagnostic.failed.push({number:num,reason:String(e.message).replace(/https?:\S+/g,'[주소]').slice(0,150)});
              cache.view?.bitmap.close();cache.view=null;
            }
            $('progress').value=num;
          }
        }
      }finally{
        if(attempt)await execute({func:()=>globalThis.__naverOrderCropCapture?.restore()}).catch(()=>{});
        attempt=null;cache.view?.bitmap.close();cache.view=null;
        frameId=0;
        if(target.frameId)await execute({func:()=>globalThis.__restoreCartFrame?.()}).catch(()=>{});
        await chrome.storage.local.set({captureDiagnostics:diagnostic});
      }
    }
    await chrome.storage.local.set({captureDiagnostics:diagnostic});
    if(!saved.length && !(params.has('batch') && diagnostic.detected && !diagnostic.failed.length))throw Error('캡처 성공 0건 · 감지 '+diagnostic.detected+'건. '+(diagnostic.mode==='cart'?(diagnostic.frames.some(f=>f.rows)?'상품 행을 찾았지만 선택된 행을 확인하지 못했습니다.':diagnostic.frames.some(f=>f.checkboxes)?'선택 컨트롤과 상품 행을 연결하지 못했습니다.':'장바구니의 선택 컨트롤을 찾지 못했습니다.'):'주문내역 목록이 모두 표시된 후 다시 실행하세요.'));
    completed=!diagnostic.failed.length && !diagnostic.frames.some(f=>f.status);
    $('status').textContent='감지 '+diagnostic.detected+'건 · 성공 '+saved.length+'건 · 실패 '+diagnostic.failed.length+'건'+(completed?'':' · 완료된 상품을 저장할 수 있습니다.');
  } catch(error) {
    $('status').textContent=(error?.message||'캡처에 실패했습니다.')+(saved.length?' 완료된 '+saved.length+'개는 저장할 수 있습니다.':'');
  } finally {
    capturing=false;
    cache.view?.bitmap.close();
    if(attempt) await execute({args:[attempt],func:token=>{
      const state=globalThis.__naverOrderCropCapture;
      if(state?.attempt===token) state.restore();
    }}).catch(()=>{});
    $('save').disabled=!saved.length;
    $('pdf').disabled=!saved.length;
    await chrome.action.setBadgeText({text:saved.length?'OK':'',tabId:source}).catch(()=>{});
    if(params.has('batch')){
      parent.current.finish(completed?'':$('status').textContent);return;
    }
    const own=await chrome.tabs.getCurrent();
    if(own?.id) {
      await chrome.runtime.sendMessage({type:'finished',source}).catch(()=>{});
      const [active]=await chrome.tabs.query({windowId,active:true});
      if(active?.id===source) await chrome.tabs.update(own.id,{active:true});
      if(completed) {
        try {
          await saveZip();
          $('status').textContent=saved.length+'개 상품을 캡처하고 ZIP 다운로드를 요청했습니다.';
        } catch {
          $('status').textContent=saved.length+'개 상품을 캡처했습니다. 전체 ZIP 또는 개별 PNG로 저장하세요.';
        }
      }
    }
  }
}
$('manual').onclick=async()=>{
  if(capturing || editing || $('manual').disabled)return;
  const button=$('manual');
  button.disabled=true;
  const own=await chrome.tabs.getCurrent();
  try{
    await chrome.tabs.update(source,{active:true});
    await confirmSource();
    const rect=await execute({func:()=>new Promise(resolve=>{
      const layer=document.createElement('div'),box=document.createElement('div');
      layer.style.cssText='position:fixed;inset:0;z-index:2147483647;cursor:crosshair;touch-action:none;color:white;background:#10203018;font:16px sans-serif';
      const hint=document.createElement('span');
      hint.textContent='클릭하면 강조된 요소 선택 · 드래그하면 자유 영역 선택 · Esc 취소';
      hint.style.cssText='background:#183949;padding:6px;pointer-events:none';
      box.style.cssText='position:fixed;border:2px solid teal;pointer-events:none';
      layer.append(hint,box);document.documentElement.append(layer);
      let start,hover;
      function target(e){
        const el=document.elementsFromPoint(e.clientX,e.clientY).find(n=>!layer.contains(n));
        if(!el)return null;
        const b=el.getBoundingClientRect(),x=Math.max(0,b.left),y=Math.max(0,b.top);
        return {x,y,w:Math.min(innerWidth,b.right)-x,h:Math.min(innerHeight,b.bottom)-y,vw:innerWidth,vh:innerHeight};
      }
      function paint(r){if(r)Object.assign(box.style,{left:r.x+'px',top:r.y+'px',width:r.w+'px',height:r.h+'px',boxSizing:'border-box',boxShadow:'0 0 0 9999px #10203066'});}
      function finish(value){layer.remove();document.removeEventListener('keydown',key,true);resolve(value);}
      function key(e){if(e.key==='Escape')finish(null);}
      document.addEventListener('keydown',key,true);
      function area(e){
        const x=Math.max(0,Math.min(innerWidth,e.clientX)),y=Math.max(0,Math.min(innerHeight,e.clientY));
        return {x:Math.min(start.x,x),y:Math.min(start.y,y),w:Math.abs(start.x-x),h:Math.abs(start.y-y),vw:innerWidth,vh:innerHeight};
      }
      layer.onpointerdown=e=>{hover=target(e);start={x:e.clientX,y:e.clientY};layer.setPointerCapture(e.pointerId);};
      layer.onpointermove=e=>{paint(start?area(e):target(e));};
      layer.onpointerup=e=>{if(start){const r=area(e);finish(Math.max(r.w,r.h)<4?hover:r);}};
      layer.onpointercancel=()=>finish(null);
    })});
    if(!rect || rect.w<4 || rect.h<4)return;
    await delay(180);await confirmSource();
    const url=await chrome.tabs.captureVisibleTab(windowId,{format:'png'});
    const img=await createImageBitmap(await (await fetch(url)).blob());
    const canvas=document.createElement('canvas'),sx=img.width/rect.vw,sy=img.height/rect.vh;
    canvas.width=Math.round(rect.w*sx);canvas.height=Math.round(rect.h*sy);
    canvas.getContext('2d').drawImage(img,-rect.x*sx,-rect.y*sy);img.close();
    const blob=await canvasBlob(canvas,'image/png');
    const item={blob,original:blob,name:'직접선택_'+(++manualNumber)+'.png',cssWidth:rect.w,height:canvas.height};
    saved.push(item);showImage(item);$('save').disabled=$('pdf').disabled=false;
    $('status').textContent='상품 영역 추가 완료 · 총 '+saved.length+'개';
  }catch(e){$('status').textContent=e.message;}
  finally{button.disabled=false;if(own?.id)await chrome.tabs.update(own.id,{active:true});}
};

const ownTab=chrome.tabs.getCurrent();
chrome.runtime.onMessage.addListener(message=>{
  if(message.selectSource===source && message.sourceURL===initialURL){
    ownTab.then(tab=>{if(tab.id===message.recipient)$('manual').click();});
  }
});
if(params.has('manual')){capturing=false;$('manual').click();}else run();
