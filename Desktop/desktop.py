import os
import sys
import threading
import traceback
import logging
from logging.handlers import RotatingFileHandler
from pathlib import Path
from datetime import datetime

root = Path(os.environ['LOCALAPPDATA']) / 'WorkToolkitDesktop'
root.mkdir(parents=True,exist_ok=True)
log = root/'desktop.log'
logging.basicConfig(level=logging.INFO,format='%(asctime)s 1.1.0 %(message)s',
                    handlers=[RotatingFileHandler(log,maxBytes=250000,backupCount=2,encoding='utf8')])

def uncaught(kind, value, tb):
    if os.getenv("WORKTOOLKIT_SMOKE")=="1":
        traceback.print_exception(kind,value,tb)
        os._exit(3)
    import ctypes
    logging.error('예외 %s %s',kind.__name__,traceback.extract_tb(tb)[-1].lineno)
    ctypes.windll.user32.MessageBoxW(0,'실행 오류 · '+kind.__name__+' · 작업기록을 확인하세요.','WorkToolkit',16)

sys.excepthook=uncaught
import wx
from PIL import Image, ImageGrab
from documents import VERSION, settings, save_settings, SETTINGS, publish, merge, archive, safe
from browser import Browser
import update, activity, controls


class Region(wx.Frame):
    def __init__(self, owner, image, on_save, screen=False):
        super().__init__(None if screen else owner,title='영역을 드래그하세요 · Esc 취소',style=wx.NO_BORDER|wx.STAY_ON_TOP)
        self.owner=owner
        self.screen=screen
        self.image=image.convert('RGB')
        self.save=on_save
        self.start=None
        w,h=wx.GetDisplaySize()
        self.scale=min(w/image.width,h/image.height,1)
        size=tuple(int(x*self.scale) for x in image.size)
        self.bmp=wx.Bitmap.FromBuffer(*size,self.image.resize(size).tobytes())
        self.SetSize(size)
        self.Centre()
        self.Bind(wx.EVT_PAINT,self.paint)
        self.Bind(wx.EVT_LEFT_DOWN,self.begin)
        self.Bind(wx.EVT_MOTION,lambda event:self.Refresh() if self.start else None)
        self.Bind(wx.EVT_LEFT_UP,self.finish)
        self.Bind(wx.EVT_CHAR_HOOK,lambda e:self.Destroy() if e.KeyCode==wx.WXK_ESCAPE else e.Skip())
        self.Show()
        self.SetFocus()

    def Destroy(self):
        if self.screen:
            self.owner.Iconize(False)
            self.owner.Raise()
        return super().Destroy()

    def begin(self,event):
        self.start=event.Position
        self.CaptureMouse()

    def paint(self,event):
        dc=wx.PaintDC(self)
        dc.DrawBitmap(self.bmp,0,0)
        if self.start:
            dc.SetBrush(wx.TRANSPARENT_BRUSH)
            dc.SetPen(wx.Pen('#00b89a',2))
            dc.DrawRectangle(wx.Rect(self.start,self.ScreenToClient(wx.GetMousePosition())))

    def finish(self,event):
        if self.HasCapture():
            self.ReleaseMouse()
        if self.start is None:
            return
        x,y=self.start
        a,b=event.Position
        box=[round(z/self.scale) for z in (min(x,a),min(y,b),max(x,a),max(y,b))]
        self.Destroy()
        if abs(x-a)>4 and abs(y-b)>4:
            self.save(self.image.crop(box))


class PdfPreview(wx.Dialog):
    def __init__(self, owner, files, margin):
        super().__init__(owner,title='PDF 미리보기 · 원본 파일은 유지됩니다',style=wx.DEFAULT_DIALOG_STYLE|wx.RESIZE_BORDER)
        self.files=files.copy()
        self.index=0
        self.data=None
        outer=wx.BoxSizer(wx.HORIZONTAL)
        left=wx.BoxSizer(wx.VERTICAL)
        outer.Add(left,1,wx.EXPAND|wx.ALL,10)
        self.items=wx.ListBox(self,choices=[p.name for p in files],size=(310,180),style=wx.LB_HSCROLL)
        self.items.SetSelection(0)
        left.Add(self.items,1,wx.EXPAND)
        def row():
            line=wx.BoxSizer(wx.HORIZONTAL)
            left.Add(line,0,wx.TOP,8)
            return line
        def button(line,name,action):
            b=wx.Button(self,label=name)
            b.Bind(wx.EVT_BUTTON,lambda e:action())
            line.Add(b,0,wx.RIGHT,4)
        line=row()
        button(line,'위로',lambda:self.edit(-1))
        button(line,'아래로',lambda:self.edit(1))
        button(line,'목록에서 삭제',lambda:self.edit(0))
        def spin(name,lo,hi,value):
            line=row()
            line.Add(wx.StaticText(self,label=name),0,wx.ALIGN_CENTER_VERTICAL|wx.RIGHT,8)
            control=wx.SpinCtrl(self,min=lo,max=hi,initial=value)
            line.Add(control)
            control.Bind(wx.EVT_TEXT,self.changed)
            return control
        self.margin=spin('이미지 여백 (mm)',0,60,margin)
        self.scale=spin('이미지 너비 (%)',40,100,100)
        self.gauge=wx.Gauge(panel,range=100,size=(-1,9))
        outer.Add(self.gauge,0,wx.EXPAND|wx.LEFT|wx.RIGHT,14)
        self.status=wx.StaticText(self,label='준비 중',size=(310,45))
        left.Add(self.status,0,wx.TOP,10)
        line=row()
        button(line,'이전 쪽',lambda:self.render(-1))
        button(line,'다음 쪽',lambda:self.render(1))
        button(line,'새로 고침',self.rebuild)
        self.ok=wx.Button(self,wx.ID_OK,'PDF 저장')
        line=row()
        line.Add(self.ok)
        line.Add(wx.Button(self,wx.ID_CANCEL,'취소'))
        h=max(280,min(640,wx.GetClientDisplayRect().height-155))
        self.view=wx.StaticBitmap(self,size=(int(h*.71),h))
        outer.Add(self.view,0,wx.ALL|wx.ALIGN_CENTER_VERTICAL,10)
        self.SetSizerAndFit(outer)
        self.timer=wx.Timer(self)
        self.Bind(wx.EVT_TIMER,lambda e:self.rebuild(),self.timer)
        self.rebuild()

    def changed(self,event):
        self.ok.Disable()
        self.timer.StartOnce(400)

    def edit(self,step):
        i=self.items.GetSelection()
        j=i+step
        if i<0 or not 0<=j<len(self.files):
            return
        if step:
            self.files[i],self.files[j]=self.files[j],self.files[i]
        elif len(self.files)>1:
            self.files.pop(i)
        else:
            return
        self.items.Set([p.name for p in self.files])
        self.items.SetSelection(min(j,len(self.files)-1))
        self.rebuild()

    def rebuild(self):
        self.timer.Stop()
        self.ok.Disable()
        self.data=None
        try:
            cursor=wx.BusyCursor()
            try:
                self.data=merge(self.files,None,self.margin.GetValue(),scale=self.scale.GetValue())
                self.render(0)
            finally:
                del cursor
        except Exception as exc:
            if os.getenv("WORKTOOLKIT_SMOKE")=="1":
                raise
            logging.warning('미리보기 생성 %s',type(exc).__name__)
            self.view.SetBitmap(wx.NullBitmap)
            self.status.SetLabel(str(exc) if type(exc)==ValueError else '파일 손상 및 읽기 권한을 확인하세요.')

    def render(self,delta):
        if not self.data:
            return
        import pypdfium2 as pdf
        doc=pdf.PdfDocument(self.data)
        try:
            self.index=max(0,min(len(doc)-1,self.index+delta))
            page=doc[self.index]
            w,h=page.get_size()
            bitmap=page.render(scale=min(self.view.Size.width/w,self.view.Size.height/h))
            img=bitmap.to_pil().convert('RGB')
            self.view.SetBitmap(wx.Bitmap.FromBuffer(*img.size,img.tobytes()))
            self.status.SetLabel(f'현재 {self.index+1} / 총 {len(doc)}쪽 · 원본 {len(self.files)}개')
            if not self.timer.IsRunning():
                self.ok.Enable()
        finally:
            doc.close()


class Main(controls.Tasks,wx.Frame):
    def __init__(self):
        super().__init__(None,title='업무도구  ·  WorkToolkit Desktop '+VERSION,size=(980,740))
        self.SetMinSize((820,610))
        self.cfg=settings()
        self.busy=False
        self.checking=False
        self.staged=None
        self.files=[]
        self.retry=None
        self.registration=set()
        self.web=Browser(self.cfg,lambda path:None if path.stem.endswith('_주문합본') else wx.CallAfter(self.add,[path]))
        panel=wx.Panel(self)
        panel.SetBackgroundColour('#f5f8fb')
        self.panel=panel
        outer=wx.BoxSizer(wx.VERTICAL)
        panel.SetSizer(outer)
        def line():
            row=wx.BoxSizer(wx.HORIZONTAL)
            outer.Add(row,0,wx.EXPAND|wx.LEFT|wx.RIGHT|wx.TOP,10)
            return row
        def button(row,name,action):
            btn=wx.Button(panel,label=name,size=(-1,34))
            btn.Bind(wx.EVT_BUTTON,lambda e:action())
            row.Add(btn,0,wx.RIGHT,5)
        heading=wx.StaticText(panel,label='  업무도구     /     네이버 쇼핑 · 전자결재')
        heading.SetFont(wx.Font(16,wx.FONTFAMILY_DEFAULT,wx.FONTSTYLE_NORMAL,wx.FONTWEIGHT_BOLD))
        outer.Add(heading,0,wx.ALL,14)
        row=line()
        button(row,'기존 창 캡처',self.ordinary)
        button(row,'네이버 열기',lambda:self.web.launch('https://shopping.naver.com/cart'))
        button(row,'이카운트 열기',lambda:self.web.launch('https://login.ecount.com/'))
        button(row,'장바구니 캡처',lambda:self.run('장바구니'))
        button(row,'영역 선택',self.region)
        button(row,'주문 + 영수증',lambda:self.run('함께'))
        button(row,'지출결의서 일괄',lambda:self.run('결의서'))
        row=line()
        for mode in ('자동','통합','개별'):
            button(row,mode+' 영수증',lambda m=mode:self.run(m))
        button(row,'실패 재시도',lambda:self.run(self.retry,True))
        button(row,'최근 파일',self.recent)
        button(row,'저장 폴더',self.open_folder)
        button(row,'설정',self.options)
        row=line()
        row.Add(wx.StaticText(panel,label='병합 순서   ·   파일을 두 번 클릭하면 원본이 열립니다.'),1,wx.ALIGN_CENTER_VERTICAL)
        button(row,'파일 추가',self.pick)
        button(row,'목록 비우기',lambda:self.replace([]))
        body=wx.BoxSizer(wx.HORIZONTAL)
        outer.Add(body,1,wx.EXPAND|wx.ALL,12)
        self.list=wx.ListBox(panel,style=wx.LB_SINGLE|wx.LB_HSCROLL)
        body.Add(self.list,1,wx.EXPAND)
        self.preview=wx.StaticBitmap(panel,size=(300,240))
        body.Add(self.preview,0,wx.LEFT|wx.ALIGN_CENTER_VERTICAL,10)
        self.list.Bind(wx.EVT_LISTBOX,lambda e:self.show_preview())
        self.list.Bind(wx.EVT_LISTBOX_DCLICK,lambda e:os.startfile(self.files[e.Selection]))
        row=line()
        for name,offset in [('위로',-1),('아래로',1),('목록에서 삭제',0)]:
            button(row,name,lambda n=offset:self.move(n))
        button(row,'사진 자르기',self.edit)
        button(row,'ZIP 저장',lambda:self.export(True))
        button(row,'PDF 병합 · 책갈피',self.export)
        row=line()
        button(row,'작업 관리',lambda:controls.history(self))
        button(row,'진단 ZIP 미리보기',self.diagnostic)
        button(row,'업데이트 확인',lambda:self.check(True))
        button(row,'이전 버전 복구',self.revert)
        button(row,'설정 복구',self.restore)
        self.gauge=wx.Gauge(panel,range=100,size=(-1,9))
        outer.Add(self.gauge,0,wx.EXPAND|wx.LEFT|wx.RIGHT,14)
        self.status=wx.StaticText(panel,label='업무 브라우저를 열어 처음 한 번 로그인하세요.  ·  단축키 설정 가능')
        outer.Add(self.status,0,wx.ALL,16)
        self.Bind(wx.EVT_HOTKEY,self.hotkey)
        self.Bind(wx.EVT_CLOSE,self.close)
        self.register()
        if os.getenv('WORKTOOLKIT_SMOKE')=='1':
            sample=root/'test_상품01.png'
            Image.new('RGB',(600,100),'green').save(sample)
            with PdfPreview(self,[sample],10) as preview:
                if not preview.ok.IsEnabled() or not preview.data:
                    os._exit(2)
            sample.unlink()
            def dismiss():
                for w in wx.GetTopLevelWindows():
                    if isinstance(w,wx.Dialog) and w.IsModal():
                        w.EndModal(wx.ID_CANCEL)
            wx.CallLater(300,dismiss)
            controls.history(self)
            self.progress('검사',1,2,0)
            assert self.gauge.GetValue()==50
            wx.CallLater(1200,self.Close)
        self.Centre()
        self.Show()
        logging.info('시작')
        marker=os.environ.pop('WT_READY','')
        keep=os.environ.pop('WT_KEEP','')
        if marker and Path(marker).parent==root:
            wx.CallLater(750,lambda:Path(marker).touch())
        if not keep and not os.getenv('WORKTOOLKIT_SMOKE'):
            wx.CallLater(6000,self.check)

    def close(self,event):
        if self.busy and event.CanVeto():
            self.status.SetLabel('작업 완료 후 종료해 주세요.')
            event.Veto()
        else:
            self.Destroy()

    def register(self):
        for i in self.registration:
            self.UnregisterHotKey(i)
        self.registration.clear()
        for i,key in enumerate(self.cfg['keys'].split(','),1):
            parts=key.strip().upper().split('+')
            mods=0
            for part in parts[:-1]:
                mods|={'CTRL':wx.MOD_CONTROL,'SHIFT':wx.MOD_SHIFT,'ALT':wx.MOD_ALT}.get(part,0)
            if not mods or len(parts[-1])!=1 or not self.RegisterHotKey(i,mods,ord(parts[-1])):
                self.status.SetLabel('단축키 충돌 또는 형식 오류 · 설정에서 변경하세요. '+key)

            else:
                self.registration.add(i)

    def hotkey(self,event):
        actions=[lambda:self.run('장바구니'),self.region,lambda:self.run('함께'),lambda:self.run('결의서'),self.export]
        actions[event.GetId()-1]()

    def run(self,mode,retry=False):
        if self.busy or not mode:
            return
        if not retry:
            self.web.completed={}
            self.web.session=datetime.now().strftime('%Y%m%d_%H%M%S')
            self.retry=mode
        def execute():
            self.web.errors=[]
            logging.info('%s 처리 시작',mode)
            self.web.progress=lambda *args:wx.CallAfter(self.progress,*args)
            if not retry or not self.web.selected:
                self.web.selected=None
                if mode!='결의서':
                    self.web.connect(mode=='장바구니')
                self.web.selected=controls.choose(self,mode,self.web.candidates(mode))
                if not self.web.selected:
                    return '대상 선택 취소'
            if mode=='결의서':
                self.web.expenses()
            else:
                self.web.collect(mode,retry)
            if self.web.errors:
                return f'실패 {len(self.web.errors)}건 · '+self.web.errors[0]+' · 실패 재시도 가능'
            return '저장 완료 · '+str(len(self.web.completed))+'개'
        self.background(mode,execute)

    def background(self,stage,task):
        if self.busy:
            return
        self.busy=True
        self.gauge.SetValue(0)
        self.status.SetLabel(stage+' 진행 중')
        def done(result):
            self.busy=False
            if '실패' not in result:
                self.gauge.SetValue(0 if '취소' in result else 100)
            self.status.SetLabel(result)
        def work():
            logging.info('%s 시작',stage)
            try:
                result=task()
                logging.info('%s %s',stage,result)
            except Exception as exc:
                reason=type(exc).__name__
                logging.error('%s 실패 %s 줄 %s',stage,reason,traceback.extract_tb(exc.__traceback__)[-1].lineno)
                result=stage+' 실패 · '+(str(exc)[:90] if type(exc)==ValueError else reason+' · 업무 브라우저와 파일을 확인하세요.')
            if '취소' not in result:
                try:
                    files=list(self.web.completed.values()) if stage!='내보내기' else self.exported
                    activity.record(stage,'실패' not in result,result,files)
                except Exception as exc:
                    logging.warning('기록 실패 %s',type(exc).__name__)
            wx.CallAfter(done,result)
        threading.Thread(target=work,daemon=True).start()

    def add(self,paths):
        for path in paths:
            if path not in self.files:
                self.files.append(path)
                self.list.Append(path.parent.name+'  /  '+path.name)
        if self.files:
            self.list.SetSelection(len(self.files)-1)
            self.show_preview()

    def show_preview(self):
        i=self.list.GetSelection()
        self.preview.SetBitmap(wx.NullBitmap)
        if i>=0 and self.files[i].suffix.lower()!='.pdf':
            with Image.open(self.files[i]) as img:
                img.thumbnail((295,235))
                self.preview.SetBitmap(wx.Bitmap.FromBuffer(*img.size,img.convert('RGB').tobytes()))
        self.panel.Layout()

    def replace(self,paths):
        self.files=[]
        self.list.Clear()
        self.preview.SetBitmap(wx.NullBitmap)
        self.add(paths)

    def move(self,n):
        i=self.list.GetSelection()
        if i<0 or not 0<=i+n<len(self.files):
            return
        path=self.files.pop(i)
        if n:
            self.files.insert(i+n,path)
        self.replace(self.files)
        if n:
            self.list.SetSelection(i+n)
        self.show_preview()

    def recent(self):
        files=[p for p in self.web.folder.rglob('*') if p.suffix.lower() in ('.png','.pdf','.jpg')]
        files.sort(key=lambda p:p.stat().st_mtime,reverse=True)
        with wx.MultiChoiceDialog(self,'추가할 파일을 선택하세요.','최근 파일',[str(p.relative_to(self.web.folder)) for p in files[:200]]) as dlg:
            if dlg.ShowModal()==wx.ID_OK:
                self.add([files[i] for i in dlg.GetSelections()])

    def pick(self):
        with wx.FileDialog(self,'파일 추가',wildcard='문서와 사진|*.pdf;*.png;*.jpg;*.jpeg',style=wx.FD_OPEN|wx.FD_MULTIPLE) as dlg:
            if dlg.ShowModal()==wx.ID_OK:
                self.add([Path(p) for p in dlg.GetPaths()])

    def open_folder(self):
        self.web.folder.mkdir(parents=True,exist_ok=True)
        os.startfile(self.web.folder)

    def output(self,name,data):
        dest=publish(self.web.folder/name,data)
        self.status.SetLabel('저장 완료 · '+dest.name)
        return dest

    def picture(self,image):
        import io
        buf=io.BytesIO()
        image.save(buf,format='PNG')
        return self.output('직접선택.png',buf.getvalue())

    def region(self,handle=None):
        if self.busy:
            return
        def save(img):
            path=self.picture(img)
            self.add([path])
            activity.record('기존 창' if handle else '직접선택',True,'영역 저장 완료',[path])
        def grab():
            import ctypes
            if handle and ctypes.windll.user32.GetForegroundWindow()!=handle:
                self.Iconize(False)
                return wx.MessageBox('활성 창이 바뀌어 캡처를 중지했습니다.')
            try:
                if handle:
                    from ctypes import wintypes
                    rect=wintypes.RECT()
                    if not ctypes.windll.user32.GetWindowRect(handle,ctypes.byref(rect)):
                        raise ValueError()
                    image=ImageGrab.grab(bbox=(rect.left,rect.top,rect.right,rect.bottom),all_screens=True)
                else:
                    image=ImageGrab.grab()
                Region(self,image,save,True)
            except Exception:
                self.Iconize(False)
                self.status.SetLabel('화면 캡처 실패')
        self.Iconize(True)
        wx.CallLater(450,grab)

    def edit(self):
        i=self.list.GetSelection()
        if i>=0 and self.files[i].suffix.lower()!='.pdf':
            def update(img):
                self.files[i]=self.picture(img)
                self.replace(self.files)
            Region(self,Image.open(self.files[i]),update)

    def export(self,zip_mode=False):
        if not self.files:
            self.pick()
        if not self.files:
            return
        name=wx.GetTextFromUser('저장할 파일 이름','내보내기','업무자료',self)
        if not name:
            return
        files=self.files.copy()
        if not zip_mode:
            with PdfPreview(self,files,self.cfg['margin']) as preview:
                if preview.ShowModal()!=wx.ID_OK or not preview.data:
                    return
                data=preview.data
        dest=self.web.folder/(safe(name)+('.zip' if zip_mode else '.pdf'))
        self.exported=[]
        def write():
            path=archive(files,dest) if zip_mode else publish(dest,data)
            self.exported.append(path)
            wx.CallAfter(os.startfile,path.parent)
            return '저장 완료'
        self.background('내보내기',write)

    def configure(self,cfg):
        save_settings(cfg)
        self.cfg=cfg
        self.web=Browser(cfg,lambda path:None if path.stem.endswith('_주문합본') else wx.CallAfter(self.add,[path]))
        self.retry=None
        self.register()

    def restore(self):
        backup=SETTINGS.with_suffix('.bak')
        if not self.busy and backup.exists():
            self.configure(settings(backup))
            self.status.SetLabel('직전 설정 복구 완료')

    def options(self):
        if self.busy:
            return
        with wx.Dialog(self,title='설정',size=(560,520)) as dlg:
            box=wx.BoxSizer(wx.VERTICAL)
            dlg.SetSizer(box)
            fields={}
            for key,label in [('folder','저장 폴더'),('browser','브라우저 · Chrome / Whale / Edge'),('margin','A4 사진 여백 mm (0~60)'),('keys','장바구니, 영역, 주문, 결의서, 병합 순서 · 예 Alt+1'),('aliases','약칭 규칙 · 한 줄에 하나씩 사업명=약칭')]:
                box.Add(wx.StaticText(dlg,label=label),0,wx.LEFT|wx.TOP,10)
                fields[key]=wx.TextCtrl(dlg,value=str(self.cfg[key]),style=wx.TE_MULTILINE if key=='aliases' else 0)
                box.Add(fields[key],int(key=='aliases'),wx.EXPAND|wx.ALL,7)
            box.Add(dlg.CreateButtonSizer(wx.OK|wx.CANCEL),0,wx.ALL|wx.ALIGN_RIGHT,10)
            if dlg.ShowModal()==wx.ID_OK:
                cfg={k:v.Value.strip() for k,v in fields.items()}
                if not (cfg['margin'].isdigit() and 0<=int(cfg['margin'])<=60 and cfg['browser'] in ('Chrome','Whale','Edge') and Path(cfg['folder']).is_absolute() and len(cfg['keys'].split(','))==5):
                    return wx.MessageBox('폴더 경로, 브라우저, 여백 및 단축키 5개를 확인하세요.')
                cfg['margin']=int(cfg['margin'])
                self.configure(cfg)


update.redirect()
app=wx.App(False)
instance=wx.SingleInstanceChecker('WorkToolkitDesktop-'+wx.GetUserId())
if instance.IsAnotherRunning():
    wx.MessageBox('이미 실행 중입니다.')
else:
    main=Main()
    app.MainLoop()
