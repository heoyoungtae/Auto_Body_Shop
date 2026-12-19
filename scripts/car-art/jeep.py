"""지프(박스형 SUV) 그림: 무료 도면(GetOutlines, CC BY 4.0) → 면별 선화 SVG + 실루엣 + 부위 구역 TS. (대표 2026-12-19 "지프 차형", 포드 브롱코가 세단 그림)

사용: python3 -I jeep.py OUTDIR ../../src/modules/repair/car-art-jeep.ts && cp OUTDIR/jeep-*.svg ../../public/car/
원본(이 폴더에 둔다, 둘 다 4세대 JL 5도어):
  jeep-wrangler-unlimited-2019.png(getoutlines.com 2019 Jeep Wrangler Unlimited) — 옆모습(해상도가 높다)
  jeep-wrangler-2018.png(getoutlines.com 2018 Jeep Wrangler) — 위·앞·뒷모습
hatch3.py 와 같은 방식. 지우는 것: 출처 글씨·다른 면 조각.
옆모습은 SUV 처럼 앞·뒷도어, 뒤펜더(쿼터), 맨 뒤 세로 뒷문(trunk) 옆선. 뒷문에 단 스페어 타이어는 뒷문 부위로 친다.
옆·위 원본이 달라 배율을 따로 잡고, 위 모습 길이를 옆모습 길이에 맞춘다.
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
SRC = {'side': 'jeep-wrangler-unlimited-2019.png', 'top': 'jeep-wrangler-2018.png', 'front': 'jeep-wrangler-2018.png', 'rear': 'jeep-wrangler-2018.png'}

# 면: (자르기(원본 좌표), 흰색으로 지울 다각형/사각형(원본 좌표), 거울 채우기(가운데 x, y1, y2, 왼쪽→오른쪽?), 좌우 뒤집기, 180도 돌리기)
SPEC = {
    # 옆: 바닥선(690) 위에서 자르고 오른쪽 아래 출처 글씨를 지운다. 앞이 오른쪽이라 뒤집는다(옆모습 기본은 앞이 왼쪽). 위: 앞이 오른쪽이라 180도 돌린다(앞이 왼쪽, 위쪽이 조수석)
    'side': ((0, 8, 1698, 687), [(1540, 670, 1698, 690)], None, True, False),
    'top': ((280, 262, 917, 526), [], None, False, True),
    'front': ((3, 2, 266, 250), [], None, False, False),
    'rear': ((3, 258, 266, 500), [], None, False, False),
}
THR = 190
HOLLOW = {'side': 6, 'top': 4, 'front': 3, 'rear': 4}
SLOTS = {'front': [(x, 103, x + 13, 147) for x in (82, 96, 111, 125, 140, 154, 169)]}  # 원본 좌표, 세로 구멍 7개  # 이보다 두꺼운(지름 2배) 검은 곳은 속을 비운다
K = 3


def load(view):
    box, erase, mirror, flip, rot = SPEC[view]
    full = Image.open(os.path.join(BP, SRC[view])).convert('L')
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
    # 넓게 까맣게 칠한 곳(바퀴 집 안쪽 등)은 테두리만 남긴다: 어두운 화면에서 큰 덩어리로 보이지 않게
    dark = a < THR
    thick = ndi.binary_erosion(dark, iterations=HOLLOW[view])
    lab, n = ndi.label(thick)
    if n:  # 선이 만나는 모서리(작은 점)는 그대로 두고 넓은 곳만
        sizes = ndi.sum(thick, lab, range(1, n + 1))
        thick = np.isin(lab, [i + 1 for i, sz in enumerate(sizes) if sz >= HOLLOW[view] ** 2 * 4])
    a[ndi.binary_dilation(thick, iterations=HOLLOW[view] - 2) & dark] = 255
    for x1, y1, x2, y2 in SLOTS.get(view, []):  # 그릴 구멍(점무늬로 까맣게 칠함)도 구멍마다 테두리만
        sl = (slice(y1 - box[1], y2 - box[1]), slice(x1 - box[0], x2 - box[0]))
        d = ndi.binary_fill_holes(ndi.binary_closing(np.pad(a[sl] < THR, 1), iterations=1))[1:-1, 1:-1]
        a[sl][ndi.binary_erosion(d, iterations=2)] = 255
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
        # 위 모습 스페어 타이어(몸통의 약 2%)도 남긴다
        filled = np.isin(lab, [i + 1 for i, s in enumerate(sizes) if s > sizes.max() * 0.01])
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
s = min(456 / sw, 156 / sh)
st = min(sw * s / tw, 192 / th)  # 위 모습: 옆모습과 같은 길이(원본이 달라 배율이 다르다)
se = 9
for v in ('front', 'rear'):
    w, h = ims[v].size
    se = min(se, 192 / w, 156 / h)
L = {}
for v, im in ims.items():
    w, h = im.size
    sc = se if v in ('front', 'rear') else st if v == 'top' else s
    fw, fh = FRAME[v]
    W, Hh = w * sc, h * sc
    x = (fw - W) / 2
    y = (fh - Hh) / 2 if v == 'top' else GROUND - Hh
    trace_svg(im, f'{OUT}/jeep-{v}', THR, K)
    im.save(f'{OUT}/jeep-{v}.png')
    L[v] = {'x': round(x, 1), 'y': round(y, 1), 'w': round(W, 1), 'h': round(Hh, 1), 'sil': mask_path(silhouette(im, THR), sc, x, y), 'px': [w, h]}
print('scale', round(s, 3), round(se, 3), {v: (L[v]['x'], L[v]['y'], L[v]['w'], L[v]['h']) for v in L})
json.dump(L, open(f'{OUT}/jeep-layout.json', 'w'))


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


ZP = os.path.join(BP, 'jeep-zones.json')
if not os.path.exists(ZP):
    sys.exit('jeep-zones.json 없음: 그림만 만들었습니다')
P = json.load(open(ZP))


def seam_poly(left, right, W=470, H=170):
    lp = left if left else [(0, 0), (0, H)]
    rp = right if right else [(W, 0), (W, H)]
    return Polygon(lp + rp[::-1]).buffer(0)


def side_shapes(p, sil, H=170):
    """옆모습: SUV 처럼 앞·뒷도어, 뒤펜더(쿼터), 맨 뒤 세로 뒷문(trunk, 스페어 타이어 포함)"""
    sil = sil.difference(unary_union([Point(cx, cy).buffer(r + 2) for cx, cy, r in p['wheels']]))
    sill = rect(p['fd'][-1][0] - 4, p['sill'], p['qd'][-1][0] + 2, H)
    above = rect(0, 0, 470, p['sill'])
    rb = Polygon(p['rb'])
    tr = Polygon(p['trunk'])
    out = [shape('f_bumper', seam_poly(None, p['fb']), sil),
           shape('s_f_fender', seam_poly(p['fb'], p['fd']).difference(sill), sil),
           shape('s_f_door', seam_poly(p['fd'], p['rd']).intersection(above), sil),
           shape('s_r_door', seam_poly(p['rd'], p['qd']).intersection(above), sil),
           shape('s_quarter', seam_poly(p['qd'], None).difference(rb).difference(sill).difference(tr), sil),
           shape('trunk', tr.difference(rb), sil),
           shape('r_bumper', rb, sil),
           shape('s_sill', sill, sil),
           shape('s_mirror', mirror_g(*p['mirror']), sil, free=True)]
    for n, (cx, cy, r) in zip(('s_f_wheel', 's_r_wheel'), p['wheels']):
        out.append(shape(n, Point(cx, cy).buffer(r), sil, free=True, d=circle_d(cx, cy, r)))
    return out


def top_shapes(p, sil, H=200):
    # 앞범퍼|후드|앞유리(세워진 유리라 가는 띠)|지붕|뒷문(스페어 타이어까지). 뒷유리·뒷범퍼는 위에서 안 보여 앞·옆·뒷모습에만
    a, b, c, d = p['xs']
    dy = p['dy']
    out = [shape('f_bumper', rect(0, 0, a, H), sil)]
    for part, x1, x2, look in (('hood', a, b, None), ('windshield', b, c, 'glass'), ('roof', c, d, None), ('trunk', d, 470, None)):
        out.append(shape(part, rect(x1, dy, x2, H - dy), sil, look))
    k = p['ks']
    for side, y1, y2 in (('r', 0, dy), ('l', H - dy, H)):
        for i, n in enumerate(['f_fender', 'f_door', 'r_door', 'quarter']):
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
    V[v] = {'img': f'/car/jeep-{v}.svg', 'x': g['x'], 'y': g['y'], 'w': g['w'], 'h': g['h'], 'sil': g['sil'], 'shapes': fn(P[v], sil_poly(g['sil']))}

head = '''// 자동 생성 파일(scripts/car-art/jeep.py) — 직접 고치지 말 것.
// 지프(박스형 SUV) 그림: GetOutlines(getoutlines.com) 무료 도면 Jeep Wrangler Unlimited 2019(옆)·Jeep Wrangler 2018(위·앞·뒤), CC BY 4.0 을 선화로 바꾼 것.
// 면 좌표와 "s_" 규칙은 car-art-data.ts 와 같다. SUV 와 같은 부위 id(위 모습엔 뒷유리·뒷범퍼 없음).
import type { ArtBody } from "./car-art-data";

'''
open(TS, 'w').write(head + 'export const JEEP_ART: ArtBody = ' + json.dumps(V, ensure_ascii=False, indent=1) + ';\n')
print('ok', TS)
