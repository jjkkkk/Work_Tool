"""Native Messaging relay. No TCP listener, no pickle and no browser launch."""
import json
import os
import secrets
import struct
import sys
import threading
import queue
from multiprocessing.connection import Listener,Client
from pathlib import Path

ROOT=Path(os.getenv('LOCALAPPDATA',Path.home()))/'WorkToolkitDesktop'
LINKS=ROOT/'links'
ID='phbaggcijhlcdeofeoielhahlfacefii'
ORIGIN='chrome-extension://'+ID+'/'
NAME='kr.worktoolkit.tabs'
HERE=Path(__file__).resolve().parent
EXT=HERE.parent/'Connector'


class StopTask(ValueError):
    pass


def register():
    import winreg
    host=HERE.parent/'WorkToolkitHost.exe'
    if not host.exists():
        raise FileNotFoundError()
    manifest=ROOT/(NAME+'.json')
    data=dict(name=NAME,description='WorkToolkit Desktop',path=str(host),type='stdio',allowed_origins=[ORIGIN])
    tmp=manifest.with_suffix('.tmp')
    tmp.write_text(json.dumps(data),encoding='utf8')
    tmp.replace(manifest)
    success=[]
    for vendor in ('Chromium',r'Google\Chrome',r'Naver\Naver Whale',r'Naver\Whale',r'Microsoft\Edge'):
        try:
            key='Software\\'+vendor+'\\NativeMessagingHosts\\'+NAME
            with winreg.CreateKey(winreg.HKEY_CURRENT_USER,key) as k:
                winreg.SetValueEx(k,'',0,winreg.REG_SZ,str(manifest))
            success.append(vendor)
        except OSError:
            continue
    return success


def address(key):
    if not (len(key)==32 and all(c in '0123456789abcdef' for c in key)):
        raise ValueError('잘못된 연결 ID')
    if os.name=='nt':
        return r'\\.\pipe\wt-'+key
    return str(LINKS/key)


def send_native(data):
    raw=json.dumps(data,ensure_ascii=False).encode()
    if len(raw)>950000:
        raise ValueError()
    sys.stdout.buffer.write(struct.pack('<I',len(raw))+raw)
    sys.stdout.buffer.flush()


def serve():
    if sys.argv[1:2]!=[ORIGIN]:
        return
    if os.name=='nt':
        import msvcrt
        for stream in (sys.stdin,sys.stdout):
            msvcrt.setmode(stream.fileno(),os.O_BINARY)
    LINKS.mkdir(parents=True,exist_ok=True,mode=0o700)
    key=secrets.token_hex(16)
    marker=LINKS/(key+'.link')
    secret=secrets.token_bytes(32)
    replies=queue.Queue()
    def read():
        try:
            while True:
                n,=struct.unpack('<I',sys.stdin.buffer.read(4))
                if n>64000000:
                    break
                packet=sys.stdin.buffer.read(n)
                if len(packet)!=n:
                    break
                replies.put(packet)
        finally:
            marker.unlink(missing_ok=True)
            os._exit(0)
    with Listener(address(key),authkey=secret) as listener:
        marker.write_bytes(secret)
        threading.Thread(target=read,daemon=True).start()
        send_native({'op':'hello'})
        while True:
            try:
                with listener.accept() as peer:
                    msg=json.loads(peer.recv_bytes(950000))
                    send_native(msg)
                    peer.send_bytes(replies.get(timeout=85))
            except queue.Empty:
                marker.unlink(missing_ok=True)
                return
            except (OSError,EOFError,ValueError):
                continue


def request(key,op,**args):
    try:
        secret=(LINKS/(key+'.link')).read_bytes()
        with Client(address(key),authkey=secret) as peer:
            peer.send_bytes(json.dumps(dict(op=op,**args),ensure_ascii=False).encode())
            if not peer.poll(90):
                raise TimeoutError()
            result=json.loads(peer.recv_bytes(64000000))
    except (OSError,EOFError,ValueError) as exc:
        raise StopTask('연결이 끊겼습니다. 확장 아이콘과 탭을 확인한 뒤 직접 실행하세요.') from exc
    if result.get('error') and os.getenv('WT_TEST_EXT'):
        print('Connector:',op,args.get('method',''),result.get('error'),result.get('frame'),flush=True)
    if result.get('error')=='auth':
        raise StopTask('로그인·인증·보호 화면 또는 확인 불가 상태입니다. 전체 작업을 중단했습니다.')
    if result.get('error'):
        raise StopTask('탭 변경·권한 또는 연결 오류로 중단했습니다. 탭과 확장 권한을 확인하세요.')
    return result['value']


def connected():
    peers={}
    for path in LINKS.glob('*.link'):
        try:
            peers[path.stem]=request(path.stem,'status')
        except StopTask:
            continue
    return peers


if __name__=='__main__':
    serve()
