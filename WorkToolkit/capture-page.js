(async () => {
  const key = '__naverOrderCropCapture';
  const old = globalThis[key];
  if (old?.restore) old.restore();
  const attempt = crypto.randomUUID();
  const original = {x:scrollX,y:scrollY,url:location.href};
  const clean = text => text.replace(/\s/g,'');
  const usable = element => {
    const box = element.getBoundingClientRect();
    return box.width >= 15 && box.height >= 8 && getComputedStyle(element).visibility === 'visible';
  };
  const cartContext=/cart|basket/i.test(location.pathname) || /cart|basket/i.test(document.referrer) && window!==top;
  const orderContext=!cartContext && /order|purchase|payment|history|list/i.test(location.pathname);
  if(orderContext && !document.querySelector('[data-shp-area-id="pdselect"]')){
    try{
      window.scrollTo({top:0,behavior:'instant'});
      for(let step=0;step<100;step++){
        const before=scrollY;
        window.scrollBy({top:Math.max(240,innerHeight*.8),behavior:'instant'});
        await new Promise(resolve=>setTimeout(resolve,140));
        if(scrollY===before){
          await new Promise(resolve=>setTimeout(resolve,300));
          if(scrollY+innerHeight>=document.documentElement.scrollHeight-2)break;
        }
      }
    }finally{window.scrollTo({top:original.y,behavior:'instant'});}
  }
  const labels = /^(구매확정완료|구매확정예정|배송완료|배송완료예정|배송중|배송준비중|상품준비중|결제완료|주문완료|구매확정|취소완료|반품완료|교환완료|결제대기|배송대기|취소요청|반품요청|교환요청|반품진행중|교환진행중)$/;
  const candidates = [...document.querySelectorAll('span,strong,b,em,div,p,h2,h3,h4,dt')];
  const starts = candidates.filter(el => el.childElementCount===0 && labels.test(clean(el.textContent)) && usable(el));
  const actions = [...document.querySelectorAll('button,a,[role=button],span,strong')]
    .filter(el => usable(el) && /^(리뷰쓰기|리뷰작성|배송조회|장바구니담기|바로구매하기|구매확정하기|구매확정|주문상세|재구매|반품신청|교환신청)/.test(clean(el.textContent)));
  const numberLabels=candidates.filter(el=>Array.from(el.childNodes).some(node=>
    node.nodeType===Node.TEXT_NODE && /상품주문번호/.test(clean(node.textContent))) && usable(el));
  const numbers=numberLabels.filter(el=>!numberLabels.some(other=>other!==el && el.contains(other)));
  function collectCards() {
    const cards = [];
    for (const start of starts) {
      let selected = null;
      for (let el=start.parentElement;el && el!==document.body;el=el.parentElement) {
        if (cards.some(card=>card===el || card.contains(el))) break;
        const box=el.getBoundingClientRect();
        if (box.width<220 || box.height<85) continue;
        if (starts.filter(label=>el.contains(label)).length>1 || numbers.filter(label=>el.contains(label)).length>1) break;
        const startBox=start.getBoundingClientRect();
        const nextActions=actions.filter(button=>el.contains(button) && button.getBoundingClientRect().top>startBox.bottom+20);
        if (!nextActions.length || startBox.top-box.top>100) continue;
        const lastActionBottom=Math.max(...nextActions.map(button=>button.getBoundingClientRect().bottom));
        if (box.bottom-lastActionBottom<=110 && (!selected || box.width<=selected.getBoundingClientRect().width+80)) selected=el;
      }
      if (selected) cards.push(selected);
    }
    return cards.sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top);
  }
  const byTop=(a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top;
  const explicitCheck='input[type=checkbox],[role=checkbox],[aria-checked],[data-checked]';
  const checkHint=/checkbox|check[_-]?(?:box|input|button)|(?:상품|제품|스토어|판매자|전체)선택|선택해제|선택하기/i;
  const checkboxNodes=[...document.querySelectorAll(explicitCheck+',button,[role=button],label')].filter(el=>{
    if(el.matches(explicitCheck))return true;
    const hint=[el.className,el.getAttribute('aria-label'),el.title,el.textContent].join(' ').replace(/\s/g,'');
    return checkHint.test(hint) || (el.hasAttribute('aria-pressed') && !/옵션|찜|펼치기|접기|수량/.test(hint));
  });
  const canonical=node=>node.control?.matches('input[type=checkbox]') ? node.control :
    node.querySelector(explicitCheck) || node;
  const checkboxes=[...new Set(checkboxNodes.map(canonical))].map(node=>{
    const anchors=[node,...(node.labels??[]),node.closest('label'),node.parentElement,node.parentElement?.parentElement].filter(Boolean);
    const anchor=anchors.find(el=>el.getClientRects().length && el.getBoundingClientRect().width>0 &&
      el.getBoundingClientRect().height>0 && getComputedStyle(el).visibility==='visible');
    return anchor ? {node,anchor} : null;
  }).filter(Boolean).sort((a,b)=>byTop(a.anchor,b.anchor));
  function checked(node){
    if(node.matches('input[type=checkbox]'))return node.checked;
    for(const attr of ['aria-checked','aria-pressed','data-checked','data-state']){
      const value=node.getAttribute(attr);
      if(value!==null)return ['true','1','checked','on'].includes(value);
    }
    const label=(node.getAttribute('aria-label') || node.textContent).replace(/\s/g,'');
    return /선택해제|선택됨/.test(label) || /(?:^|[ _-])(?:checked|selected|active|on)(?:$|[ _-])/i.test(node.className);
  }
  const cartPath=/장바구니|(?:^|[./_-])(?:cart|basket)(?:[./_?#=&-]|$)/i.test(location.hostname+location.pathname+location.search);
  const productButtons=[...document.querySelectorAll('button[data-shp-area-id="pdselect"][aria-checked]')]
    .filter(node=>node.getClientRects().length && getComputedStyle(node).visibility==='visible')
    .map(node=>({node,anchor:node}));
  const cart=productButtons.length>0 || cartContext || cartPath || (!orderContext && !starts.length && checkboxes.length>0 && candidates.some(el=>el.childElementCount===0 && /^(예상주문금액|주문예상금액|선택상품주문|선택상품삭제)$/.test(clean(el.textContent))));
  const exact=(pattern)=>candidates.filter(el=>el.childElementCount===0 && usable(el) && pattern.test(clean(el.textContent)));
  const storeButtons=[...document.querySelectorAll('button,a,[role=button]')].filter(el=>usable(el)&&/^(문의하기|쿠폰받기)$/.test(clean(el.textContent))).sort(byTop);
  function cartItems(){
    const out=[];
    const controls=productButtons.length ? productButtons : checkboxes;
    for(const {node,anchor} of controls){
      let row;
      for(let el=anchor;el&&el!==document.body;el=el.parentElement){
        if(controls.some(other=>other.node!==node && el.contains(other.node) && !other.node.contains(node))) break;
        if(productButtons.length && row && (el.querySelector('[data-shp-area-id="storeselect"]') ||
          /총배송비|예상주문금액/.test(clean(el.textContent))))break;
        const box=el.getBoundingClientRect(), mark=anchor.getBoundingClientRect();
        if(box.width<120 || box.height<32 || !/[0-9][\d,]*원/.test(clean(el.textContent))) continue;
        if(el.querySelector('aside') || /총예상주문금액/.test(clean(el.textContent)))break;
        const image=[...el.querySelectorAll('img')].some(img=>{
          const tile=img.getBoundingClientRect();
          return tile.width>=45 && tile.height>=45 && tile.top>=mark.top-32 && tile.top<=mark.top+120;
        });
        if(image || el.querySelector('a[href*=product],a[href*=Product],a[href*=item],img,[style*=background-image]') || /수량|상품삭제|옵션변경|주문하기/.test(clean(el.textContent))) row=el;
      }
      if(row) out.push({el:row,node});
    }
    return out.sort((a,b)=>byTop(a.el,b.el));
  }
  const cartRows=cart ? cartItems() : [];
  const cards = cart ? [] : collectCards();
  if(!cart){
    // A product number can identify a card even when the status is shared or includes a date.
    for(const number of numbers){
      if(cards.some(card=>card.contains(number)))continue;
      let selected=null;
      for(let el=number.parentElement;el && el!==document.body;el=el.parentElement){
        if(cards.some(card=>el.contains(card)) || numbers.filter(n=>el.contains(n)).length>1)break;
        const box=el.getBoundingClientRect();
        if(box.width<220 || box.height<75)continue;
        if(!/[0-9][\d,]*원/.test(clean(el.textContent)))continue;
        if(!el.querySelector('img,a[href*=product],a[href*=Product],a[href*=item]') && !actions.some(a=>el.contains(a)))continue;
        // Stop at the product column, before order-wide banners or page chrome.
        if(el.querySelector('header,nav,[role=banner]') ||
           /멤버십전용혜택|주문상세정보|결제금액상세/.test(clean(el.textContent)))break;
        if(selected && box.width>selected.getBoundingClientRect().width+80)break;
        const below=actions.filter(a=>el.contains(a) && a.getBoundingClientRect().top>=number.getBoundingClientRect().top);
        if(selected && !below.length)continue;
        selected=el;
        if(below.length && box.bottom-Math.max(...below.map(a=>a.getBoundingClientRect().bottom))<80)break;
      }
      if(selected)cards.push(selected);
    }
    cards.sort(byTop);
  }
  const repeated = actions.filter(el=>/^(리뷰쓰기|리뷰작성)/.test(clean(el.textContent))
    && el.getBoundingClientRect().width>=220);
  const reviewButtons = repeated.filter(el=>!repeated.some(other=>el!==other && other.contains(el)));
  let items=cart ? cartRows : cards.map(el=>({el}));
  // Some layouts nest the status label in a separate sibling from the product.
  if (!cart && reviewButtons.length>items.length) {
    const fallback=[];
    for (let i=0;i<reviewButtons.length;i++) {
      const button=reviewButtons[i], y=button.getBoundingClientRect().top;
      const prev=i ? reviewButtons[i-1].getBoundingClientRect().bottom : -Infinity;
      const after=i+1<reviewButtons.length ? reviewButtons[i+1].getBoundingClientRect().top : Infinity;
      const top=starts.filter(el=>{const t=el.getBoundingClientRect().top;return t<y-20 && t>prev;}).at(0);
      if (!top) continue;
      const nextTop=starts.find(el=>{const t=el.getBoundingClientRect().top;return t>y && t<after;});
      const bottom=actions.filter(el=>{
        const box=el.getBoundingClientRect(), next=nextTop?.getBoundingClientRect().top ?? after;
        return box.top>=y && box.bottom<next && box.bottom<=y+240;
      }).reduce((max,el)=>Math.max(max,el.getBoundingClientRect().bottom),button.getBoundingClientRect().bottom);
      fallback.push({button,top,bottomDelta:bottom-y+12});
    }
    if(fallback.length>items.length) items=fallback;
  }
  // Photos may be siblings of the information column rather than children of it.
  if(!cart){
    for(const item of items){
      const row=item.el || item.button;
      const info=row.getBoundingClientRect();
      for(let scope=row;scope && scope!==document.body;scope=scope.parentElement){
        if(items.some(other=>other!==item && scope.contains(other.el || other.button)))break;
        const photos=[...scope.querySelectorAll('img,[style*=background-image],[class*=thumb i]')].filter(el=>{
          const b=el.getBoundingClientRect();
          if(b.width<32 || b.height<32 || b.width/b.height>2.2 || b.height/b.width>2.2)return false;
          if(el.tagName!=='IMG' && getComputedStyle(el).backgroundImage==='none')return false;
          const top=item.top?.getBoundingClientRect().top ?? info.top;
          return b.bottom>=top-12 && b.top<=info.bottom && b.right>=info.left-40 && b.left<=info.right+40;
        });
        if(photos.length){item.photos=photos;break;}
      }
    }
    const pending=items.flatMap(item=>item.photos || []).filter(el=>el.tagName==='IMG');
    for(const img of pending)if(img.loading==='lazy')img.loading='eager';
    await Promise.race([Promise.allSettled(pending.map(img=>img.decode())),new Promise(resolve=>setTimeout(resolve,3000))]);
  }
  const regionTop=item=>item.el ? item.el.getBoundingClientRect().top : item.top.getBoundingClientRect().top-12;
  const regionBottom=item=>item.el ? item.el.getBoundingClientRect().bottom : item.button.getBoundingClientRect().top+item.bottomDelta;
  const storeByItem=new Map();
  // Match only a store heading that shares a container with the current row.
  for(const item of items) {
    const row=item.el??item.button;
    for(let scope=row;scope && scope!==document.body;scope=scope.parentElement){
      const heading=storeButtons.filter(el=>scope.contains(el) && el.getBoundingClientRect().bottom<=regionTop(item)+65).at(-1);
      if(heading) { storeByItem.set(item,heading); break; }
      if(cart){
        const headingCheck=checkboxes.filter(({node,anchor})=>scope.contains(node) &&
          !cartRows.some(row=>row.node===node) && anchor.getBoundingClientRect().bottom<=regionTop(item)).at(-1);
        if(headingCheck && regionTop(item)-headingCheck.anchor.getBoundingClientRect().bottom<140) {
          storeByItem.set(item,headingCheck.anchor); break;
        }
      }
    }
  }
  const allItems=items;
  if(cart) items=items.filter(item=>checked(item.node));
  const counts=cart ? [...document.querySelectorAll('button,a,[role=button]')].filter(el=>el.getClientRects().length)
    .map(el=>clean(el.innerText || '').match(/^(?:선택상품)?주문하기[(]?(\d+)(?:개|건)?[)]?$/))
    .filter(Boolean).map(match=>Number(match[1])) : [];
  const expected=counts.length && counts.every(n=>n===counts[0]) ? counts[0] : null;
  const keys=cart ? items.map(({el,node})=>[
    Math.round(el.getBoundingClientRect().top+scrollY),node.getAttribute('data-product-id') || '',
    el.querySelector('a[href]')?.href || '',clean(el.textContent).slice(0,160)
  ].join('|')) : [];
  const scan={expected,keys,y:scrollY,step:Math.max(120,Math.floor(innerHeight*.65)),
    bottom:Math.max(0,document.documentElement.scrollHeight-innerHeight)};
  if(!items.length)return {...scan,count:0,cart,rows:cartRows.length,markers:starts.length,numbers:numbers.length,checkboxes:checkboxes.length,checked:checkboxes.filter(c=>checked(c.node)).length};
  // Assign a heading to the first selected product from each seller.
  const shownStores=new Set();
  const firstWithHeading=new Set();
  for(const item of items){
    const heading=storeByItem.get(item);
    if(!heading)continue;
    let key=heading;
    for(let parent=heading.parentElement;parent && parent!==document.body;parent=parent.parentElement){
      if(parent.getBoundingClientRect().bottom>regionTop(item)+65)break;
      const name=(parent.innerText||'').split(/\n/).map(line=>line.trim())
        .find(line=>line && !/문의하기|쿠폰받기|배송비|무료배송|선택|^[\d,]+원$/.test(line));
      if(name){key=name.normalize('NFC').replace(/\s+/g,' ');break;}
    }
    if(!shownStores.has(key)){shownStores.add(key);firstWithHeading.add(item);}
  }
  const totals=cart ? exact(/^(묶음배송비|총배송비|예상주문금액)$/) : [];
  const sectionCount=3;
  function bounds(item,part){
    const row=item.el??item.button;
    const frame=row.getBoundingClientRect();
    const heading=storeByItem.get(item);
    const label=heading?.getBoundingClientRect();
    const group=heading ? allItems.filter(other=>storeByItem.get(other)===heading) : [item];
    const first=group[0];
    if(part===0){
      if(!firstWithHeading.has(item) || !heading || !first || label.top>=regionTop(first)) return null;
      let top=label.top-16, left=frame.left, right=frame.right;
      for(let el=heading.parentElement;el && el!==document.body;el=el.parentElement){
        const box=el.getBoundingClientRect();
        if(box.width>=frame.width*.8 && box.bottom<=regionTop(first)+4){
          top=box.top;
          left=Math.min(left,box.left);right=Math.max(right,box.right);break;
        }
      }
      const previous=allItems[allItems.indexOf(first)-1];
      if(previous) top=Math.max(top,regionBottom(previous));
      return {left,right,top,bottom:regionTop(first)};
    }
    if(part===2){
      if(!cart || group.at(-1)!==item || group.some(other=>!checked(other.node))) return null;
      const screenBottom=document.documentElement.scrollHeight-scrollY;
      const next=allItems[allItems.indexOf(item)+1];
      const nextHeading=next ? storeByItem.get(next) : null;
      const limit=Math.min(screenBottom,nextHeading ? nextHeading.getBoundingClientRect().top-16 : next ? regionTop(next) : Infinity);
      const top=regionBottom(item);
      const labels=totals.filter(el=>{
        const y=el.getBoundingClientRect().top;
        const groupOnly=clean(el.textContent)==='묶음배송비';
        return (groupOnly || allItems.every(other=>checked(other.node))) && y>=top-4 && y<Math.min(limit,top+160);
      });
      if(!labels.length) return null;
      const bottom=Math.min(limit,Math.max(...labels.map(el=>el.getBoundingClientRect().bottom))+10);
      return {left:frame.left,right:frame.right,top,bottom};
    }
    let top=regionTop(item), bottom=regionBottom(item);
    const previous=allItems[allItems.indexOf(item)-1], next=allItems[allItems.indexOf(item)+1];
    // When a one-item order container also wraps the store heading, the
    // heading is already in the body. Leave it there instead of duplicating it.
    if(previous && regionTop(previous)<top) top=Math.max(top,regionBottom(previous));
    if(next && regionTop(next)>top) bottom=Math.min(bottom,regionTop(next));
    let left=frame.left,right=frame.right;
    for(const photo of item.photos || []){
      const b=photo.getBoundingClientRect();
      left=Math.min(left,b.left);right=Math.max(right,b.right);
      top=Math.min(top,b.top);bottom=Math.max(bottom,b.bottom);
    }
    return {left,right,top,bottom};
  }
  let watchdog;
  const measure = (index,part=1) => {
    clearTimeout(watchdog);
    watchdog=setTimeout(restore,60000);
    const item=items[index];
    if(!item || location.href!==original.url || !(item.el??item.button).isConnected) throw Error('주문 페이지가 바뀌었습니다.');
    if(cart && (!item.node.isConnected || !checked(item.node))) throw Error('상품 선택이 바뀌었습니다. 장바구니에서 다시 실행하세요.');
    const rect=bounds(item,part);
    if(!rect || rect.bottom<=rect.top) return null;
    return {x:Math.max(0,Math.floor(rect.left+scrollX)),y:Math.max(0,Math.floor(rect.top+scrollY)),
      right:Math.ceil(rect.right+scrollX),bottom:Math.ceil(rect.bottom+scrollY)};
  };
  const modified = new Map();
  function restore() {
    clearTimeout(watchdog);
    for(const [el, prior] of modified) {
      if(prior.value) el.style.setProperty('visibility',prior.value,prior.priority);
      else el.style.removeProperty('visibility');
    }
    window.scrollTo({left:original.x, top:original.y, behavior:'instant'});
    delete globalThis[key];
  }
  function hideOverlays(index,part) {
    const item=items[index];
    const anchor=part===0 ? storeByItem.get(item) : item.el??item.button;
    for(const el of document.querySelectorAll('body *')){
      if(modified.has(el) || el.contains(anchor) || anchor.contains(el) || !el.style) continue;
      const style=getComputedStyle(el);
      if(style.position!=='fixed' && style.position!=='sticky') continue;
      const rect=el.getBoundingClientRect();
      if(rect.bottom<=0 || rect.top>=innerHeight || rect.width<1 || rect.height<1) continue;
      modified.set(el,{value:el.style.getPropertyValue('visibility'),priority:el.style.getPropertyPriority('visibility')});
      el.style.setProperty('visibility','hidden','important');
    }
  }
  watchdog=setTimeout(restore,60000);
  globalThis[key]={attempt,measure,hideOverlays,restore};
  return {...scan,attempt,count:items.length,cart,rows:cartRows.length,markers:starts.length,numbers:numbers.length,checkboxes:checkboxes.length,checked:checkboxes.filter(c=>checked(c.node)).length,sectionCount};
})();
