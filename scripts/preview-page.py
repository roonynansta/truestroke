"""python3 scripts/preview-page.py <out>: the production build, adjusted for a host that shows it inside a sandboxed frame."""
import re, shutil, sys
from pathlib import Path
src, out = Path(__file__).parent.parent / 'apps/studio/dist', Path(sys.argv[1])
shutil.rmtree(out, ignore_errors=True)
shutil.copytree(src, out)
(out / 'sw.js').unlink()  # such frames refuse service workers, so the preview has no offline mode
page = (out / 'index.html').read_text()
page = re.sub(r'\s*<meta\s+http-equiv="Content-Security-Policy".*?/>', '', page, flags=re.S)  # the host sets its own
page = page.replace(' crossorigin', '').replace(', viewport-fit=cover', '')
page = re.sub(r'\s*<link rel="manifest"[^>]*>', '', page)
page = page.replace('<title>TrueStroke Studio</title>', '<title>TrueStroke Studio</title>\n    <meta name="claude:search" content="TrueStroke Studio, a drawing app that turns a photo of a paper drawing into clean, editable strokes. Import a photo, straighten the page, extract the lines, choose how much hand wobble to remove, compare with the original, draw on top and export PNG, SVG or PDF. A dark art-tool interface with a light blue accent. Preview build." />')
(out / 'index.html').write_text(page)
