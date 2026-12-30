"""Produce a self-contained file:// page, without an npm toolchain or a CDN."""
import base64
import html
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
target = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT.parent / 'RVLab.html'


def text(name):
    return (ROOT / name).read_text(encoding='utf-8')


def data(name):
    return base64.b64encode((ROOT / name).read_bytes()).decode('ascii')


page = text('index.html')
for name in ['vendor/xterm.css', 'style.css']:
    style = text(name)
    for font in ['vendor/inter.woff2', 'vendor/mono.woff2']:
        style = style.replace(font, 'data:font/woff2;base64,' + data(font))
    page = page.replace(f'<link rel="stylesheet" href="{name}">', f'<style>\n{style}\n</style>')

assets = {name: data(name) for name in ['core.wgsl', 'assets/linux.gz', 'assets/virt.dtb', 'assets/shell.gz']}
scripts = '<script>window.localFiles = ' + json.dumps(assets) + ';</script>\n'
for name in ['vendor/xterm.js', 'machine.js', 'app.js']:
    code = re.sub(r'(?m)^//# sourceMappingURL=.*$', '', text(name))
    code = re.sub(r'</script', r'<\\/script', code, flags=re.IGNORECASE)
    scripts += '<script>\n' + code + '\n</script>\n'
    page = page.replace(f'<script src="{name}"></script>', '')

notices = ['Linux 6.1.14 and Buildroot userland: https://github.com/cnlohr/mini-rv32ima-images',
           'Build configuration and DTB: https://github.com/cnlohr/mini-rv32ima', text('vendor/README.md')]
for file in sorted((ROOT / 'vendor').glob('*.txt')):
    notices.append(file.name + '\n' + file.read_text(encoding='utf-8'))
legal = '<details><summary>第三方许可与来源</summary><pre style="font:11px/1.5 Jet;white-space:pre-wrap;overflow-wrap:anywhere">'
legal += html.escape('\n\n'.join(notices)) + '</pre></details>'
page = page.replace('</article>', legal + '</article>').replace('</body>', scripts + '</body>')
target.write_text(page, encoding='utf-8')
print(target, target.stat().st_size, 'bytes')
