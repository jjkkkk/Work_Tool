import tempfile
import os
import sys
import unittest
from pathlib import Path
from zipfile import ZipFile

temp=tempfile.TemporaryDirectory()
os.environ.setdefault('LOCALAPPDATA',temp.name)
from documents import merge, archive, title, publish, PdfReader, Image, settings, save_settings
from browser import Browser
from test_connector import launch, ready


class TestDocuments(unittest.TestCase):
    def test_files(self):
        folder=Path(temp.name)
        files=[]
        for i in range(4):
            path=folder/f'{i}.png'
            Image.new('RGB',(50,50),(10*i,20,0)).save(path)
            files.append(path)
        pdf=merge(files,folder/'문서.pdf')
        reader=PdfReader(pdf)
        self.assertEqual(len(reader.pages),4)
        self.assertEqual([x.title for x in reader.outline],['0','1','2','3'])
        self.assertNotEqual(pdf,publish(pdf,b'duplicate'))
        with self.assertRaises(ValueError):
            merge([pdf,pdf],folder/'dup.pdf')
        self.assertIsNone(ZipFile(archive(files,folder/'test.zip')).testzip())
        self.assertEqual(title('123','과학동아리 10월','과학동아리=과학'),'지결서123 과학 10')
        save_settings({'margin':15})
        self.assertEqual(settings()['margin'],15)

    def test_browser(self):
        from playwright.sync_api import sync_playwright
        with sync_playwright() as pw:
            root=Path(temp.name)
            web=Browser(dict(browser='Chrome',folder=str(root),aliases=''),lambda path:None)
            web.session='test'
            context=launch(pw,root)
            ready(context)
            page=context.pages[0]
            page.route('https://shopping.naver.com/cart',lambda route:route.fulfill(content_type='text/html; charset=utf-8',body=
                '<style>article{width:500px;height:200px}img{width:90px;height:90px}</style>'+
                ''.join(f'<article><button data-shp-area-id="pdselect" role="checkbox" aria-checked="{str(i<6).lower()}">상품</button><img>제품 {i} 120원</article>' for i in range(17))+'<button>주문하기 6</button>'))
            page.goto('https://shopping.naver.com/cart')
            page.wait_for_timeout(600)
            chosen={i for i,name in web.candidates('장바구니')}
            web.perform('장바구니',chosen)
            self.assertEqual(len(web.completed),6)
            web.perform('장바구니',chosen,True)
            self.assertEqual(len(list((root/'장바구니_test').glob('*.png'))),6)
            context.close()


if __name__=='__main__':
    unittest.main()
