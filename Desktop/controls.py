"""Desktop task controls. All wx calls stay on the UI thread."""
import json
import logging
import os
from pathlib import Path
import threading
import wx
import activity
import bridge
import windows
import update
from documents import ROOT, VERSION


def history(owner):
    with wx.Dialog(owner,title='작업 관리 · 최근 180일 / 최대 2,000건',size=(810,490),
                   style=wx.DEFAULT_DIALOG_STYLE|wx.RESIZE_BORDER) as dlg:
        box=wx.BoxSizer(wx.VERTICAL)
        dlg.SetSizer(box)
        def row():
            s=wx.BoxSizer(wx.HORIZONTAL)
            box.Add(s,0,wx.EXPAND|wx.ALL,8)
            return s
        filters=row()
        day=wx.TextCtrl(dlg,size=(170,-1))
        day.SetHint('날짜 · YYYY-MM-DD')
        mode=wx.Choice(dlg,choices=['전체 종류',*activity.MODES])
        mode.SetSelection(0)
        filters.Add(day)
        filters.Add(mode,0,wx.LEFT,8)
        records=wx.ListCtrl(dlg,style=wx.LC_REPORT|wx.LC_SINGLE_SEL)
        for i,(title,width) in enumerate([('작업 시간',165),('종류',100),('상태',65),('처리 결과',405)]):
            records.InsertColumn(i,title,width=width)
        box.Add(records,1,wx.EXPAND|wx.LEFT|wx.RIGHT,8)
        items=[]
        def refresh(event=None):
            items[:]=activity.history(day.Value.strip(),mode.StringSelection if mode.Selection else '')
            records.DeleteAllItems()
            for i,(stamp,kind,ok,msg,files) in enumerate(items):
                records.InsertItem(i,stamp)
                records.SetItem(i,1,kind)
                records.SetItem(i,2,'완료' if ok else '실패')
                records.SetItem(i,3,msg)
        def open_item(action):
            i=records.GetFirstSelected()
            if i<0:
                return
            _,kind,ok,_,files=items[i]
            if action=='재시도':
                if ok or kind not in activity.MODES[:6]:
                    return wx.MessageBox('실패한 수집 작업을 선택하세요.')
                dlg.EndModal(wx.ID_OK)
                wx.CallAfter(owner.run,kind)
                return
            paths=[Path(p) for p in json.loads(files) if Path(p).is_file()]
            if not paths:
                return wx.MessageBox('저장된 파일을 찾지 못했습니다.')
            if action=='폴더 열기':
                return os.startfile(paths[0].parent)
            with wx.SingleChoiceDialog(dlg,'열 파일을 선택하세요.',action,[str(p) for p in paths]) as pick:
                if pick.ShowModal()==wx.ID_OK:
                    os.startfile(paths[pick.Selection])
        line=row()
        for name in ('파일 열기','폴더 열기','재시도'):
            button=wx.Button(dlg,label=name)
            button.Bind(wx.EVT_BUTTON,lambda e,n=name:open_item(n))
            line.Add(button,0,wx.RIGHT,6)
        line.AddStretchSpacer()
        line.Add(wx.Button(dlg,wx.ID_CANCEL,'닫기'))
        day.Bind(wx.EVT_TEXT,refresh)
        mode.Bind(wx.EVT_CHOICE,refresh)
        refresh()
        dlg.ShowModal()


def choose(owner,mode,items):
    if not items:
        raise ValueError('처리할 기존 탭이 없습니다. 화면과 인증 상태를 확인하세요.')
    done=threading.Event()
    selected=set()
    def show():
        try:
            labels=[f'{i+1}. {name}' for i,(_,name) in enumerate(items)]
            single=mode=='장바구니'
            cls=wx.SingleChoiceDialog if single else wx.MultiChoiceDialog
            with cls(owner,'처리할 기존 탭을 선택하세요.',mode+' · 대상 선택',labels) as dialog:
                if not single:
                    dialog.SetSelections([])
                if dialog.ShowModal()==wx.ID_OK:
                    indices=[dialog.Selection] if single else dialog.GetSelections()
                    selected.update(items[i][0] for i in indices)
        finally:
            done.set()
    wx.CallAfter(show)
    done.wait()
    return selected


class Tasks:
    def progress(self,stage,done,total,failed):
        if total:
            self.gauge.SetValue(min(100,100*done//total))
        else:
            self.gauge.Pulse()
        self.status.SetLabel(f'{stage} · {done} / {total or "확인 중"} · 성공 {max(0,done-failed)} · 실패 {failed}')

    def run_ui_job(self,stage,task,finish):
        if self.busy:
            return
        self.busy=True
        self.status.SetLabel(stage+' 진행 중')
        def end(result,error):
            self.busy=False
            if error:
                self.status.SetLabel(stage+' 실패 · '+error)
                return
            self.status.SetLabel(stage+' 완료')
            finish(result)
        def worker():
            try:
                result=task()
            except Exception as exc:
                logging.warning('%s 실패 %s',stage,type(exc).__name__)
                wx.CallAfter(end,None,type(exc).__name__)
            else:
                wx.CallAfter(end,result,None)
        threading.Thread(target=worker,daemon=True).start()

    def setup_link(self):
        if self.busy:
            return
        if not bridge.register():
            return wx.MessageBox('사용자별 연결 등록에 실패했습니다.')
        wx.MessageBox('웨일 whale://extensions 또는 크롬 chrome://extensions 에서 개발자 모드를 켜고 '
                      '압축해제된 확장 프로그램을 로드합니다. 열리는 Connector 폴더를 선택한 뒤 '
                      '확장 아이콘을 눌러 ON 표시를 확인하세요.','연결 안내')
        os.startfile(bridge.EXT)

    def link_status(self):
        def show(peers):
            lines=[p['product']+' · 연결됨 · 확장 '+p['version']+' · 사이트 탭 '+str(p['count'])+'개'
                   for p in peers.values()]
            if not lines:
                lines=['연결 없음 · 연결 안내에서 설치 후 확장 아이콘을 누르세요.']
            wx.MessageBox(chr(10).join(lines),'기존 탭 연결 진단')
        self.run_ui_job('연결 진단',bridge.connected,show)

    def ordinary(self):
        import ctypes
        active=ctypes.windll.user32.GetForegroundWindow()
        def show(rows):
            rows.sort(key=lambda t:(t['handle']!=active,not t['selected']))
            if not rows:
                return wx.MessageBox('지원하는 탭이 없습니다. 연결 안내를 확인하세요.')
            labels=[('● ' if t['selected'] else '')+t['name'][:95] for t in rows]
            with wx.SingleChoiceDialog(self,'탭을 선택한 후 저장할 영역을 드래그하세요.',
                                       '기존 창 · 영역 캡처',labels) as dlg:
                if dlg.ShowModal()!=wx.ID_OK:
                    return
                item=rows[dlg.Selection]
            try:
                if not windows.activate(item):
                    raise RuntimeError()
            except Exception:
                return wx.MessageBox('탭을 활성화하지 못했습니다. 해당 창에서 영역 선택 단축키를 사용하세요.')
            self.region(item['handle'])
        self.run_ui_job('기존 창 조회',windows.tabs,show)

    def diagnostic(self):
        def preview(text):
            with wx.Dialog(self,title='진단 ZIP 미리보기 · 진단.json 한 파일만 포함',size=(620,490)) as dlg:
                box=wx.BoxSizer(wx.VERTICAL)
                dlg.SetSizer(box)
                box.Add(wx.TextCtrl(dlg,value=text,style=wx.TE_MULTILINE|wx.TE_READONLY),1,wx.EXPAND|wx.ALL,10)
                line=wx.BoxSizer(wx.HORIZONTAL)
                line.Add(wx.Button(dlg,wx.ID_OK,'ZIP 저장'))
                line.Add(wx.Button(dlg,wx.ID_CANCEL,'취소'))
                box.Add(line,0,wx.ALIGN_RIGHT|wx.ALL,8)
                if dlg.ShowModal()==wx.ID_OK:
                    dest=self.output('업무도구_진단.zip',activity.support_zip(text))
                    os.startfile(dest.parent)
        self.run_ui_job('진단',lambda:activity.diagnostic(self.web,(ROOT/'desktop.log').read_text(encoding='utf8',errors='replace')),preview)

    def idle(self):
        return not self.busy and not self.files and not self.IsIconized() and not any(
            w!=self and w.IsShown() for w in wx.GetTopLevelWindows())

    def check(self,manual=False):
        if self.checking:
            return
        if self.staged:
            return self.promote()
        if not manual and not self.idle():
            wx.CallLater(15000,self.check)
            return
        self.checking=True
        if manual:
            self.status.SetLabel('업데이트 확인 중')
        def end(result,error):
            if not self:
                return
            self.checking=False
            if result:
                self.staged=result
                self.promote()
            elif manual and not self.busy:
                self.status.SetLabel(error or '현재 버전이 최신입니다.')
        def worker():
            try:
                result=update.check_update(manual)
            except Exception as exc:
                logging.warning('업데이트 실패 %s',type(exc).__name__)
                wx.CallAfter(end,None,'업데이트 확인 실패 · '+type(exc).__name__)
            else:
                wx.CallAfter(end,result,None)
        threading.Thread(target=worker,daemon=True).start()

    def promote(self):
        if not self or not self.staged:
            return
        if not self.idle():
            if not self.busy:
                self.status.SetLabel('업데이트 준비 완료 · 편집 종료 및 목록 비우기 후 자동 재시작')
            wx.CallLater(10000,self.promote)
            return
        update.request_switch(*self.staged)
        self.staged=None
        self.Close()

    def revert(self):
        folder=update.previous()
        if not folder:
            return os.startfile('https://github.com/'+update.REPO+'/releases')
        if not self.idle():
            return wx.MessageBox('편집을 종료하고 목록을 비워 주세요.')
        if wx.MessageBox('이전 버전으로 다시 시작할까요?','버전 복구',wx.YES_NO)==wx.YES:
            update.request_switch(folder,VERSION,True)
            self.Close()
