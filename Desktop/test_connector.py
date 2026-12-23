"""Synthetic Chromium profile with a real unpacked connector and native message relay."""
import os
import sys
import tempfile

import unittest
import json
import shlex
from pathlib import Path
from playwright.sync_api import sync_playwright
import bridge

def launch(pw,root):
    src=Path(__file__).resolve().parent
    ext=src/'Connector'
    if os.name=='nt':
        ext=Path(os.environ['WT_TEST_EXT'])
        return pw.chromium.launch_persistent_context(str(root/'mock'),channel='chromium',
                 args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)])
    host=root/'relay'
    host.write_text('#!/bin/sh\nexec '+shlex.join([sys.executable,str(src/'bridge.py')])+' "$@"\n')
    host.chmod(0o700)
    manifest=root/'.config/chromium/NativeMessagingHosts'/f'{bridge.NAME}.json'
    manifest.parent.mkdir(parents=True,exist_ok=True)
    manifest.write_text(json.dumps(dict(name=bridge.NAME,type='stdio',description='test',
                                     path=str(host),allowed_origins=[bridge.ORIGIN])))
    return pw.chromium.launch_persistent_context(str(root/'mock'),executable_path='/usr/lib/chromium/chromium',
        env=dict(os.environ,HOME=str(root),XDG_CONFIG_HOME=str(root/'.config'),LOCALAPPDATA=str(bridge.ROOT.parent)),
        ignore_default_args=['--disable-extensions'],args=['--no-sandbox','--enable-logging=stderr','--disable-extensions-except='+str(ext),'--load-extension='+str(ext)])

def ready(context):
    for _ in range(60):
        if peers:=bridge.connected():
            return next(iter(peers))
        context.pages[0].wait_for_timeout(100)
    raise AssertionError([w.url for w in context.service_workers])


class TestConnection(unittest.TestCase):
    def test_guard(self):
        with tempfile.TemporaryDirectory() as d,sync_playwright() as pw:
            ctx=launch(pw,Path(d))
            page=ctx.pages[0]
            ctx.route('**/*',lambda r:r.fulfill(content_type='text/html; charset=utf-8',
                           body='<button role="checkbox">상품</button>장바구니'))
            page.goto('https://shopping.naver.com/cart')
            other=ctx.new_page()
            other.goto('https://shopping.naver.com/other')
            key=ready(ctx)
            items=bridge.request(key,'list',mode='장바구니')
            self.assertEqual(len(items),1)
            tab=items[0]['id']
            bridge.request(key,'begin',ids=[tab])
            bridge.request(key,'call',id=tab,method='Page.bringToFront',params={})
            bridge.request(key,'end',restore=True)
            self.assertTrue(other.evaluate('!document.hidden'))
            for msg in ['로그인이 필요합니다','본인인증','보호조치','보안문자','알 수 없는 페이지']:
                bridge.request(key,'list',mode='장바구니')
                bridge.request(key,'begin',ids=[tab])
                page.evaluate('s=>document.body.innerText=s',msg)
                with self.assertRaises(bridge.StopTask):
                    bridge.request(key,'pages')
                bridge.request(key,'end',restore=False)
                page.reload()
            ctx.close()
