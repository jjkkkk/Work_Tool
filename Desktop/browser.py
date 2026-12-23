import logging
import base64
import io
import json
import os
import subprocess
import time
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import urlopen
import websocket
from PIL import Image
from pypdf import PdfReader
from documents import ROOT, publish, title, merge, safe

SCRIPTS = Path(__file__).parent / 'scripts'
if not SCRIPTS.exists():
    SCRIPTS = Path(__file__).parent.parent / 'WorkToolkit'


def script(file, name):
    source = (SCRIPTS / file).read_text(encoding='utf8')
    code='function ' + name + source.split('function ' + name, 1)[1].split('\n}', 1)[0] + '\n}'
    if name=='collectReceiptPdf':
        code=code.replace("(el.textContent||'').replace(/\\s/g,'')==='PDF로저장'",
                          r"/^(PDF로저장|PDF다운로드|PDF저장)$/i.test((el.textContent||'').replace(/\s/g,''))")
    return code


def wait(get, seconds=10):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        result = get()
        if result:
            return result
        time.sleep(.25)
    raise TimeoutError('화면이나 파일이 준비되지 않았습니다.')


def host(url, domain):
    parts = urlsplit(url)
    return parts.scheme == 'https' and (parts.hostname == domain or (parts.hostname or '').endswith('.' + domain))


class Page:
    def __init__(self, info):
        self.info = info

    def call(self, method, **params):
        ws = websocket.create_connection(self.info['webSocketDebuggerUrl'], timeout=45, suppress_origin=True)
        try:
            ws.send(json.dumps(dict(id=1, method=method, params=params)))
            while True:
                msg = json.loads(ws.recv())
                if msg.get('id') == 1:
                    if 'error' in msg:
                        raise RuntimeError('브라우저 명령 실패')
                    return msg['result']
        finally:
            ws.close()

    def js(self, expr):
        result = self.call('Runtime.evaluate', expression=expr, awaitPromise=True, returnByValue=True, userGesture=True)
        if 'exceptionDetails' in result:
            raise RuntimeError('화면이 변경되었습니다. 다시 시도하세요.')
        return result['result'].get('value')

    def pdf(self):
        return base64.b64decode(self.call('Page.printToPDF', printBackground=True, paperWidth=8.27, paperHeight=11.69)['data'])

    def capture(self, index, parts):
        sections = []
        wait(lambda:self.js("""(()=> {
            const r=window.__naverOrderCropCapture.measure(%d,1);
            if(!r)return false;
            return [...document.images].every(img=>{
                const b=img.getBoundingClientRect();
                if(b.width<40||b.height<40||b.bottom+scrollY<=r.y||b.top+scrollY>=r.bottom||
                   b.right+scrollX<=r.x||b.left+scrollX>=r.right||!img.currentSrc&&!img.getAttribute('src'))return true;
                img.loading='eager';
                return img.complete&&img.naturalWidth>0;
            })
        })()"""%index),6)
        for part in range(parts):
            rect = self.js(f"""(()=>{{
              const state=window.__naverOrderCropCapture;
              const r=state.measure({index},{part});
              if(r)state.hideOverlays({index},{part});
              return r;
            }})()""")
            if not rect:
                if part==1:
                    raise ValueError("상품 본문 없음")
                continue
            x, y = rect['x'], rect['y']
            width, height = rect['right']-x, rect['bottom']-y
            if not 0 < width * height < 40000000:
                raise ValueError('상품 크기 초과')
            for offset in range(0, height, 3000):
                clip = dict(x=x, y=y+offset, width=width, height=min(3000,height-offset), scale=1)
                raw = self.call('Page.captureScreenshot', format='png', clip=clip, captureBeyondViewport=True)
                sections.append(Image.open(io.BytesIO(base64.b64decode(raw['data']))).convert('RGB'))
        if not sections:
            raise ValueError('상품 영역 없음')
        output = Image.new('RGB',(max(s.width for s in sections),sum(s.height for s in sections)),'white')
        y = 0
        for section in sections:
            output.paste(section,(0,y))
            y += section.height
        data = io.BytesIO()
        output.save(data,format='PNG')
        return data.getvalue()


class Browser:
    def __init__(self, config, report):
        self.config = config
        self.folder = Path(config['folder'])
        self.report = report
        self.progress=lambda stage,done,total,failed:None
        self.selected=None
        self.orders_root=self.folder/'네이버 주문'
        self.profile = ROOT / config['browser']
        self.completed = {}
        self.errors = []
        self.finished=set()
        self.pending=set()
        self.choices={}

    def sources(self,domain):
        return [p for p in self.pages(domain) if self.selected is None or p.info['id'] in self.selected]

    def candidates(self,mode):
        domain='ecount.com' if mode=='결의서' else 'naver.com'
        found=[]
        for page in self.pages(domain):
            try:
                if mode=='장바구니':
                    if not host(page.info['url'],'shopping.naver.com') or 'cart' not in page.info['url'].lower():
                        continue
                    label='장바구니'
                elif mode=='결의서':
                    if not page.js("document.body && document.body.innerText.replaceAll(' ','').includes('지출결의서')"):
                        continue
                    label='지출결의서'
                else:
                    label=page.js("document.body && ("+script('batch.js','identify')+")()")
                    if not label:
                        continue
                found.append((page.info['id'],label+' · '+page.info.get('title','')[:72]))
            except Exception as exc:
                self.diagnose('주문 탭 확인',exc)
        return found

    def bundle(self,number):
        files=[v for k,v in self.completed.items() if k[0]==number and k[1]!='합본']
        files.sort(key=lambda path:(path.suffix.lower()!='.pdf',path.name))
        if files and (number,'합본') not in self.completed:
            result=merge(files,self.orders_root/number/(number+'_주문합본.pdf'),self.config.get('margin',10))
            self.completed[number,'합본']=result
            self.report(result)

    def endpoint(self):
        port = int((self.profile / 'DevToolsActivePort').read_text().splitlines()[0])
        return f'http://127.0.0.1:{port}'

    def pages(self, domain=None):
        with urlopen(self.endpoint()+'/json/list', timeout=3) as stream:
            return [Page(t) for t in json.load(stream) if t['type']=='page' and
                    (not domain or host(t['url'],domain))]

    def diagnose(self,stage,exc):
        cause=getattr(exc,'reason',exc)
        logging.warning('%s · %s · 원인 %s · 코드 %s',stage,type(exc).__name__,
                        type(cause).__name__,getattr(cause,'errno',None))

    def connect(self,cart=False):
        try:
            self.pages()
            return
        except (OSError,ValueError,IndexError) as exc:
            self.diagnose('전용 브라우저 연결',exc)
        self.launch('https://shopping.naver.com/cart' if cart else 'https://pay.naver.com/')
        def ready():
            try:
                self.pages()
                return True
            except (OSError,ValueError,IndexError):
                return False
        try:
            wait(ready,12)
            logging.info('전용 브라우저 재연결 성공')
        except TimeoutError:
            raise ValueError('전용 브라우저 연결 실패 · 업무 창을 닫고 네이버 열기를 눌러 주세요.')

    def collect(self,mode,retry=False):
        if not retry or not hasattr(self,'finished'):
            self.finished=set()
            self.pending=set()
            self.choices={}
        for attempt in range(4):
            self.errors=[]
            self.progress(f"수집 {attempt+1}차",0,0,0)
            self.stage='브라우저 연결'
            try:
                self.connect(mode=='장바구니')
                self.stage='대상 화면'
                if mode=='장바구니':
                    self.cart()
                else:
                    self.orders(mode)
            except Exception as exc:
                self.diagnose(self.stage,exc)
                if isinstance(exc,ValueError) and self.stage in ('브라우저 연결','대상 화면') and not self.pending:
                    raise
                self.errors.append(self.stage)
            if not self.errors:
                break
            if attempt<3:
                logging.info('실패 항목 재시도 %d/3 · %s',attempt+1,self.errors[0])
                time.sleep(attempt+1)
        logging.info('처리 결과 · 저장 %d · 실패 %d',len(self.completed),len(self.errors))

    def launch(self, url):
        paths = {'Chrome':'Google/Chrome/Application/chrome.exe','Whale':'Naver/Naver Whale/Application/whale.exe',
                 'Edge':'Microsoft/Edge/Application/msedge.exe'}
        for key in ('ProgramFiles','ProgramFiles(x86)','LOCALAPPDATA'):
            exe = Path(os.getenv(key,''))/paths[self.config['browser']]
            if exe.is_file():
                subprocess.Popen([str(exe),'--user-data-dir='+str(self.profile),'--remote-debugging-port=0',
                                  '--no-first-run','--no-default-browser-check',url])
                return
        raise ValueError('설정에서 설치된 브라우저를 선택하세요.')

    def save_once(self, key, dest, produce):
        if key not in self.completed or not self.completed[key].is_file():
            data=produce()
            if dest.is_file() and dest.read_bytes()==data:
                self.completed[key]=dest
            else:
                self.completed[key] = publish(dest, data)
        return self.completed[key]

    def images(self, page, number, cart=False):
        self.stage='상품 화면 준비'
        wait(lambda:page.js("document.readyState!=='loading' && !!document.body"))
        seen = set()
        source = (SCRIPTS/'capture-page.js').read_text(encoding='utf8')
        origin = page.js('scrollY')
        expected = None
        page.call('Page.bringToFront')
        try:
            initial_pass = cart and origin > 0
            for step in range(500):
                self.stage='상품 감지'
                info = page.js(source)
                if step==0 and not info['count'] and not cart:
                    time.sleep(.8)
                    info=page.js(source)
                self.stage='상품 사진'
                if info.get('expected') is not None:
                    expected = info['expected']
                for index in range(info['count']):
                    item = info['keys'][index] if cart else index
                    if item in seen:
                        continue
                    seen.add(item)
                    dest = (self.folder if cart else self.orders_root) / number / f'{number}_상품{len(seen):02}.png'
                    try:
                        path = self.save_once((number,item),dest,lambda:page.capture(index,info['sectionCount']))
                        if (number,item) not in self.finished:
                            self.report(path)
                            self.finished.add((number,item))
                    except Exception as exc:
                        self.diagnose('상품 사진',exc)
                        self.errors.append('상품 사진 '+str(len(seen)))
                    if cart:
                        self.progress('장바구니',len(seen),expected or 0,len(self.errors))
                page.js('window.__naverOrderCropCapture?.restore()')
                if not cart or (expected and len(seen)==expected):
                    break
                if initial_pass:
                    page.js('window.scrollTo(0,0)')
                    time.sleep(.45)
                    initial_pass=False
                    continue
                if info['y'] >= info['bottom']-1:
                    break
                page.js(f"window.scrollTo(0,{info['y']+info['step']})")
                time.sleep(.45)
            saved=sum((number,item) in self.completed and self.completed[number,item].exists() for item in seen)
            logging.info('상품 선택 %s · 감지 %d · 저장 %d · 실패 %d',expected,len(seen),saved,len(seen)-saved)
            if expected is not None and expected!=len(seen):
                self.stage=f'선택 {expected}건 · 감지 {len(seen)}건 · 저장 {saved}건'
            elif not seen:
                self.stage='상품 감지 0건'
            if not seen or (expected is not None and expected!=len(seen)):
                raise ValueError(f'상품 감지 {len(seen)}건 · 선택 수 확인 필요')
        finally:
            page.js(f'window.__naverOrderCropCapture?.restore();window.scrollTo(0,{origin})')

    def cart(self):
        pages=[p for p in self.sources('naver.com') if 'cart' in p.info['url'].lower() and host(p.info['url'],'shopping.naver.com')]
        pages.sort(key=lambda p:not p.js("document.visibilityState==='visible'"))
        if not pages:
            raise ValueError('업무 브라우저에서 장바구니를 열어 주세요.')
        self.stage='장바구니 로딩'
        wait(lambda:pages[0].js("document.readyState!=='loading' && !!document.querySelector('[role=checkbox],input[type=checkbox],[data-shp-area-id=pdselect]')"))
        self.images(pages[0], '장바구니_'+self.session, True)

    def menu(self, page):
        self.stage='영수증 목록'
        wait(lambda:page.js("document.readyState!=='loading' && !!document.body"))
        inspect=script('receipt-detail.js','inspectReceiptMenu')
        def find():
            for target in [page]+[t for t in self.pages('pay.naver.com') if t.info.get('openerId')==page.info['id']]:
                rows=target.js('('+inspect+')()')
                if any(r['kind'] in ('integrated','card') for r in rows):
                    return target,rows
        result=find()
        if result:
            return result
        opener='('+script('receipt-detail.js','openReceiptMenu')+')()'
        def open_or_ready():
            return find() or page.js(opener)
        wait(open_or_ready,5)
        return wait(find,15)

    def detail(self, menu, href):
        self.stage='영수증 상세'
        before={p.info['id'] for p in self.pages()}
        clicked=menu.js("""(href=>{const a=[...document.links].find(a=>a.href===href);
          if(!a)return false;a.click();return true})("""+json.dumps(href)+')')
        if not clicked:
            raise ValueError('영수증 링크 없음')
        target=wait(lambda:next((p for p in self.pages('pay.naver.com') if p.info['url']==href and
                                  (p.info['id'] not in before or p.info['id']==menu.info['id'])),None))
        target.new=target.info['id'] not in before
        wait(lambda:target.js("document.readyState==='complete' && document.body.innerText.includes('PDF')"))
        return target

    def receipt(self, page, number, mode):
        menu,rows=self.menu(page)
        cards=[r for r in rows if r['kind']=='card']
        combined=[r for r in rows if r['kind']=='integrated']
        if number in self.choices:
            mode=self.choices[number]
        if mode=='자동' and len(combined)==1 and cards:
            ids=[]
            for row in cards:
                target=self.detail(menu,row['href'])
                try:
                    self.stage='사업자 확인'
                    ids.append(target.js('('+script('receipts.js','readSellerNumber')+')()'))
                finally:
                    if target.new:
                        target.call('Page.close')
            mode='통합' if all(ids) and len(set(ids))==1 else '개별'
        queue=combined if mode=='통합' else cards
        if not queue:
            raise ValueError('영수증 목록을 확인하세요.')
        self.choices[number]=mode
        logging.info('영수증 방식 %s · 대상 %d',mode,len(queue))
        for i,row in enumerate(queue,1):
            key=(number,row['href'])
            if key in self.completed and self.completed[key].exists():
                continue
            try:
                target=self.detail(menu,row['href'])
                path=self.orders_root/number/f"{number}_{'통합' if mode=='통합' else '개별'}영수증{i:02}.pdf"
                self.stage='영수증 PDF 수집'
                helper=script('receipt-detail.js','collectReceiptPdf')
                result=target.js('(async '+helper+')()')
                if not result.get('base64'):
                    raise ValueError('원본 PDF를 확인할 수 없습니다.')
                data=base64.b64decode(result['base64'],validate=True)
                if not PdfReader(io.BytesIO(data)).pages:
                    raise ValueError('빈 영수증')
                self.stage='영수증 파일 저장'
                self.report(self.save_once(key,path,lambda:data))
                if target.new:
                    target.call('Page.close')
            except Exception as exc:
                self.diagnose(self.stage,exc)
                self.errors.append(f'{self.stage} {i}')

    def orders(self, mode):
        targets={}
        identify='('+script('batch.js','identify')+')()'
        def discover():
            for page in self.sources('naver.com'):
                try:
                    number=page.js("document.body && "+identify)
                    if number:
                        targets.setdefault(number,page)
                except Exception as exc:
                    self.diagnose('주문 탭 확인',exc)
            return targets
        if not discover():
            try:
                wait(discover,4)
            except TimeoutError:
                raise ValueError('업무 브라우저에서 주문상세를 열어 주세요.')
        if not self.pending:
            self.pending={(n,kind) for n in targets for kind in
                          (['사진','영수증'] if mode=='함께' else ['영수증'])}
        failures=0
        total=len(targets)
        for idx,(number,page) in enumerate(targets.items()):
            self.progress('주문 처리',idx,total,failures)
            for kind in ('사진','영수증'):
                key=(number,kind)
                if key not in self.pending:
                    continue
                before=len(self.errors)
                self.stage=kind
                try:
                    if kind=='사진':
                        self.images(page,number)
                    else:
                        self.receipt(page,number,'자동' if mode=='함께' else mode)
                    if len(self.errors)==before:
                        self.pending.remove(key)
                except Exception as exc:
                    self.diagnose(self.stage,exc)
                    self.errors.append(self.stage)
            self.pending.discard((number,'합본'))
            if any(n==number for n,k in self.pending):
                failures+=1
            elif mode=='함께':
                try:
                    self.bundle(number)
                except Exception as exc:
                    self.diagnose('주문 합본',exc)
                    self.pending.add((number,'합본'))
                    self.errors.append('주문 합본')
                    failures+=1
            self.progress('주문 처리',idx+1,total,failures)
        self.errors.extend('주문 탭 닫힘' for n,k in self.pending if n not in targets)

    def expenses(self):
        count=0
        for page in self.sources('ecount.com'):
            meta=page.js(r"""(()=>{
              const t=document.body.innerText;
              if(!/지\s*출\s*결\s*의\s*서/.test(t)||!t.includes('제목'))return null;
              const id=t.match(/(?:문서번호|결의번호|전표번호|지결서)\s*[:：]?\s*([\d./-]{6,24})/);
              const name=t.match(/제목[\s\u200b:：]*([^\n]+)/);
              return [id?.[1]||'',name?.[1]||document.title];
            })()""")
            if not meta:
                continue
            count+=1
            name=title(meta[0] or self.session+'-'+str(count),meta[1],self.config['aliases'])
            key=('결의',page.info['id'],name)
            if key in self.completed:
                continue
            self.progress('결의서',count-1,len(self.selected or []),len(self.errors))
            directory=self.folder/name/'원본'
            files=[]
            def collect(target, label):
                target.call('Page.bringToFront')
                path=self.save_once((key,label),directory/(label+'.pdf'),target.pdf)
                files.append(path)
                self.report(path)
                links=target.js(r"""[...document.links].filter(a=>a.getClientRects().length &&
                  /\.pdf(\b|$)/i.test(a.innerText+' '+a.title+' '+a.href)).map(a=>a.href)""")
                for i,url in enumerate(dict.fromkeys(links),1):
                    if not host(url,'ecount.com'):
                        continue
                    def download():
                        encoded=target.js("""(async url=>{
                          const r=await fetch(url,{credentials:'same-origin',redirect:'error'});
                          if(!r.ok)throw Error();
                          const blob=await r.blob();
                          if(blob.size>50000000)throw Error();
                          return await new Promise((resolve,reject)=>{
                            const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);
                            reader.onerror=reject;reader.readAsDataURL(blob);
                          })
                        })("""+json.dumps(url)+')')
                        data=base64.b64decode(encoded)
                        if not PdfReader(io.BytesIO(data)).pages:
                            raise ValueError('빈 첨부')
                        return data
                    path=self.save_once((key,label,url),directory/f'{label}_첨부{i}.pdf',download)
                    files.append(path)
                    self.report(path)
            try:
                collect(page,'지출결의서')
                reference=page.js("""(()=>{
                  const links=[...document.links].filter(a=>a.getClientRects().length &&
                    /참조기안서|참조기안|품의결재문서/.test(a.closest('tr,p,li')?.innerText||a.innerText));
                  return links.length===1?links[0].href:'';
                })()""")
                if not host(reference,'ecount.com'):
                    raise ValueError('참조 기안 확인 필요')
                ref_id=page.call('Target.createTarget',url=reference)['targetId']
                ref=wait(lambda:next((p for p in self.pages('ecount.com') if p.info['id']==ref_id),None))
                wait(lambda:ref.js("document.readyState==='complete' && document.body.innerText.includes('제목')"))
                collect(ref,'참조기안서')
                if len(files)!=4 or '첨부' not in files[1].stem or '첨부' not in files[3].stem:
                    raise ValueError('첨부 수 확인 필요')
                self.completed[key]=merge(files,self.folder/name/(name+'.pdf'))
                self.report(self.completed[key])
                ref.call('Page.close')
            except Exception:
                self.errors.append(f'결의서 {count} · 참조 문서와 첨부를 확인해 주세요.')
            self.progress('결의서',count,len(self.selected or []),len(self.errors))
        if not count:
            raise ValueError('업무 브라우저에서 지출결의서를 열어 주세요.')
