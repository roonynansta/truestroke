"""Draws the app icons (PNG) from the same outline as apps/studio/src/ui/Logo.tsx. Needs Pillow."""
import re, sys
from pathlib import Path
from PIL import Image, ImageDraw

ROUGH = 'M6 43l3.2-4.6 1.2.4 2.4-6.2 2.2.2 1.6-5.4 2.6-.6 1.8-3.6 3.2.8 2.6-.6 1.4 3 2.2 1.6.4 3.6'
CLEAN = 'M29.4 29c1.6 8.6 4.4 15.6 10.6 15.6 8.4 0 13.2-10.4 17.6-23.4.6-1.6 1.6-1.2 1.4.2C57.2 36.6 50.4 51 39.4 51c-8.6 0-12.6-10-13-21.2-.1-2.200 2.600-2.600 3-.8z'

def points(d):
    out, cur, x, y = [], '', 0.0, 0.0
    toks = re.findall(r'[A-Za-z]|-?\d*\.\d+|-?\d+', d)
    i = 0
    def num(k):
        nonlocal i
        v = [float(t) for t in toks[i:i + k]]; i += k; return v
    while i < len(toks):
        if toks[i].isalpha(): cur = toks[i]; i += 1
        if cur in 'zZ': out.append(out[0]); continue
        if cur in 'Mm': x, y = num(2); out.append((x, y))
        elif cur == 'l': dx, dy = num(2); x += dx; y += dy; out.append((x, y))
        elif cur in 'cC':
            v = num(6); rel = (x, y) if cur == 'c' else (0, 0)
            p = [(x, y)] + [(v[k] + rel[0], v[k + 1] + rel[1]) for k in (0, 2, 4)]
            for s in range(1, 25):
                t = s / 24; u = 1 - t
                out.append(tuple(u**3 * p[0][a] + 3 * u * u * t * p[1][a] + 3 * u * t * t * p[2][a] + t**3 * p[3][a] for a in (0, 1)))
            x, y = p[3]
    return out

def icon(size, pad, radius):
    n = size * 4; im = Image.new('RGBA', (n, n), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.rounded_rectangle((0, 0, n - 1, n - 1), radius * n, fill='#17181a')
    k = n * (1 - 2 * pad) / 64; at = lambda p: (p[0] * k + n * pad, p[1] * k + n * pad)
    r = [at(p) for p in points(ROUGH)]; w = 3.4 * k
    d.line(r, fill='#8fd0ea', width=round(w), joint='curve')
    for q in r: d.ellipse((q[0] - w / 2, q[1] - w / 2, q[0] + w / 2, q[1] + w / 2), fill='#8fd0ea')
    d.polygon([at(p) for p in points(CLEAN)], fill='#f3f1ec')
    return im.resize((size, size), Image.LANCZOS)

out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
icon(192, 0.13, 0.2).save(out / 'icon-192.png'); icon(512, 0.13, 0.2).save(out / 'icon-512.png'); icon(512, 0.22, 0).save(out / 'maskable-512.png')
(out / 'icon.svg').write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#17181a"/><g transform="translate(6.400 6.400) scale(.8)"><path d="{ROUGH}" fill="none" stroke="#8fd0ea" stroke-width="4.200" stroke-linecap="round" stroke-linejoin="round"/><path d="{CLEAN}" fill="#f3f1ec"/></g></svg>')
if len(sys.argv) > 2:
    sheet = Image.new('RGB', (720, 300), '#ffffff'); x = 20
    for s in (16, 32, 64, 192): sheet.paste(icon(s, 0.1, 0.18), (x, 40), icon(s, 0.1, 0.18)); x += s + 30
    sheet.save(sys.argv[2])
