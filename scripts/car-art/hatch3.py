"""3도어 해치백 그림: 무료 도면(GetOutlines, CC BY 4.0) → 면별 선화 SVG + 실루엣 + 부위 구역 TS. (대표 2026-12-15 "차형 추가하고 차종에 맞게 분류")

사용: python3 -I hatch3.py OUTDIR ../../src/modules/repair/car-art-hatch3.ts && cp OUTDIR/hatch3-*.svg ../../public/car/
원본: mini-cooper-s-2007-2008.gif(getoutlines.com 2007 Mini Cooper S Hatchback, R56 3도어) 를 이 폴더에 둔다.
coupe.py 와 같은 방식에 위 모습도 원본에서 만든다. 지우는 것: 안테나·앞뒤 엠블럼·치수선.
옆모습은 도어가 하나(뒷도어 없음)이고 그 뒤가 뒤펜더(쿼터), 맨 뒤 위가 뒷문(trunk, 해치) 옆선.
"""
import sys, json, subprocess, re, os
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from shapely.geometry import Polygon, box as rect, Point
from shapely.ops import unary_union

BP = os.path.dirname(os.path.abspath(__file__))
OUT, TS = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
SRC = 'mini-cooper-s-2007-2008.gif'

# 면: (자르기(원본 좌표), 흰색으로 지울 다각형/사각형(원본 좌표), 거울 채우기(가운데 x, y1, y2, 왼쪽→오른쪽?), 좌우 뒤집기, 180도 돌리기)
SPEC = {
    # 아래 끝은 바닥선·치수선 위에서 자른다. 앞모습 오른쪽 위 높이 치수 눈금선도 지운다
    'side': ((0, 80, 815, 390), [(628, 0, 674, 99)], None, False, False),
    'top': ((12, 488, 802, 894), [], None, False, False),
    'front': ((878, 560, 1290, 863), [(1074, 500, 1094, 564), (1070, 699, 1101, 716), (1172, 562, 1292, 567)], None, False, False),
    'rear': ((878, 80, 1290, 389), [(1074, 0, 1094, 92), (1070, 183, 1101, 199)], None, False, False),
}
THR = 190
K = 3


def load(view):
    box, erase, mirror, flip, rot = SPEC[view]
    full = Image.open(os.path.join(BP, SRC)).convert('L')
    d = ImageDraw.Draw(full)
    for e in erase:
        if isinstance(e, list):
            d.polygon(e, fill=255)
        else:
            d.rectangle(e, fill=255)
    a = np.array(full)
    if mirror:
        cx, y1, y2, l2r = mirror
        for x in range(1, 145):
            if l2r:
                a[y1:y2, cx + x] = a[y1:y2, cx - x]
            else:
                a[y1:y2, cx - x] = a[y1:y2, cx + x]
    a = a[box[1]:box[3], box[0]:box[2]].copy()
    dark = a < 160
    for y in range(int(a.shape[0] * 0.93), a.shape[0]):  # 바닥선
        if dark[y].mean() > 0.45:
            a[y] = 255
    im = Image.fromarray(a)
    if flip:
        im = im.transpose(Image.FLIP_LEFT_RIGHT)
    if rot:
        im = im.transpose(Image.ROTATE_180)
    m = np.array(im) < THR
    lab, n = ndi.label(m, structure=np.ones((3, 3)))
    sizes = ndi.sum(m, lab, range(1, n + 1))
    keep = np.zeros_like(m)
    for i, sz in enumerate(sizes, 1):
        if sz >= 10:
            keep |= lab == i
    ys, xs = np.where(keep)
    bb = (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)
    g = np.array(im)
    g[~ndi.binary_dilation(keep, iterations=1)] = 255
    return Image.fromarray(g).crop(bb)


def silhouette(im, thr):
    m = np.array(im) < thr
    c = ndi.binary_closing(np.pad(m, 4), structure=np.ones((3, 3)), iterations=2)
    filled = ndi.binary_fill_holes(c)
    filled = ndi.binary_opening(filled, iterations=1)
    lab, n = ndi.label(filled)
    if n > 1:
        sizes = ndi.sum(filled, lab, range(1, n + 1))
        filled = np.isin(lab, [i + 1 for i, s in enumerate(sizes) if s > sizes.max() * 0.02])
    return filled[4:-4, 4:-4]


def trace_svg(im, out, thr, k):
    w, h = im.size
    big = im.resize((w * k, h * k), Image.LANCZOS)
    bw = big.point(lambda v: 0 if v < thr else 255).convert('1')
    pbm = out + '.pbm'
    bw.save(pbm)
    subprocess.run(['potrace', '-s', '-o', out + '.svg', '--turdsize', str(2 * k), '--alphamax', '1.0', '--opttolerance', '0.6', '-u', '1', pbm], check=True)
    os.remove(pbm)
    s = open(out + '.svg').read()
    s = re.sub(r'<\?xml.*?\?>\s*', '', s)
    s = re.sub(r'<!DOCTYPE.*?>\s*', '', s, flags=re.S)
    s = re.sub(r'<metadata>.*?</metadata>\s*', '', s, flags=re.S)
    s = re.sub(r'width="[^"]*pt" height="[^"]*pt"', '', s)
    s = s.replace('preserveAspectRatio="xMidYMid meet"', 'preserveAspectRatio="none"')
    open(out + '.svg', 'w').write(s)


def simplify(pts, tol):
    if len(pts) < 4:
        return pts
    def rdp(p):
        if len(p) < 3:
            return p
        a, b = np.array(p[0]), np.array(p[-1])
        ab = b - a
        L = np.hypot(*ab) or 1e-9
        d = [abs(ab[0] * (q[1] - a[1]) - ab[1] * (q[0] - a[0])) / L for q in p[1:-1]]
        i = int(np.argmax(d))
        if d[i] > tol:
            return rdp(p[:i + 2])[:-1] + rdp(p[i + 1:])
        return [p[0], p[-1]]
    if pts[0] == pts[-1]:
        pts = pts[:-1]
    m = len(pts) // 2
    return rdp(pts[:m + 1])[:-1] + rdp(pts[m:] + [pts[0]])[:-1]


def mask_path(mask, s, ox, oy):
    h, w = mask.shape
    pbm = OUT + '/_m.pbm'
    Image.fromarray(np.where(mask, 0, 255).astype(np.uint8)).convert('1').save(pbm)
    r = subprocess.run(['potrace', '-b', 'geojson', '-o', '-', '--turdsize', '20', '--alphamax', '1.2', '--opttolerance', '1', pbm], check=True, capture_output=True, text=True)
    os.remove(pbm)
    parts = []
    for f in json.loads(r.stdout)['features']:
        ring = f['geometry']['coordinates'][0]
        pts = simplify([(ox + x * s, oy + (h - y) * s) for x, y in ring], 0.6)
        parts.append('M' + ' L'.join(f'{x:.1f},{y:.1f}' for x, y in pts) + ' Z')
    return ' '.join(parts)


# ── 그림·배치(build.py 와 같은 규칙: 옆·위는 같은 배율, 앞·뒤는 따로, 바닥선 166) ──
FRAME = {'side': (470, 170), 'top': (470, 200), 'front': (200, 170), 'rear': (200, 170)}
GROUND = 166
ims = {v: load(v) for v in SPEC}
sw, sh = ims['side'].size
tw, th = ims['top'].size
s = min(456 / sw, 156 / sh, 456 / tw, 192 / th)
se = 9
for v in ('front', 'rear'):
    w, h = ims[v].size
    se = min(se, 192 / w, 156 / h)
L = {}
for v, im in ims.items():
    w, h = im.size
    sc = se if v in ('front', 'rear') else s
    fw, fh = FRAME[v]
    W, Hh = w * sc, h * sc
    x = (fw - W) / 2
    y = (fh - Hh) / 2 if v == 'top' else GROUND - Hh
    trace_svg(im, f'{OUT}/hatch3-{v}', THR, K)
    im.save(f'{OUT}/hatch3-{v}.png')
    L[v] = {'x': round(x, 1), 'y': round(y, 1), 'w': round(W, 1), 'h': round(Hh, 1), 'sil': mask_path(silhouette(im, THR), sc, x, y), 'px': [w, h]}
print('scale', round(s, 3), round(se, 3), {v: (L[v]['x'], L[v]['y'], L[v]['w'], L[v]['h']) for v in L})
json.dump(L, open(f'{OUT}/hatch3-layout.json', 'w'))


# ── 부위 구역(zones.py 와 같은 모양 규칙) ──
def sil_poly(d):
    polys = []
    for sub in d.split('M')[1:]:
        pts = [tuple(map(float, p.strip(' Z').split(','))) for p in sub.replace('L', '|').split('|') if p.strip(' Z')]
        if len(pts) >= 3:
            polys.append(Polygon(pts).buffer(0))
    return unary_union(polys)


def fmt(v):
    t = f'{v:.1f}'
    return t[:-2] if t.endswith('.0') else t


def d_of(g):
    out = []
    for p in getattr(g.buffer(0), 'geoms', [g.buffer(0)]):
        if p.is_empty or p.area < 1:
            continue
        out.append('M' + ' L'.join(f'{fmt(x)},{fmt(y)}' for x, y in list(p.exterior.coords)[:-1]) + ' Z')
    return ' '.join(out)


def circle_d(cx, cy, r):
    return f'M{fmt(cx - r)},{fmt(cy)} a{fmt(r)},{fmt(r)} 0 1,0 {fmt(2 * r)},0 a{fmt(r)},{fmt(r)} 0 1,0 {fmt(-2 * r)},0 Z'


def shape(part, g, sil, look=None, free=False, d=None):
    b = g if free else g.intersection(sil)
    if b.is_empty:
        raise SystemExit(f'empty {part}')
    x0, y0, x1, y1 = b.bounds
    sh_ = {'part': part, 'd': d or d_of(g), 'box': [round(x0, 1), round(y0, 1), round(x1 - x0, 1), round(y1 - y0, 1)]}
    if free:
        sh_['clip'] = False
    if look:
        sh_['look'] = look
    return sh_


def mirror_g(x, y, w, h):
    return rect(x, y, x + w, y + h).buffer(min(w, h) * 0.25).intersection(rect(x - 2, y - 2, x + w + 2, y + h + 2))


def flipx(r, W=200):
    x1, y1, x2, y2 = r
    return (W - x2, y1, W - x1, y2)


ZP = os.path.join(BP, 'hatch3-zones.json')
if not os.path.exists(ZP):
    sys.exit('hatch3-zones.json 없음: 그림만 만들었습니다')
P = json.load(open(ZP))


def seam_poly(left, right, W=470, H=170):
    lp = left if left else [(0, 0), (0, H)]
    rp = right if right else [(W, 0), (W, H)]
    return Polygon(lp + rp[::-1]).buffer(0)


def side_shapes(p, sil, H=170):
    """옆모습: 도어가 하나(3도어), 그 뒤가 뒤펜더(쿼터), 맨 뒤 위가 뒷문(해치) 옆선(trunk, 해치백과 같은 부위 id)"""
    sil = sil.difference(unary_union([Point(cx, cy).buffer(r + 2) for cx, cy, r in p['wheels']]))
    sill = rect(p['fd'][-1][0] - 4, p['sill'], p['qd'][-1][0] + 2, H)
    above = rect(0, 0, 470, p['sill'])
    rb = Polygon(p['rb'])
    tr = Polygon(p['trunk'])
    out = [shape('f_bumper', seam_poly(None, p['fb']), sil),
           shape('s_f_fender', seam_poly(p['fb'], p['fd']).difference(sill), sil),
           shape('s_f_door', seam_poly(p['fd'], p['qd']).intersection(above), sil),
           shape('s_quarter', seam_poly(p['qd'], None).difference(rb).difference(sill).difference(tr), sil),
           shape('trunk', tr.difference(rb), sil),
           shape('r_bumper', rb, sil),
           shape('s_sill', sill, sil),
           shape('s_mirror', mirror_g(*p['mirror']), sil, free=True)]
    for n, (cx, cy, r) in zip(('s_f_wheel', 's_r_wheel'), p['wheels']):
        out.append(shape(n, Point(cx, cy).buffer(r), sil, free=True, d=circle_d(cx, cy, r)))
    return out


def top_shapes(p, sil, H=200):
    a, b, c, d, e, f = p['xs']  # 앞범퍼|후드|앞유리|지붕|뒷유리|뒷문|뒷범퍼 (zones.py 해치백과 같은 부위, 뒷도어만 없음)
    dy = p['dy']
    out = [shape('f_bumper', rect(0, 0, a, H), sil)]
    for part, x1, x2, look in (('hood', a, b, None), ('windshield', b, c, 'glass'), ('roof', c, d, None), ('rear_glass', d, e, 'glass'), ('trunk', e, f, None)):
        out.append(shape(part, rect(x1, dy, x2, H - dy), sil, look))
    out.append(shape('r_bumper', rect(f, 0, 470, H), sil))
    k = p['ks']
    for side, y1, y2 in (('r', 0, dy), ('l', H - dy, H)):
        for i, n in enumerate(['f_fender', 'f_door', 'quarter']):
            out.append(shape(f'{side}_{n}', rect(k[i], y1, k[i + 1], y2), sil))
    mx, my, mw, mh = p['mirror']
    out.append(shape('r_mirror', mirror_g(mx, my, mw, mh), sil, free=True))
    out.append(shape('l_mirror', mirror_g(mx, H - my - mh, mw, mh), sil, free=True))
    return out


def front_shapes(p, sil, W=200, H=170):
    # 앞·뒷모습 유리는 다른 차형처럼 색을 칠하지 않는다(대표 2026-12-03). 위 모습 앞유리만 유리색
    lx1, lx2, ly1, ly2 = p['lamp']
    gx1, gx2, gy1, gy2 = p['grille']
    lampR, lampL, gr = rect(lx1, ly1, lx2, ly2), rect(*flipx((lx1, ly1, lx2, ly2))), rect(gx1, gy1, gx2, gy2)
    fx1, fx2, fy1, fy2 = p['fender']
    fenR, fenL = rect(fx1, fy1, fx2, fy2), rect(*flipx((fx1, fy1, fx2, fy2)))
    out = [shape('windshield', rect(0, 0, W, p['belt']), sil),
           shape('hood', rect(0, p['belt'], W, p['hoodB']).difference(gr).difference(fenR).difference(fenL), sil),
           shape('f_bumper', rect(0, p['bumper'], W, H).difference(gr).difference(lampR).difference(lampL), sil),
           shape('r_f_fender', fenR, sil), shape('l_f_fender', fenL, sil),
           shape('r_headlamp', lampR, sil, 'lamp'), shape('grille', gr, sil, 'grille'), shape('l_headlamp', lampL, sil, 'lamp')]
    mx, my, mw, mh = p['mirror']
    out.append(shape('r_mirror', mirror_g(mx, my, mw, mh), sil, free=True))
    out.append(shape('l_mirror', mirror_g(W - mx - mw, my, mw, mh), sil, free=True))
    return out


def rear_shapes(p, sil, W=200, H=170):
    lx1, lx2, ly1, ly2 = p['lamp']
    lampL, lampR = rect(lx1, ly1, lx2, ly2), rect(*flipx((lx1, ly1, lx2, ly2)))
    gx1, gx2, gy1, gy2 = p['glass']
    out = [shape('roof', rect(0, 0, W, p['belt']).difference(rect(gx1, gy1, gx2, gy2)), sil),
           shape('rear_glass', rect(gx1, gy1, gx2, gy2), sil),
           shape('trunk', rect(0, p['belt'], W, p['bumper']).difference(lampL).difference(lampR), sil),
           shape('r_bumper', rect(0, p['bumper'], W, H).difference(lampL).difference(lampR), sil),
           shape('l_taillamp', lampL, sil, 'tail'), shape('r_taillamp', lampR, sil, 'tail')]
    mx, my, mw, mh = p['mirror']
    out.append(shape('l_mirror', mirror_g(mx, my, mw, mh), sil, free=True))
    out.append(shape('r_mirror', mirror_g(W - mx - mw, my, mw, mh), sil, free=True))
    return out


L['side']['sil'] = d_of(unary_union([sil_poly(L['side']['sil'])] + [Point(cx, cy).buffer(r) for cx, cy, r in P['side']['wheels']]))
V = {}
for v, fn in (('side', side_shapes), ('top', top_shapes), ('front', front_shapes), ('rear', rear_shapes)):
    g = L[v]
    V[v] = {'img': f'/car/hatch3-{v}.svg', 'x': g['x'], 'y': g['y'], 'w': g['w'], 'h': g['h'], 'sil': g['sil'], 'shapes': fn(P[v], sil_poly(g['sil']))}

head = '''// 자동 생성 파일(scripts/car-art/hatch3.py) — 직접 고치지 말 것.
// 3도어 해치백 그림: GetOutlines(getoutlines.com) 무료 도면 2007 Mini Cooper S(R56, CC BY 4.0)를 선화로 바꾼 것. 안테나·엠블럼은 지웠다.
// 면 좌표와 "s_" 규칙은 car-art-data.ts 와 같다. 해치백과 같은 부위 id 에서 뒷도어만 없다.
import type { ArtBody } from "./car-art-data";

'''
open(TS, 'w').write(head + 'export const HATCH3_ART: ArtBody = ' + json.dumps(V, ensure_ascii=False, indent=1) + ';\n')
print('ok', TS)
