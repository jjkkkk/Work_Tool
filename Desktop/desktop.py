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
logging.basicConfig(level=logging.INFO,format='%(asctime)s 1.0.0 %(message)s',
                    handlers=[RotatingFileHandler(log,maxBytes=250000,backupCount=2,encoding='utf8')])

def uncaught(kind, value, tb):
    import ctypes
    logging.error('예외 %s %s',kind.__name__,traceback.extract_tb(tb)[-1].lineno)
    ctypes.windll.user32.MessageBoxW(0,'실행 오류 · '+kind.__name__+' · 작업기록을 확인하세요.','WorkToolkit',16)

sys.excepthook=uncaught
import wx
from PIL import Image, ImageGrab
from documents import VERSION, settings, save_settings, SETTINGS, publish, merge, archive, safe
from browser import Browser
from update import check_update, rollback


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


class Main(wx.Frame):
    def __init__(self):
        super().__init__(None,title='업무도구  ·  WorkToolkit Desktop '+VERSION,size=(980,740))
        self.SetMinSize((820,610))
        self.cfg=settings()
        self.busy=False
        self.files=[]
        self.retry=None
        self.registration=set()
        self.web=Browser(self.cfg,lambda path:wx.CallAfter(self.add,[path]))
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
        button(row,'진단 로그 내보내기',lambda:self.output('작업기록.txt',log.read_bytes()))
        button(row,'업데이트 확인',lambda:self.background('업데이트',check_update))
        button(row,'이전 버전 열기',rollback)
        button(row,'설정 복구',self.restore)
        self.status=wx.StaticText(panel,label='업무 브라우저를 열어 처음 한 번 로그인하세요.  ·  단축키 설정 가능')
        outer.Add(self.status,0,wx.ALL,16)
        self.Bind(wx.EVT_HOTKEY,self.hotkey)
        self.Bind(wx.EVT_CLOSE,self.close)
        self.register()
        if os.getenv('WORKTOOLKIT_SMOKE')=='1':
            wx.CallLater(1200,self.Close)
        self.Centre()
        self.Show()
        logging.info('시작')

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
            if mode=='장바구니':
                self.web.cart()
            elif mode=='결의서':
                self.web.expenses()
            else:
                self.web.orders(mode)
            if self.web.errors:
                return f'실패 {len(self.web.errors)}건 · '+self.web.errors[0]+' · 실패 재시도 가능'
            return '저장 완료 · '+str(len(self.web.completed))+'개'
        self.background(mode,execute)

    def background(self,stage,task):
        if self.busy:
            return
        self.busy=True
        self.status.SetLabel(stage+' 진행 중')
        def done(result):
            self.busy=False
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

    def region(self):
        if not self.busy:
            self.Iconize(True)
            wx.CallLater(350,lambda:Region(self,ImageGrab.grab(),lambda img:self.add([self.picture(img)]),True))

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
        dest=self.web.folder/(safe(name)+('.zip' if zip_mode else '.pdf'))
        def write():
            path=archive(files,dest) if zip_mode else merge(files,dest,self.cfg['margin'])
            wx.CallAfter(os.startfile,path.parent)
            return '저장 완료'
        self.background('내보내기',write)

    def configure(self,cfg):
        save_settings(cfg)
        self.cfg=cfg
        self.web=Browser(cfg,lambda path:wx.CallAfter(self.add,[path]))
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


app=wx.App(False)
instance=wx.SingleInstanceChecker('WorkToolkitDesktop-'+wx.GetUserId())
if instance.IsAnotherRunning():
    wx.MessageBox('이미 실행 중입니다.')
else:
    main=Main()
    app.MainLoop()
