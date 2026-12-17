import hashlib
import json
import os
import subprocess
from pathlib import Path
import re
from urllib.request import urlopen
from zipfile import ZipFile
from documents import VERSION, ROOT, publish

REPO='jjkkkk/Work_Tool'


def check_update():
    with urlopen(f'https://api.github.com/repos/{REPO}/releases',timeout=15) as response:
        releases=json.load(response)
    for release in releases:
        tag=release['tag_name']
        if not re.fullmatch(r'desktop-v\d+\.\d+\.\d+',tag) or release['prerelease'] or release['draft']:
            continue
        version=tag.split('-v')[1]
        if tuple(map(int,version.split('.'))) <= tuple(map(int,VERSION.split('.'))):
            continue
        for asset in release['assets']:
            if asset['name']!=f'WorkToolkitDesktop-{version}-win64.zip':
                continue
            with urlopen(asset['browser_download_url'],timeout=90) as response:
                data=response.read()
            if asset.get('digest')!='sha256:'+hashlib.sha256(data).hexdigest():
                raise ValueError('업데이트 검증 실패')
            path=publish(ROOT/asset['name'],data)
            folder=path.with_suffix('')
            with ZipFile(path) as package:
                if package.testzip() or 'WorkToolkit.exe' not in package.namelist():
                    raise ValueError('설치 파일 검사 실패')
                package.extractall(folder)
            (ROOT/'previous.txt').write_text(str(Path(__file__).resolve().parents[1]/'WorkToolkit.exe'),encoding='utf8')
            os.startfile(folder)
            return '새 버전 준비 완료 · 종료 후 새 폴더의 WorkToolkit.exe를 실행하세요.'
        return '새 버전의 GitHub 릴리스에서 설치 파일을 확인하세요.'
    return '현재 버전이 최신입니다.'


def rollback():
    path=ROOT/'previous.txt'
    if path.exists():
        os.startfile(Path(path.read_text(encoding='utf8')).parent)
    else:
        os.startfile(f'https://github.com/{REPO}/releases')
