import hashlib
import io
import json
import os
import re
import tempfile
import zipfile
from pathlib import Path
from PIL import Image, ImageOps
from pypdf import PdfReader, PdfWriter

VERSION = "1.0.1"
ROOT = Path(os.getenv("LOCALAPPDATA", Path.home())) / "WorkToolkitDesktop"
ROOT.mkdir(parents=True, exist_ok=True)
SETTINGS = ROOT / "settings.json"
DEFAULTS = dict(folder=str(Path.home() / "Documents" / "업무도구"), margin=10,
                aliases="과학동아리=과학", keys="Alt+1,Alt+2,Alt+3,Alt+4,Alt+5", browser="Chrome")


def settings(path=SETTINGS):
    try:
        return DEFAULTS | json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return DEFAULTS.copy()


def save_settings(config):
    temp = SETTINGS.with_suffix(".tmp")
    temp.write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")
    if SETTINGS.exists():
        SETTINGS.replace(SETTINGS.with_suffix(".bak"))
    temp.replace(SETTINGS)


def safe(name):
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', name).strip(' .')[:110].rstrip(' .')
    if not name or re.match(r'^(CON|PRN|AUX|NUL|COM\d|LPT\d)(\.|$)', name, re.I):
        name = '문서_' + name
    return name


def title(number, text, aliases):
    rules = [line.split('=', 1) for line in aliases.splitlines() if '=' in line]
    for key, short in sorted(rules, key=lambda pair: -len(pair[0])):
        if key.strip() and short.strip() and key.strip() in text:
            month = re.search(r'(\d{1,2})\s*월', text)
            text = short.strip() + (' ' + month[1] if month else '')
            break
    return safe('지결서' + number + ' ' + text)


def publish(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(data)
    temp = Path(f.name)
    try:
        for i in range(10000):
            dest = path if not i else path.with_name(f'{path.stem} ({i}){path.suffix}')
            try:
                os.link(temp, dest)
                return dest
            except FileExistsError:
                continue
            except OSError:
                if os.name != 'nt':
                    raise
                try:
                    return temp.rename(dest)
                except FileExistsError:
                    continue
        raise ValueError("파일명 중복")
    finally:
        temp.unlink(missing_ok=True)


def merge(files, dest, margin=10, labels=None, scale=100):
    if not files or not 0 <= margin <= 60:
        raise ValueError('파일과 여백을 확인하세요.')
    writer = PdfWriter()
    if not 40 <= scale <= 100:
        raise ValueError('이미지 크기를 확인하세요.')
    pad = round(margin * 200 / 25.4)
    sheet = group = None
    marks = []
    def flush():
        nonlocal sheet
        if sheet is None:
            return
        stream = io.BytesIO()
        sheet.save(stream, 'PDF', resolution=200, quality=96)
        writer.add_page(PdfReader(stream).pages[0])
        for label in marks:
            writer.add_outline_item(label,len(writer.pages)-1)
        marks.clear()
        sheet = None
    seen = set()
    for i, path in enumerate(files):
        data = path.read_bytes()
        digest = hashlib.sha256(data).digest()
        if digest in seen:
            raise ValueError('내용이 같은 파일이 있습니다.')
        seen.add(digest)
        if path.suffix.lower() != '.pdf':
            # Only combine consecutive product captures from one order.
            match = re.fullmatch(r'(.+)_상품[0-9]+(?: ?[(][0-9]+[)])?',path.stem)
            key = (path.parent,match[1]) if match else i
            with Image.open(io.BytesIO(data)) as image:
                scaled = ImageOps.contain(image, (round((1654-2*pad)*scale/100),2339-2*pad))
                if sheet is not None and (group != key or y+scaled.height > 2339-pad):
                    flush()
                if sheet is None:
                    sheet = Image.new('RGB',(1654,2339),'white')
                    y,group = pad,key
                sheet.paste(scaled, ((1654-scaled.width)//2,y))
                y += scaled.height+16
                marks.append(labels[i] if labels else path.stem)
            continue
        flush()
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted or not len(reader.pages):
            raise ValueError('잠긴 문서 또는 빈 문서입니다.')
        writer.append(reader, outline_item=labels[i] if labels else path.stem, import_outline=False)
    flush()
    out = io.BytesIO()
    writer.write(out)
    out.seek(0)
    check = PdfReader(out)
    if len(check.pages) != len(writer.pages) or len(check.outline) != len(files):
        raise ValueError('병합 검증 실패')
    return out.getvalue() if dest is None else publish(dest, out.getvalue())


def archive(files, dest):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
        for i, path in enumerate(files, 1):
            z.write(path, f'{i:02}_{path.name}')
    return publish(dest, buf.getvalue())
