"""Build the portable Windows distribution with CPython, wx and Zig."""
import hashlib
import os
import subprocess
import sys
from pathlib import Path
from urllib.request import urlretrieve
from zipfile import ZipFile,ZIP_DEFLATED

src=Path(__file__).resolve().parent
build=Path(sys.argv[1]).resolve()
build.mkdir(parents=True,exist_ok=True)
runtime=build/'app'
if not runtime.exists():
    urlretrieve('https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip',build/'py.zip')
    ZipFile(build/'py.zip').extractall(runtime)
    subprocess.run([sys.executable,'-m','pip','install','--target',str(runtime),'--platform','win_amd64',
                    '--python-version','3.12','--only-binary=:all:','--no-deps','wxPython==4.2.3','pillow==11.3.0',
                    'pypdfium2==5.15.2','pypdf==6.6.2','msvc-runtime==14.51.36231'],check=True)
subprocess.run([os.environ.get('ZIG','zig'),'cc','-target','x86_64-windows-gnu','-Os','-municode',
                '-Wl,--subsystem,windows',str(src/'launcher.c'),'-o',str(build/'WorkToolkit.exe'),'-luser32'],check=True)
subprocess.run([os.environ.get('ZIG','zig'),'cc','-target','x86_64-windows-gnu','-Os','-municode',
                str(src/'native.c'),'-o',str(build/'WorkToolkitHost.exe')],check=True)
dest=build/'WorkToolkitDesktop-1.2.0-win64.zip'
with ZipFile(dest,'w',ZIP_DEFLATED) as package:
    package.write(build/'WorkToolkit.exe','WorkToolkit.exe')
    package.write(build/'WorkToolkitHost.exe','WorkToolkitHost.exe')
    for name in ['manifest.json','worker.js']:
        package.write(src/'Connector'/name,'Connector/'+name)
    package.write(src/'README.md','사용법.txt')
    for path in runtime.rglob('*'):
        if path.is_file() and '__pycache__' not in path.parts and path.suffix not in ('.pyc','.pyi'):
            package.write(path,'runtime/'+path.relative_to(runtime).as_posix())
    for name in ['bridge.py','desktop.py','browser.py','documents.py','update.py','activity.py','windows.py','controls.py']:
        package.write(src/name,'runtime/'+name)
    for name in ['capture-page.js','receipt-detail.js','batch.js','receipts.js']:
        package.write(src.parent/'WorkToolkit'/name,'runtime/scripts/'+name)
print(hashlib.sha256(dest.read_bytes()).hexdigest(),dest)
