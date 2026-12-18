"""Regression cases for Desktop 1.0.1 using synthetic inputs."""
import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

os.environ.setdefault('LOCALAPPDATA',tempfile.gettempdir())
from documents import merge, Image, PdfReader
from browser import Browser


class Regression(unittest.TestCase):
    def test_layout(self):
        with tempfile.TemporaryDirectory() as tmp:
            files=[]
            for i in range(18):
                path=Path(tmp)/f'100_상품{i:02}.png'
                Image.new('RGB',(1000,160),(i,64,100)).save(path)
                files.append(path)
            receipt=merge([files[0]],Path(tmp)/'receipt.pdf')
            def read(items,**kwargs):
                return PdfReader(io.BytesIO(merge(items,None,**kwargs)))
            doc=read([receipt]+files)
            self.assertEqual(len(doc.pages),4)
            self.assertEqual(len(doc.outline),19)
            self.assertEqual(doc.get_destination_page_number(doc.outline[-1]),3)
            self.assertLess(len(read(files,scale=60).pages),3)
            long=Path(tmp)/'100_상품19.png'
            Image.new('RGB',(300,4800),'orange').save(long)
            other=Path(tmp)/'101_상품01.png'
            Image.new('RGB',(900,110),'blue').save(other)
            self.assertEqual(len(read([files[0],long,files[1],other]).pages),4)
            self.assertEqual(len(read([files[1],files[0]],margin=20).pages),1)
            self.assertTrue(all(p.exists() for p in files))

    def web(self):
        return Browser(dict(folder='.',browser='Chrome'),Mock())

    def test_reconnect(self):
        web=self.web()
        web.pages=Mock(side_effect=[ConnectionRefusedError(),[]])
        web.launch=Mock()
        web.connect(True)
        web.launch.assert_called_once_with('https://shopping.naver.com/cart')

    @patch('browser.time.sleep')
    def test_retry(self,sleep):
        web=self.web()
        tab=Mock()
        tab.js.return_value='123456789'
        web.pages=Mock(return_value=[tab])
        web.images=Mock()
        web.receipt=Mock(side_effect=[TimeoutError()]*4+[None])
        web.collect('함께')
        self.assertEqual(web.receipt.call_count,4)
        self.assertTrue(web.errors)
        web.collect('함께',True)
        self.assertFalse(web.errors)
        web.images.assert_called_once()
        self.assertEqual(sleep.call_count,3)
