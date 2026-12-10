(() => {
  let recording=false, scheduled, lastSnapshot='', lastRoute='';
  const emit = (type, data={}) => {
    if(recording) chrome.runtime.sendMessage({command:'event',type,data}).catch(()=>{});
  };
  const route = () => ReceiptTrace.safeURL(location.href);
  function position(control) {
    const parts=[];
    for(let el=control;el && el!==document.body && parts.length<6;el=el.parentElement){
      let index=1;
      for(let sibling=el.previousElementSibling;sibling;sibling=sibling.previousElementSibling)if(sibling.localName===el.localName)index++;
      const tag=/^[a-z]{1,14}$/.test(el.localName) ? el.localName : 'element';
      parts.unshift(tag+':nth-of-type('+index+')');
    }
    return parts.join(' > ');
  }
  function describe(control) {
    const target=control.getAttribute('target');
    const rawLink=control.getAttribute('href') || control.getAttribute('formaction');
    const tag=control.localName;
    const type=(tag==='input'||tag==='button') ? control.type : null;
    const lab=ReceiptTrace.labels([
      ['input','textarea','select'].includes(tag) || control.isContentEditable ? '' : control.textContent,control.getAttribute('title'),
      control.getAttribute('aria-label'),...Array.from(control.labels??[]).map(label=>label.textContent)
    ].filter(Boolean).join(' '));
    return {tag,labels:lab,type,...(route()?.kind==='ecount'?{position:position(control)}:{}),
      role:['button','checkbox','link','tab','menuitem','dialog'].includes(control.getAttribute('role'))?control.getAttribute('role'):null,
      link:ReceiptTrace.safeURL(rawLink,location.href),newTab:target==='_blank',
      download:control.hasAttribute('download'),inlineAction:control.hasAttribute('onclick'),
      checked:type==='checkbox'||type==='radio' ? control.checked : control.getAttribute('aria-checked')==='true'?true:null};
  }
  function snapshot(){
    if(!recording || route()?.kind==='login' || !document.documentElement) return;
    const here=JSON.stringify(route());
    if(lastRoute!==here){lastRoute=here;emit('route',{page:route(),title:ReceiptTrace.labels(document.title)});}
    const controls=[...document.querySelectorAll('button,a[href],[role=button],[role=menuitem],input[type=button],input[type=submit]')]
      .filter(el=>el.getClientRects().length)
      .map(describe).filter(control=>control.labels.some(label=>/영수증|전표|인쇄|출력|PDF|다운로드/.test(label)))
      .slice(0,35);
    const dialogs=[...document.querySelectorAll('[role=dialog],dialog[open],[aria-modal=true]')]
      .filter(el=>el.getClientRects().length)
      .map(el=>ReceiptTrace.labels(el.getAttribute('aria-label')||el.textContent)).slice(0,10);
    const embeds=[...document.querySelectorAll('embed[src],iframe[src],object[data]')].slice(0,12)
      .map(el=>({tag:el.localName,source:ReceiptTrace.safeURL(el.getAttribute('src')||el.getAttribute('data'),location.href)}));
    const state=JSON.stringify({controls,dialogs,embeds});
    if(state===lastSnapshot)return;
    lastSnapshot=state;
    if(controls.length||dialogs.length||embeds.length) emit('screen',{controls,dialogs,embeds});
  }
  function schedule(){
    if(!recording || scheduled) return;
    scheduled=setTimeout(()=>{scheduled=null;snapshot();},250);
  }
  const observer=new MutationObserver(schedule);
  function observe(){
    if(!recording || !document.documentElement)return;
    observer.observe(document.documentElement,{childList:true,subtree:true,attributes:true,
      attributeFilter:['open','hidden','aria-hidden','aria-expanded','aria-checked','href','src']});
    snapshot();
  }
  function activate(active){
    if(recording===active)return;
    recording=active;lastSnapshot='';lastRoute='';
    if(active) observe();
    else{observer.disconnect();clearTimeout(scheduled);scheduled=null;}
  }
  chrome.runtime.onMessage.addListener(message=>{
    if(message.command==='active') activate(Boolean(message.active));
  });
  chrome.runtime.sendMessage({command:'hello'}).then(reply=>activate(Boolean(reply?.active))).catch(()=>{});
  document.addEventListener('click',event=>{
    if(!recording || route()?.kind==='login' || !event.isTrusted || !(event.target instanceof Element)) return;
    const control=event.target.closest('button,a[href],input,select,label,[role=button],[role=link],[role=menuitem],[role=tab],[role=checkbox],[contenteditable=true]');
    if(control) emit('click',{control:describe(control),page:route()});
    else{
      const lab=ReceiptTrace.labels(event.target.textContent);
      if(lab.length && !event.target.isContentEditable)emit('click',{control:{tag:event.target.localName,labels:lab},page:route()});
    }
    schedule();
  },true);
  document.addEventListener('change',event=>{
    if(!recording || route()?.kind==='login' || !event.isTrusted || !(event.target instanceof Element))return;
    const el=event.target;
    if(el.matches('input[type=checkbox],input[type=radio],select,[role=checkbox]'))emit('selection',{control:describe(el)});
    else if(route()?.kind==='ecount'){
      if(el.matches('input[type=file]')){
        const files=Array.from(el.files??[]);
        emit('attachment',{count:files.length,formats:files.map(file=>file.name.match(/\.(pdf|png|jpe?g|gif|docx?|hwp[x]?|xlsx?|pptx?|zip)$/i)?.[1].toLowerCase()??'other')});
      }else if(el.matches('textarea,input:not([type=password])') && !el.autocomplete?.match(/password|username/i)){
        emit('edit',{control:describe(el)});
      }
    }
    schedule();
  },true);
  document.addEventListener('submit',event=>{
    if(recording && route()?.kind==='ecount' && event.isTrusted)emit('submit',{});
  },true);
  document.addEventListener('DOMContentLoaded',observe,{once:true});
  window.addEventListener('beforeprint',()=>emit('print_open',{page:route()}));
  window.addEventListener('afterprint',()=>emit('print_close',{page:route()}));
  window.addEventListener('popstate',schedule);
  window.addEventListener('hashchange',schedule);
})();
