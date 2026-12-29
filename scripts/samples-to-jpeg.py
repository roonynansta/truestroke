"""python3 scripts/samples-to-jpeg.py <png folder> <output folder>. Needs Pillow."""
import sys
from pathlib import Path
from PIL import Image
out = Path(sys.argv[2])
for f in sorted(Path(sys.argv[1]).glob('*.png')):
    im = Image.open(f).convert('RGB')
    im.save(out / f'{f.stem}.jpg', quality=84, optimize=True)
    im.thumbnail((360, 360)); im.save(out / f'{f.stem}.thumb.jpg', quality=80, optimize=True)
