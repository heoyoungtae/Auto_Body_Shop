"""미니밴(카니발) 그림: 대표가 올린 기아 카니발(KA4) 선화 한 장(위·앞·뒤·양옆) → 면별 선화 SVG + 실루엣 + 부위 구역 TS. (대표 2026-12-24 "기아 카니발 이 이미지로 차형 만들 수 있나?")

사용: python3 -I minivan.py OUTDIR ../../src/modules/repair/car-art-minivan.ts && cp OUTDIR/minivan-*.svg ../../public/car/
원본 그림(1550×732)은 선이 1px 이라 자동으로 뽑으면 선이 빠지거나 울퉁불퉁해진다(대표 2026-12-25 "원본으로 다시 선화하라. 생략된 선이 많네").
그래서 원본을 확대해 선마다 좌표를 짚어 옮긴 자료(minivan-lines.txt)를 매끈한 곡선으로 그린다. 고칠 때는 그 자료의 점만 고친다(원본 그림은 없어도 된다).
옆모습은 앞이 왼쪽, 위 모습도 앞이 왼쪽(위쪽이 조수석). 앞·뒤·위는 절반만 적고 대칭으로 뒤집는다.
부위는 승합(van)·SUV 와 같다(예전 승합 그림 기록 호환). 2열 슬라이딩 도어 = 뒷도어(r_door), 맨 뒤 세로 뒷문 = trunk.
"""
import sys, json, subprocess, os
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from scipy.interpolate import Akima1DInterpolator, splprep, splev
from shapely.geometry import Polygon, box as rect, Point
from shapely.ops import unary_union
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from traced_lines import Fold, split, fold_prefix, FOLD_W, FOLD_OP  # noqa: E402  주름선('= ')

BP = os.path.dirname(os.path.abspath(__file__))
OUT, TS = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)

# 면별 차 둘레 네모(minivan-lines.txt 좌표, 왼쪽·위·오른쪽·아래). SVG viewBox = 이 네모 × K
BOX = {'side': (7, 8, 689, 239), 'top': (8, 6, 691, 300), 'front': (6, 6, 302, 242), 'rear': (6, 7, 289, 244)}
K = 3
WIDTH = 1.0  # 선 굵기(원본 px)
WHEELS = [(132.73, 187.38), (531.94, 187.38)]  # 원본에서 잰 바퀴 가운데
TIRE = 50.7
SLACK = 0.22  # 짚은 점에서 벗어나도 되는 폭(원본 px)


def hermite(pts, ax=None, soft=False):
    """점들을 지나는 곡선→ 점·기울기·간격.
    완만하게만 휘는 줄(바퀴 아치·차 둘레)은 고르게 편 3차 스플라인, 곧은 줄과 꺾임이 섞인 줄은 makima(곧은 곳은 곧게, 굽은 곳만 둥글게).
    ax=(축, 합)이면 대칭축에 닿는 끝에 거울 점을 덧대 가운데서 꺾이지 않게 한다"""
    p = np.array(pts, float)
    # 긴 직선 바로 옆에 짧은 굽이가 있으면 직선이 불룩해진다 → 직선 양 끝 가까이에 점을 하나씩 더 둔다
    q = [p[0]]
    ln = np.hypot(*np.diff(p, axis=0).T)
    for i, n in enumerate(ln):
        a, b = p[i], p[i + 1]
        if i > 0 and n > 1.8 * ln[i - 1]:
            q.append(a + (b - a) * min(ln[i - 1] / n, 1 / 3))
        if i < len(ln) - 1 and n > 1.8 * ln[i + 1]:
            q.append(b - (b - a) * min(ln[i + 1] / n, 1 / 3))
        q.append(b)
    p = np.array(q)
    if len(p) == 2:
        return p, np.array([p[1] - p[0]] * 2), np.array([1.0])
    a = b = 0
    k = min(3, len(p) - 1)
    if (p[0] == p[-1]).all():
        p = np.concatenate([p[-1 - k:-1], p, p[1:1 + k]])
        a = b = k
    elif ax:
        i, m = ax

        def mir(z):
            z = z.copy()
            z[:, i] = m - z[:, i]
            return z[::-1]
        head, tail = p[1:1 + k], p[-1 - k:-1]
        if abs(p[-1][i] - m / 2) < 0.1:
            p, b = np.concatenate([p, mir(tail)]), k
        if abs(p[0][i] - m / 2) < 0.1:
            p, a = np.concatenate([mir(head), p]), k
    t = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    dp = np.diff(p, axis=0)
    g = np.unwrap(np.arctan2(dp[:, 1], dp[:, 0]))
    ln = np.diff(t)
    if not soft and (len(p) < 6 or np.abs(np.diff(g)).max() > np.radians(28) or (np.maximum(ln[1:], ln[:-1]) / np.minimum(ln[1:], ln[:-1])).max() > 3.2):
        v = Akima1DInterpolator(t, p, method='makima')(t, 1)
        e = len(p) - b
        return p[a:e], v[a:e], np.diff(t[a:e])
    w = np.ones(len(p))
    if not a:
        w[0] = 50
    if not b:
        w[-1] = 50
    n = len(p)
    tck, _ = splprep(p.T, u=t, w=w, k=min(3, n - 1), s=n * SLACK ** 2)
    p, v = np.stack(splev(t, tck), 1), np.stack(splev(t, tck, der=1), 1)
    e = len(p) - b
    return p[a:e], v[a:e], np.diff(t[a:e])


def beziers(pts, ax=None, soft=False):
    p, v, h = hermite(pts, ax, soft)
    return [(p[i], p[i] + v[i] * h[i] / 3, p[i + 1] - v[i + 1] * h[i] / 3, p[i + 1]) for i in range(len(h))]


def circle(x, y, r):
    c = r * 0.5522847
    q = [(x + r, y), (x, y + r), (x - r, y), (x, y - r), (x + r, y)]
    t = [(0, c), (-c, 0), (0, -c), (c, 0), (0, c)]
    return [tuple(np.array(z, float) for z in (q[i], np.add(q[i], t[i]), np.subtract(q[i + 1], t[i + 1]), q[i + 1])) for i in range(4)]


def wheel(cx, cy):
    """바퀴: 원본의 두 바퀴를 72°씩 돌려 겹쳐 잰 값. 타이어·림·허브·볼트는 정확한 원, 휠 살은 다섯 갈래 두 줄 살"""
    def arc(r, a, b):
        t = np.radians(np.linspace(a, b, 7))
        return np.stack([r * np.sin(t), r * np.cos(t)], 1)

    def ang(x, r):
        return np.degrees(np.arcsin(x / r))
    out = [circle(cx, cy, r) for r in (TIRE, 38.6, 35.4, 5.2)]
    spoke = [np.array([(6.3, 34.85), (5.4, 31), (3.7, 26), (2.6, 22.3), (1.7, 19), (1.25, 16.5), (1.4, 14.2), (2.2, 12.1), (3.6, 10.4), (5.1, 9.45), (6.4, 9.7), (6.8, 10.9),
                       (5.3, 12.5), (4.2, 14.3), (3.7, 16.3), (4.1, 18.6), (5, 20.8), (6.2, 23.8), (7.3, 26.5), (8.6, 29.5), (10, 32.2), (11.2, 33.6)]),
             np.array([(7.9, 21.3), (9.7, 25.6), (11.6, 29.2)])]
    disc = [arc(31.4, -ang(5.5, 31.4), ang(5.5, 31.4)), arc(31.4, ang(9.4, 31.4), 72 - ang(9.4, 31.4)), arc(22.4, -ang(2.65, 22.4), ang(2.65, 22.4)), arc(22.4, ang(5.6, 22.4), 72 - ang(5.6, 22.4))]
    for k in range(5):
        a = np.radians(72 * k)
        R = np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])
        for q in [*spoke, *(z * [-1, 1] for z in spoke), *disc]:
            z = q @ R
            out.append(beziers(np.stack([cx + z[:, 0], cy - z[:, 1]], 1)))
        bx, by = np.array([0, 8.6]) @ R
        out.append(circle(cx + bx, cy - by, 1.9))
    return out


def load():
    """minivan-lines.txt → {면: [선(베지어 조각 목록)]}"""
    out, v, m = {}, None, None
    for ln in open(os.path.join(BP, 'minivan-lines.txt'), encoding='utf-8'):
        ln = ln.strip()
        if not ln or ln[0] == '#':
            continue
        if ln[0] == '[':
            q = ln[1:-1].split()
            v = q[0]
            m = (0 if q[1][:2] == 'mx' else 1, float(q[1][3:])) if len(q) > 1 else None
            out[v] = []
            continue
        fold, ln = fold_prefix(ln)
        one = ln.startswith('one ')
        ax = None if one else m
        soft = ln.startswith('~ ')
        ln = ln[4:] if one else ln[2:] if soft else ln
        if ln.startswith('o '):
            path = circle(*map(float, ln[2:].split(',')))
        else:
            path, cur = [], []
            for t in ln.split():
                cur.append(tuple(map(float, t.rstrip('!').split(','))))
                if t.endswith('!') and len(cur) > 1:
                    path += beziers(cur, ax, soft)
                    cur = cur[-1:]
            if len(cur) > 1:
                path += beziers(cur, ax, soft)
        kind = Fold if fold else list
        out[v].append(kind(path))
        if ax:
            i, c = ax
            out[v].append(kind([tuple(np.array([c - z[0], z[1]] if i == 0 else [z[0], c - z[1]]) for z in seg) for seg in path]))
    for c in WHEELS:
        out['side'] += wheel(*c)
    return out


def svg(paths, box, out):
    x0, y0, x1, y1 = box

    def f(p):  # 좌표는 픽셀 가운데 기준 → 네모 왼쪽 위에서 잰 값 × K
        return ' '.join(f'{(z + 0.5 - o) * K:.1f}'.removesuffix('.0') for z, o in zip(p, (x0, y0)))
    def d(ps):
        return '\n'.join('M' + f(path[0][0]) + ''.join('C' + ' '.join(f(z) for z in seg[1:]) for seg in path) + ('Z' if np.allclose(path[0][0], path[-1][3]) else '') for path in ps)
    edge, fold = split(paths)
    open(out, 'w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {(x1 - x0) * K} {(y1 - y0) * K}" preserveAspectRatio="none">\n'
                         f'<path fill="none" stroke="#000" stroke-width="{WIDTH * K:g}" stroke-linecap="round" stroke-linejoin="round" d="' + d(edge) + '"/>\n'
                         + (f'<path data-fold="1" fill="none" stroke="#000" stroke-opacity="{FOLD_OP}" stroke-width="{WIDTH * K * FOLD_W:g}" stroke-linecap="round" stroke-linejoin="round" d="' + d(fold) + '"/>\n' if fold else '')
                         + '</svg>\n')


def silhouette(paths, box):
    """차 전체 모양(선 바깥 둘레 안쪽을 모두 채운 것), 1px = 원본 1/4 px"""
    q, pad = 4, 8
    x0, y0, x1, y1 = box
    im = Image.new('L', ((x1 - x0) * q + 2 * pad, (y1 - y0) * q + 2 * pad), 0)
    dr = ImageDraw.Draw(im)
    t = np.linspace(0, 1, 9)[:, None]
    for path in paths:
        for a, b, c, d in path:
            z = (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * d
            dr.line([((x + 0.5 - x0) * q + pad, (y + 0.5 - y0) * q + pad) for x, y in z], fill=255, width=q)
    m = ndi.binary_closing(np.array(im) > 0, iterations=4)
    m = ndi.binary_opening(ndi.binary_fill_holes(m), iterations=3)
    lab, n = ndi.label(m)
    size = ndi.sum(m, lab, range(1, n + 1))
    return np.isin(lab, [i + 1 for i, z in enumerate(size) if z > size.max() * 0.01])[pad:-pad, pad:-pad], q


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
        pts = simplify([(ox + x * s, oy + (h - y) * s) for x, y in ring], 0.2)
        parts.append('M' + ' L'.join(f'{x:.1f},{y:.1f}' for x, y in pts) + ' Z')
    return ' '.join(parts)


# ── 그림·배치(build.py 와 같은 규칙: 옆·위는 같은 배율, 앞·뒤는 따로, 바닥선 166) ──
FRAME = {'side': (470, 170), 'top': (470, 200), 'front': (200, 170), 'rear': (200, 170)}
GROUND = 166
LINES = load()
size = {v: (b[2] - b[0], b[3] - b[1]) for v, b in BOX.items()}
sw, sh = size['side']
tw, th = size['top']
s = min(456 / sw, 156 / sh)
st = min(sw * s / tw, 192 / th)  # 위 모습: 옆모습과 같은 길이(원본이 달라 배율이 다르다)
se = 9
for v in ('front', 'rear'):
    w, h = size[v]
    se = min(se, 192 / w, 156 / h)
L = {}
for v, (w, h) in size.items():
    sc = se if v in ('front', 'rear') else st if v == 'top' else s
    fw, fh = FRAME[v]
    W, Hh = w * sc, h * sc
    x = (fw - W) / 2
    y = (fh - Hh) / 2 if v == 'top' else GROUND - Hh
    svg(LINES[v], BOX[v], f'{OUT}/minivan-{v}.svg')
    sil, q = silhouette(LINES[v], BOX[v])
    L[v] = {'x': round(x, 1), 'y': round(y, 1), 'w': round(W, 1), 'h': round(Hh, 1), 'sil': mask_path(sil, sc / q, x, y), 'px': [w, h]}
print('scale', round(s, 3), round(se, 3), {v: (L[v]['x'], L[v]['y'], L[v]['w'], L[v]['h']) for v in L})
json.dump(L, open(f'{OUT}/minivan-layout.json', 'w'))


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


ZP = os.path.join(BP, 'minivan-zones.json')
if not os.path.exists(ZP):
    sys.exit('minivan-zones.json 없음: 그림만 만들었습니다')
P = json.load(open(ZP))


def seam_poly(left, right, W=470, H=170):
    lp = left if left else [(0, 0), (0, H)]
    rp = right if right else [(W, 0), (W, H)]
    return Polygon(lp + rp[::-1]).buffer(0)


def side_shapes(p, sil, H=170):
    """옆모습: 앞도어, 2열 슬라이딩 도어(뒷도어 r_door), 뒤펜더(쿼터), 맨 뒤 뒷문(trunk)"""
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


def top_shapes(p, sil, H=200, W=470):
    # 앞범퍼|후드|앞유리|지붕|뒷유리(뒤 지붕 끝에서 뒷문까지 기운 유리)|뒷문|뒷범퍼 — zones.py 승합과 같은 부위
    a, b, c, d, e, f = p['xs']
    dy = p['dy']
    out = [shape('f_bumper', rect(0, 0, a, H), sil)]
    for part, x1, x2, look in (('hood', a, b, None), ('windshield', b, c, 'glass'), ('roof', c, d, None), ('rear_glass', d, e, 'glass'), ('trunk', e, f, None)):
        out.append(shape(part, rect(x1, dy, x2, H - dy), sil, look))
    out.append(shape('r_bumper', rect(f, 0, W, H), sil))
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
    V[v] = {'img': f'/car/minivan-{v}.svg', 'x': g['x'], 'y': g['y'], 'w': g['w'], 'h': g['h'], 'sil': g['sil'], 'shapes': fn(P[v], sil_poly(g['sil']))}

head = '''// 자동 생성 파일(scripts/car-art/minivan.py) — 직접 고치지 말 것.
// 미니밴(카니발) 그림: 기아 카니발(KA4) 그림을 선화로 바꾼 것(출처는 화면에 적지 않음, 대표 2026-12-25).
// 면 좌표와 "s_" 규칙은 car-art-data.ts 와 같다. 승합(van)·SUV 와 같은 부위 id(2열 슬라이딩 도어 = 뒷도어).
import type { ArtBody } from "./car-art-data";

'''
open(TS, 'w').write(head + 'export const MINIVAN_ART: ArtBody = ' + json.dumps(V, ensure_ascii=False, indent=1) + ';\n')
print('ok', TS)
