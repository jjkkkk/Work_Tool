"""Run with synthetic local responses only."""
from concurrent.futures import ThreadPoolExecutor
import io
import base64
import tempfile
import os
from pathlib import Path
import unittest
from playwright.sync_api import sync_playwright
from pypdf import PdfReader, PdfWriter
os.environ.setdefault("LOCALAPPDATA",tempfile.gettempdir())
from browser import Browser
from test_connector import launch,ready


class Collection(unittest.TestCase):
    def test_http(self):
        self.collect(True)

    def test_generated(self):
        self.collect(False)

    def collect(self,http):
        with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw, ThreadPoolExecutor(1) as worker:
            root=Path(folder)
            web=Browser(dict(browser='Chrome',folder=folder,aliases='활동=과학'),lambda path:None)
            web.session='sample'
            context=launch(pw,root)
            ready(context)
            context.on('page',lambda p:print('new synthetic tab',len(context.pages),flush=True))
            def serve(route):
                url=route.request.url
                if url.endswith('.pdf'):
                    writer=PdfWriter()
                    writer.add_blank_page(width=350+int(url[-5]),height=420)
                    buffer=io.BytesIO()
                    writer.write(buffer)
                    return route.fulfill(content_type='application/pdf',body=buffer.getvalue())
                if 'ecount.com' in url:
                    body='제목 활동 10월 <a href="/ref2.pdf">증빙.pdf</a>' if url.endswith('ref') else (
                        '지출결의서 문서번호 1234567'+url[-1]+'<p>제목 활동 10월</p><p><a href="/ref">참조기안서</a></p><a href="/doc1.pdf">첨부.pdf</a>')
                elif url.endswith('/card'):
                    data=io.BytesIO()
                    writer=PdfWriter()
                    writer.add_blank_page(width=200,height=300)
                    writer.write(data)
                    encoded=base64.b64encode(data.getvalue()).decode()
                    body=f"""<main>판매자 정보 사업자등록번호 123-45-67890 가맹점 정보 사업자등록번호 999-99-99999</main>
                    <button onclick="const a=document.createElement('a');a.href='data:application/pdf;base64,{encoded}';a.download='receipt.pdf';a.click()">PDF로 저장</button>"""
                else:
                    body="""주문상세<p>주문번호 1234567890</p><a href="/one/card" target="_blank">카드영수증</a>
                    <a href="/two/card" target="_blank">카드영수증</a>
                    <a href="/integrated/card" target="_blank">통합카드영수증</a>"""
                if url.endswith('orderOther'):
                    body=body.replace('1234567890','9999999999')
                if http and url.endswith('/card'):
                    body=body.replace('data:application/pdf;base64,'+encoded,'/ref2.pdf')
                route.fulfill(content_type='text/html; charset=utf-8',body=body)
            context.route('**/*',serve)
            first=context.pages[0]
            first.goto('https://example.ecount.com/doc1')
            context.new_page().goto('https://example.ecount.com/doc2')
            context.new_page().goto('https://pay.naver.com/order')
            context.new_page().goto('https://pay.naver.com/orderOther')
            def selected():
                available=web.candidates('자동')
                self.assertEqual(len(available),2)
                chosen={key for key,label in available if '1234567890' in label}
                self.assertEqual(len(chosen),1)
                web.perform('자동',chosen)
            first.wait_for_timeout(600)
            expense=lambda:web.perform('결의서',{i for i,_ in web.candidates('결의서')})
            for task in ([selected,expense] if http else [expense,selected]):
                future=worker.submit(task)
                while not future.done():
                    first.wait_for_timeout(100)
                if future.exception():
                    print('mock pages',[(p.url,p.is_closed()) for p in context.pages],flush=True)
                    print('mock tabs',context.service_workers[0].evaluate("async()=> (await chrome.tabs.query({})).map(t=>[t.id,t.openerTabId,t.url,t.status,t.pendingUrl])"),flush=True)
                future.result()
                self.assertFalse(web.errors,web.errors)
            self.assertEqual(len(list(root.glob('지결서*/*.pdf'))),2)
            for path in root.glob('지결서*/*.pdf'):
                self.assertEqual(len(PdfReader(path).outline),4)
            self.assertEqual(len(list(root.glob('네이버 주문/1234567890/*통합*.pdf'))),1)
            self.assertFalse((root/'네이버 주문'/'9999999999').exists())
            context.close()


if __name__=='__main__':
    unittest.main()
