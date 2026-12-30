"""Reproduce the local Linux boot assets using only Python's standard library."""
import gzip
import hashlib
import io
from pathlib import Path
import struct
import sys
from urllib.request import urlopen
import zipfile

OUT = Path(__file__).resolve().parents[1] / 'assets'
BASE = 'https://raw.githubusercontent.com/cnlohr/'
ZIP = BASE + 'mini-rv32ima-images/master/images/linux-6.1.14-rv32nommu-cnl-1.zip'
DTB = BASE + 'mini-rv32ima/master/mini-rv32ima/sixtyfourmb.dtb'


def source(name, url):
    if len(sys.argv) > 1:
        return (Path(sys.argv[1]) / name).read_bytes()
    with urlopen(url, timeout=45) as response:
        return response.read()


def verify(data, digest):
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError('Unexpected upstream data; check the source before updating')


image = zipfile.ZipFile(io.BytesIO(source('image.zip', ZIP))).read('Image')
verify(image, '5f596134705d5aa8e7c8c406695a560d08faaff4a86bc715659e53cbebba6c7e')
dtb = bytearray(source('source.dtb', DTB))
verify(dtb, '0a840b89dc793b0e9d781b69e0c2df7640747708dd2e212acd9667da6c1760d8')
# Replace the big-endian /memory/reg size, reserving the last page for this DTB.
struct.pack_into('>I', dtb, 0x13c, 16 * 1024 * 1024 - 4096)
OUT.mkdir(exist_ok=True)
(OUT / 'linux.gz').write_bytes(gzip.compress(image, compresslevel=9, mtime=0))
(OUT / 'virt.dtb').write_bytes(dtb)
