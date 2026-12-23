import io
import hashlib
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from zipfile import ZipFile
os.environ.setdefault('LOCALAPPDATA',tempfile.gettempdir())
from PIL import Image
from pypdf import PdfReader
import activity
import update
from browser import Browser


class Desktop110(unittest.TestCase):
    def setUp(self):
        folder=tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root=Path(folder.name)
        self.web=Browser(dict(folder=str(self.root),browser='Chrome'),Mock())

    def test_history(self):
        with patch.object(activity,'DB',self.root/'activity.db'):
            activity.record('결의서',True,'완료',[self.root/'sample.pdf'])
            activity.record('함께',False,'실패',[])
            self.assertEqual(len(activity.history()),2)
            row=activity.history(mode='결의서')[0]
            self.assertEqual(len(activity.history(row[0][:10],'결의서')),1)
            self.assertIn('sample.pdf',row[-1])
            self.assertEqual(activity.history('2000-01'),[])

    def test_report(self):
        self.web.pages=Mock(side_effect=ConnectionError('secret'))
        log='2026-01-01 19:04:00,120 1.1.0 영수증 목록 · TimeoutError · 원인 TimeoutError secret https://test/12345678'
        text=activity.diagnostic(self.web,log)
        self.assertIn('TimeoutError',text)
        self.assertNotIn('secret',text)
        self.assertNotIn('12345678',text)
        with ZipFile(io.BytesIO(activity.support_zip(text))) as z:
            self.assertEqual(z.namelist(),['진단.json'])
            self.assertEqual(z.read('진단.json').decode(),text)

    def test_target_bundle(self):
        web=self.web
        tabs=[]
        for i in range(3):
            p=Mock()
            p.info={'id':str(i),'title':'order'}
            p.js.return_value=str(10000000+i)
            tabs.append(p)
        web.pages=Mock(return_value=tabs)
        self.assertEqual(len(web.sources('naver.com')),3)
        web.selected={'1','2'}
        def photo(page,n):
            out=web.orders_root/n/(n+'_상품01.png')
            out.parent.mkdir(parents=True,exist_ok=True)
            Image.new('RGB',(300,90),'blue').save(out)
            web.completed[n,0]=out
        def receipt(page,n,mode):
            out=web.orders_root/n/(n+'_통합영수증01.pdf')
            Image.new('RGB',(100,250),'white').save(out)
            web.completed[n,'test']=out
        web.images=photo
        web.receipt=receipt
        web.progress=Mock()
        web.orders('함께')
        self.assertEqual(web.errors,[])
        self.assertEqual(web.progress.call_args.args[1:],(2,2,0))
        self.assertFalse((web.orders_root/'10000000').exists())
        bundles=list(web.orders_root.rglob('*주문합본.pdf'))
        self.assertEqual(len(bundles),2)
        for f in bundles:
            self.assertEqual(len(PdfReader(f).pages),2)
        old=self.root/'already.pdf'
        old.write_bytes(b'same')
        self.assertEqual(web.save_once('reuse',old,lambda:b'same'),old)
        self.assertNotEqual(web.save_once('new',old,lambda:b'new'),old)

    def test_archive(self):
        with patch.object(update,'ROOT',self.root):
            with self.assertRaises(ValueError):
                update.install(b'bad',{},'1.2.0')
            for bad in (True,False):
                buf=io.BytesIO()
                with ZipFile(buf,'w') as z:
                    for name in ['WorkToolkit.exe','runtime/desktop.py','runtime/pythonw.exe','runtime/update.py']:
                        z.writestr(name,b'fixture')
                    if bad:
                        z.writestr('../escape','no')
                data=buf.getvalue()
                asset={'digest':'sha256:'+hashlib.sha256(data).hexdigest()}
                if bad:
                    with self.assertRaises(ValueError):
                        update.install(data,asset,'1.2.0')
                else:
                    self.assertTrue((update.install(data,asset,'1.2.0')/'WorkToolkit.exe').exists())

    def test_recovery(self):
        with patch.multiple(update,ROOT=self.root,ACTIVE=self.root/'active',BLOCK=self.root/'block',
                            PREVIOUS=self.root/'previous',launch=Mock()):
            update.launch.return_value.poll.return_value=1
            update.switch(self.root/'broken','1.2.0')
            self.assertEqual(update.launch.call_args.args[0],update.CURRENT)
            self.assertEqual(update.BLOCK.read_text(),'1.2.0')
            self.assertFalse(update.ACTIVE.exists())
            def start(folder,env):
                Path(env['WT_READY']).touch()
                return Mock(poll=lambda:None)
            update.launch.side_effect=start
            update.switch(self.root/'good','1.2.0')
            self.assertTrue(update.ACTIVE.exists())
            self.assertTrue(update.PREVIOUS.exists())
            self.assertFalse(update.BLOCK.exists())
