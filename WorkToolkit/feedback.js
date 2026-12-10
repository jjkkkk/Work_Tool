const features=[
  ['auto','네이버 주문 구간 자동 감지',true],
  ['capture','버튼 한 번으로 주문별 화면 캡처',true],
  ['preview','주문별 이미지 미리보기',true],
  ['png','조각별 PNG 저장',true],
  ['zip','전체 ZIP 저장',true],
  ['filename','파일명에 순서 번호 붙이기',true],
  ['edit','이미지 위아래 경계 수정',true],
  ['pages','여러 페이지 자동 처리'],
  ['pdf','전체 상품을 한 PDF로 저장',true],
  ['cart','장바구니에서 체크된 상품만 캡처',true],
  ['store','매장 정보와 주문 버튼 포함',true],
  ['receipts','네이버 영수증 PDF 수집·병합',true],
  ['page_feedback','PDF 첨부 및 페이지별 피드백',true]
];
const choices=[['','미평가'],['on','켜기'],['off','끄기'],['hold','보류'],['remove','삭제']];
const rows=document.getElementById('rows');
const exportButton=document.getElementById('export');
exportButton.disabled=true;
async function init(){
  const {feedback={}}=await chrome.storage.local.get('feedback');
  const controls=features.map(([id,label,implemented])=>{
    const row=document.createElement('div'); row.className='feedback-row';
    const name=document.createElement('label'); name.htmlFor='feature-'+id;
    name.textContent=label+(implemented?'':' (제안)');
    const select=document.createElement('select'); select.id=name.htmlFor;
    for(const [value,title] of choices) select.add(new Option(title,value));
    select.value=feedback[id]?.decision||'';
    const note=document.createElement('textarea');note.rows=1;note.placeholder='메모 (선택)';
    note.setAttribute('aria-label',label+' 메모');note.value=feedback[id]?.note||'';
    function persist(){
      feedback[id]={decision:select.value,note:note.value};
      chrome.storage.local.set({feedback});
    }
    select.onchange=persist;note.oninput=persist;
    row.append(name,select,note);rows.append(row);
    return {id,label,implemented:Boolean(implemented),select,note};
  });
  exportButton.disabled=false;
  function makeFeedback(){
    return {app:'네이버 주문 자르기',version:chrome.runtime.getManifest().version,features:controls.map(({id,label,implemented,select,note})=>({
      id,label,implemented,decision:select.value||null,decisionLabel:select.selectedOptions[0].textContent,note:note.value
    })),pdfFeedback:{
      missingNote:document.getElementById('missingNote').value,
      documents:attached.map(doc=>({archiveName:doc.archiveName,originalName:doc.file.name,role:doc.role.value,
        numberOfPages:doc.count,pages:doc.pages.filter(page=>page.decision.value || page.note.value).map(page=>({
          page:page.number,decision:page.decision.value||null,label:page.decision.selectedOptions[0].textContent,note:page.note.value
        }))}))
    }};
  }
  const json=async()=>JSON.stringify({...makeFeedback(),receiptDiagnostics:(await chrome.storage.local.get('receiptReport')).receiptReport || null},null,2);
  exportButton.onclick=async()=>download(new Blob([await json()],{type:'application/json'}),'네이버주문자르기_피드백.json');
  const packageButton=document.getElementById('exportPackage');
  packageButton.onclick=async()=>{
    packageButton.disabled=true;
    const status=document.getElementById('feedbackStatus');
    try{
      const snapshot=[...attached];
      const files=[{name:'네이버주문자르기_피드백.json',bytes:new TextEncoder().encode(await json())}];
      for(const doc of snapshot) files.push({name:doc.archiveName,bytes:new Uint8Array(await doc.file.arrayBuffer())});
      download(makeZip(files),'네이버주문자르기_PDF_피드백.zip');
      status.textContent='ZIP을 저장했습니다. 보내기 전에 첨부한 PDF를 확인하세요.';
    } catch{status.textContent='ZIP을 만들지 못했습니다. PDF 파일 크기를 확인하세요.';}
    finally{packageButton.disabled=!attached.length;}
  };
}
const attached=[];
let nextId=0;
function download(blob,name){
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function choice(options,title){
  const select=document.createElement('select');
  select.setAttribute('aria-label',title);
  for(const [value,label] of options) select.add(new Option(label,value));
  return select;
}
const input=document.getElementById('feedbackFiles');
input.onchange=async()=>{
  input.disabled=true;
  const status=document.getElementById('feedbackStatus');
  const failures=[];
  try{
    for(const file of input.files){
      try{
        const pdf=await PDFLib.PDFDocument.load(await file.arrayBuffer());
        const count=pdf.getPageCount();
        if(!count) throw Error('빈 PDF');
        addFeedbackDocument(file,count);
      }catch{failures.push(file.name);}
    }
    status.textContent=attached.length+'개 PDF가 첨부됐습니다.'+(failures.length?' 열 수 없는 PDF '+failures.join(', '):'');
  }finally{input.value='';input.disabled=false;}
};
function addFeedbackDocument(file,count){
  const archiveName='첨부_'+String(++nextId).padStart(2,'0')+'.pdf';
  const url=URL.createObjectURL(file);
  const section=document.createElement('details');section.open=true;
  const summary=document.createElement('summary');summary.textContent=file.name+' · '+count+'쪽';
  const toolbar=document.createElement('div');toolbar.className='toolbar';
  const role=choice([['result','결과 PDF'],['missing','누락 페이지 예시']],'PDF 종류');
  const view=document.createElement('a');view.href=url;view.target='_blank';view.rel='noopener';view.textContent='PDF 열기';
  const remove=document.createElement('button');remove.textContent='첨부 제거';
  const doc={file,count,archiveName,role,pages:[]};
  remove.onclick=()=>{
    attached.splice(attached.indexOf(doc),1);section.remove();URL.revokeObjectURL(url);
    document.getElementById('exportPackage').disabled=!attached.length;
    document.getElementById('feedbackStatus').textContent=attached.length+'개 PDF가 첨부됐습니다.';
  };
  toolbar.append(role,view,remove);section.append(summary,toolbar);
  for(let number=1;number<=count;number++){
    const row=document.createElement('div');row.className='feedback-row';
    const link=document.createElement('a');link.href=url+'#page='+number;link.target='_blank';link.rel='noopener';link.textContent=number+'쪽 보기';
    const decision=choice([['','미평가'],['unneeded','불필요'],['needed','포함 필요'],['keep','현재대로'],['hold','보류']],number+'쪽 의견');
    const note=document.createElement('textarea');note.rows=1;note.placeholder='페이지 메모';
    note.setAttribute('aria-label',number+'쪽 메모');
    row.append(link,decision,note);section.append(row);
    doc.pages.push({number,decision,note});
  }
  attached.push(doc);document.getElementById('feedbackDocuments').append(section);
  document.getElementById('exportPackage').disabled=false;
}
init();
