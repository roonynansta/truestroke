"""python3 scripts/fonts.py: writes the letter shapes the text tool uses to apps/studio/public/fonts.

The app needs outlines it can bend, colour and export, not a font file, so this keeps just that:
every letter as cubic curves in whole font units, its advance, and the pairs that sit closer together.
Needs: python3 -m pip install fonttools brotli skia-pathops
"""
import json
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.pens.basePen import BasePen
from fontTools.pens.boundsPen import BoundsPen
import pathops

ROOT = Path(__file__).parent.parent
OUT = ROOT / 'apps/studio/public/fonts'
# Free fonts whose licence lets a converted form keep the name (no "Reserved Font Name").
FONTS = [
    ('anton', 'Anton', 'anton', 400), ('luckiest-guy', 'Luckiest Guy', 'luckiest-guy', 400), ('bangers', 'Bangers', 'bangers', 400),
    ('fredoka', 'Fredoka', 'fredoka', 700), ('bungee', 'Bungee', 'bungee', 400), ('black-ops-one', 'Black Ops One', 'black-ops-one', 400),
    ('saira-stencil-one', 'Saira Stencil', 'saira-stencil-one', 400), ('permanent-marker', 'Permanent Marker', 'permanent-marker', 400),
    ('pixelify-sans', 'Pixelify', 'pixelify-sans', 700),
]
WANT = [chr(c) for c in [*range(0x20, 0x7f), *range(0xa1, 0x100)] if c != 0xad] + list('ŒœŸ–—‘’“”„•…€₦')

class Curves(BasePen):
    """Collects closed curves as nodes: x, y, handle in, handle out."""
    def __init__(self): super().__init__(None); self.out = []
    def _moveTo(self, p): self.cur = [[*p, 0, 0, 0, 0]]
    def _lineTo(self, p): self.cur.append([*p, 0, 0, 0, 0])
    def _curveToOne(self, a, b, p):  # BasePen turns quadratic curves into these
        q = self.cur[-1]; q[4:6] = [a[0] - q[0], a[1] - q[1]]
        self.cur.append([*p, b[0] - p[0], b[1] - p[1], 0, 0])
    def _closePath(self):
        c = self.cur
        if len(c) > 1 and abs(c[0][0] - c[-1][0]) < 0.5 and abs(c[0][1] - c[-1][1]) < 0.5: c[0][2:4] = c.pop()[2:4]
        if len(c) > 1: self.out.append([v for q in c for v in q])
    _endPath = _closePath

def contours(path):
    pen = Curves(); path.draw(pen); return pen.out

def kerning(font, names):
    """Pairs from the 'kern' feature, by glyph name."""
    pairs, gpos = {}, font.get('GPOS')
    if not gpos: return pairs
    t = gpos.table
    used = {i for r in t.FeatureList.FeatureRecord if r.FeatureTag == 'kern' for i in r.Feature.LookupListIndex}
    for i in used:
        for st in t.LookupList.Lookup[i].SubTable:
            if st.LookupType == 9: st = st.ExtSubTable
            if st.LookupType != 2: continue
            cover = set(st.Coverage.glyphs)
            for a in names:
                if a not in cover: continue
                if st.Format == 1:
                    for r in st.PairSet[st.Coverage.glyphs.index(a)].PairValueRecord:
                        if r.SecondGlyph in names and r.Value1: pairs.setdefault((a, r.SecondGlyph), getattr(r.Value1, 'XAdvance', 0) or 0)
                else:
                    rec = st.Class1Record[st.ClassDef1.classDefs.get(a, 0)].Class2Record
                    for b in names:
                        v = rec[st.ClassDef2.classDefs.get(b, 0)].Value1
                        if v and getattr(v, 'XAdvance', 0): pairs.setdefault((a, b), v.XAdvance)
    return pairs

OUT.mkdir(parents=True, exist_ok=True)
for id, name, pkg, weight in FONTS:
    font = TTFont(ROOT / f'node_modules/@fontsource/{pkg}/files/{pkg}-latin-{weight}-normal.woff2')
    glyphs, cmap, k = font.getGlyphSet(), font.getBestCmap(), 1000 / font['head'].unitsPerEm
    out, names = {}, {}
    for ch in WANT:
        g = cmap.get(ord(ch))
        if not g: continue
        path = pathops.Path()
        glyphs[g].draw(path.getPen(glyphSet=glyphs))
        path.simplify(fix_winding=True)
        out[ch] = [round(glyphs[g].width * k), *[[round(v * k) * (-1 if i % 2 else 1) + 0 for i, v in enumerate(c)] for c in contours(path)]]
        names[g] = ch if len(ch) == 1 and g not in names else names.get(g, ch)
    basic = {g: c for g, c in names.items() if ord(c) < 0x7f}
    kern = {basic[a] + basic[b]: round(v * k) for (a, b), v in kerning(font, basic).items() if abs(v * k) >= 12}
    def height(ch):
        p = BoundsPen(glyphs); glyphs[cmap[ord(ch)]].draw(p); return p.bounds[3] * k
    data = {'id': id, 'name': name, 'caps': round(height('H')), 'line': 1.0, 'glyphs': out, 'kern': kern}
    f = OUT / f'{id}.json'
    f.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')))
    missing = ''.join(c for c in WANT if c not in out)
    print(f'{name}: {len(out)} letters, {len(kern)} pairs, caps {data["caps"]}, {f.stat().st_size // 1024} KB, missing {missing}')
