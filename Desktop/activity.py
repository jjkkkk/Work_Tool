"""Local activity records and allowlisted support reports."""
import io
import json
import platform
import re
import sqlite3
import zipfile
from contextlib import closing
from pathlib import Path
from datetime import datetime
from documents import ROOT, VERSION

DB = ROOT/'history.db'
MODES = ('장바구니','함께','통합','개별','자동','결의서','기존 창','직접선택','내보내기','업데이트')


def database():
    db=sqlite3.connect(DB)
    db.execute('''CREATE TABLE IF NOT EXISTS jobs (
        stamp TEXT, mode TEXT, ok INTEGER, message TEXT, files TEXT)''')
    return db


def record(mode, ok, message, files):
    with closing(database()) as db, db:
        db.execute('INSERT INTO jobs VALUES(?,?,?,?,?)',
                   (datetime.now().isoformat(' ',timespec='seconds'),mode,int(ok),
                    message[:180],json.dumps([str(f) for f in files])))
        db.execute("""DELETE FROM jobs WHERE stamp < datetime('now','localtime','-180 days')
                      OR rowid NOT IN (SELECT rowid FROM jobs ORDER BY rowid DESC LIMIT 2000)""")


def history(day='',mode=''):
    with closing(database()) as db:
        return db.execute("""SELECT stamp,mode,ok,message,files FROM jobs
                 WHERE stamp LIKE ? AND (mode=? OR ?='') ORDER BY rowid DESC""",
                 (day+'%',mode,mode)).fetchall()


def diagnostic(web,log):
    info={'앱':VERSION,'Windows':platform.version(),'브라우저':web.config['browser'],
          '전용 연결':'연결 안 됨','브라우저 버전':'확인 불가'}
    try:
        pages=web.pages()
        info['전용 연결']='연결됨'
        if pages:
            version=pages[0].call('Browser.getVersion')
            found=re.search(r'(?:Whale|Chrome|Edg)/([0-9.]+)',version.get('product',''))
            if found:
                info['브라우저 버전']=found[1]
    except Exception:
        pass
    # Never copy arbitrary log text, paths, URLs, file names or history payloads.
    stages=('전용 브라우저 연결','주문 탭 확인','브라우저 연결','상품 감지','상품 사진',
            '대상 화면','영수증 목록','영수증 상세','사업자 확인','영수증 PDF 수집',
            '영수증 파일 저장','영수증','사진','장바구니 로딩','상품 화면 준비')+MODES
    events=[]
    for line in log.splitlines()[-500:]:
        m=re.match(r'^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d),\d+ ([0-9.]+) (.*)$',line)
        if not m:
            continue
        stamp,version,text=m.groups()
        stage=next((s for s in stages if text.startswith(s+' ')),None)
        errors=re.findall(r'\b(?:[A-Za-z]{1,40}Error|BadZipFile|TimeoutException)\b',text)
        retry=re.search(r'실패 항목 재시도 ([123])/3',text)
        if retry:
            events.append([stamp,version,'재시도 '+retry[1]+'/3'])
        elif stage and (errors or '실패' in text or '시작' in text or '완료' in text):
            events.append([stamp,version,stage,errors or ('실패' if '실패' in text else '완료' if '완료' in text else '시작')])
    info['최근 단계 및 오류']=events[-100:]
    return json.dumps(info,ensure_ascii=False,indent=2)


def support_zip(text):
    buf=io.BytesIO()
    with zipfile.ZipFile(buf,'w',zipfile.ZIP_DEFLATED) as z:
        z.writestr('진단.json',text.encode('utf8'))
    return buf.getvalue()
