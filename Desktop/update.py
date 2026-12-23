"""Install alongside the old app. Promote a release only after its UI reports ready."""
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen
from zipfile import ZipFile
from documents import VERSION, ROOT

REPO='jjkkkk/Work_Tool'
CURRENT=Path(__file__).resolve().parents[1]
ACTIVE=ROOT/'active.json'
PREVIOUS=ROOT/'previous.txt'
BLOCK=ROOT/'failed-version.txt'


def write(path,text):
    tmp=path.with_suffix('.new')
    tmp.write_text(text,encoding='utf8')
    tmp.replace(path)


def install(data,asset,version):
    if asset.get('digest')!='sha256:'+hashlib.sha256(data).hexdigest():
        raise ValueError('업데이트 검증 실패')
    folder=Path(tempfile.mkdtemp(prefix='release-'+version+'-',dir=ROOT))
    try:
        with ZipFile(io.BytesIO(data)) as package:
            needed={'WorkToolkit.exe','runtime/desktop.py','runtime/pythonw.exe','runtime/update.py'}
            if not needed.issubset(package.namelist()) or any(
                    '..' in p.split('/') or ':' in p or '\\' in p or p.startswith('/')
                    for p in package.namelist()) or package.testzip():
                raise ValueError('설치 파일 검사 실패')
            package.extractall(folder)
        return folder
    except Exception:
        shutil.rmtree(folder,ignore_errors=True)
        raise


def check_update(manual=False):
    with urlopen(f'https://api.github.com/repos/{REPO}/releases',timeout=15) as response:
        releases=json.load(response)
    for release in releases:
        tag=release['tag_name']
        if not re.fullmatch(r'desktop-v\d+\.\d+\.\d+',tag) or release['prerelease'] or release['draft']:
            continue
        version=tag.split('-v')[1]
        if tuple(map(int,version.split('.'))) <= tuple(map(int,VERSION.split('.'))):
            continue
        if not manual and BLOCK.exists() and BLOCK.read_text()==version:
            return None
        for asset in release['assets']:
            name=f'WorkToolkitDesktop-{version}-win64.zip'
            if asset['name']!=name:
                continue
            url=f'https://github.com/{REPO}/releases/download/{tag}/{name}'
            with urlopen(url,timeout=90) as response:
                data=response.read()
            return install(data,asset,version),version
    return None


def redirect():
    if os.getenv('WT_READY') or os.getenv('WT_KEEP') or os.getenv('WORKTOOLKIT_SMOKE'):
        return
    try:
        folder,version=json.loads(ACTIVE.read_text(encoding='utf8'))
        dest=Path(folder)
        if dest.parent==ROOT and dest!=CURRENT and dest.name.startswith('release-') and (
                tuple(map(int,version.split('.')))>tuple(map(int,VERSION.split('.')))):
            subprocess.Popen([str(dest/'WorkToolkit.exe')])
            sys.exit(0)
    except (OSError,ValueError,TypeError):
        pass


def request_switch(folder,version,restore=False):
    subprocess.Popen([sys.executable,str(Path(__file__).resolve()),str(os.getpid()),
                      str(folder),version,'restore' if restore else 'install'])


def previous():
    if PREVIOUS.exists():
        folder=Path(PREVIOUS.read_text(encoding='utf8')).parent
        if (folder/'WorkToolkit.exe').is_file() and folder!=CURRENT:
            return folder


def launch(folder,env):
    return subprocess.Popen([str(folder/'runtime/pythonw.exe'),str(folder/'runtime/desktop.py')],
                            cwd=folder,env=env)


def switch(folder,version,restore=False):
    marker=ROOT/('ready-'+str(os.getpid()))
    marker.unlink(missing_ok=True)
    env=dict(os.environ,WT_KEEP='1')
    try:
        if restore:
            write(BLOCK,VERSION)
            ACTIVE.unlink(missing_ok=True)
            launch(folder,env)
            return
        proc=launch(folder,dict(env,WT_READY=str(marker)))
        for _ in range(120):
            if proc.poll() is not None:
                break
            if marker.exists():
                write(PREVIOUS,str(CURRENT/'WorkToolkit.exe'))
                write(ACTIVE,json.dumps([str(folder),version]))
                BLOCK.unlink(missing_ok=True)
                return
            time.sleep(.25)
        if proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=5)
    except OSError:
        pass
    finally:
        marker.unlink(missing_ok=True)
    write(BLOCK,version)
    launch(CURRENT,env)


if __name__=='__main__':
    import ctypes
    kernel=ctypes.windll.kernel32
    kernel.OpenProcess.restype=ctypes.c_void_p
    handle=kernel.OpenProcess(0x100000,False,int(sys.argv[1]))
    if handle and kernel.WaitForSingleObject(ctypes.c_void_p(handle),60000)!=0:
        sys.exit(1)
    switch(Path(sys.argv[2]),sys.argv[3],sys.argv[4]=='restore')
