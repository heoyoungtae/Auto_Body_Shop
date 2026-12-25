"""앞·뒷모습 타이어를 범퍼 칸에서 빼고 그 쪽 바퀴 부위로(대표 2026-12-25 "앞뒤에서도 타이어가 포함된 이유는?").
타이어 자리 = car-art-mask.ts 의 타이어(glass-lamp.py). 그 타이어가 차지한 세로 띠를 범퍼 네모 아래 끝까지 잘라 낸다.
차형 TS 를 다시 만들면(어느 스크립트든) 그 뒤에 이것도 다시 돌린다:
  python3 -I tire-zones.py ../../src/modules/repair/car-art-accent.ts ...
traced_car.py 차형에도 돌린다(차 모양으로 잡은 타이어보다 덮개가 정확하다). 여러 번 돌려도 같다.
끝으로 앞·뒤·위 모습에서 차 모양 안인데 어느 부위에도 안 든 빈틈(칠이 비어 흰 곳)을 맞닿은 선이 가장 긴 부위에 붙인다
(대표 2026-12-25 "색이 칠해지지 않고 비어있게 보이는 것은?"). 옆모습은 바퀴가 호(a) 경로라 건너뛴다.
--png DIR(node rast.cjs DIR 결과)을 주면 차 모양(sil)을 선화 바깥선까지 넓힌 뒤 메운다:
  python3 -I tire-zones.py --png /tmp/car-png ../../src/modules/repair/car-art-*.ts"""
import json, os, re, sys
from shapely.geometry import Point, Polygon, box
from shapely.ops import unary_union
from shapely import affinity

SRC = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../src/modules/repair')


def polys(d):
    out = []
    for sub in re.findall(r'M[^MZ]*Z?', d):
        n = list(map(float, re.findall(r'-?\d+\.?\d*', sub)))
        if len(n) >= 6:
            out.append(Polygon(list(zip(n[0::2], n[1::2]))).buffer(0))
    return unary_union(out) if out else Polygon()


def fmt(v):
    t = f'{v:.1f}'
    return t[:-2] if t.endswith('.0') else t


def d_of(g):
    return ' '.join('M' + ' L'.join(f'{fmt(x)},{fmt(y)}' for x, y in list(p.exterior.coords)[:-1]) + ' Z'
                    for p in getattr(g, 'geoms', [g]) if not p.is_empty and p.area >= 1)


def drawn(f, v):
    """선화 그림(png, viewBox 크기)의 바깥선 안쪽 = 차 모양, 화면 좌표로"""
    import cv2, numpy as np
    g = cv2.imread(f, 0)
    H, W = g.shape
    ff = np.pad((g > 200).astype(np.uint8), 1, constant_values=1)
    cv2.floodFill(ff, np.zeros((H + 4, W + 4), np.uint8), (0, 0), 2)
    inside = cv2.morphologyEx((ff[1:-1, 1:-1] != 2).astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    cs, _ = cv2.findContours(inside, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    sx, sy = v['w'] / W, v['h'] / H
    ps = [Polygon([(v['x'] + x * sx, v['y'] + y * sy) for x, y in cv2.approxPolyDP(c, 0.8, True).reshape(-1, 2)]).buffer(0)
          for c in cs if cv2.contourArea(c) >= g.size * 0.005]
    return unary_union(ps) if ps else Polygon()


# 예전 차형(세단·해치백·SUV·승합·화물·픽업) 범퍼는 화면에서 CUT_ZONES 모양으로 바뀐다(cut-zones.py) → 빈틈도 그 모양으로 센다.
# 순서: 이것 → (CUT_ZONES 비우고) dump-views.ts·cut-zones.py → 이것 한 번 더
_c = open(os.path.join(SRC, 'car-art-cut-zones.ts'), encoding='utf-8').read()
CUT = json.loads(_c[_c.index('= {', _c.index('export const CUT_ZONES')) + 2:_c.rindex('}') + 1])
GL = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'glass-lamp.json')))


def circ_d(cx, cy, r):
    return f'M{fmt(cx - r)},{fmt(cy)} a{fmt(r)},{fmt(r)} 0 1,0 {fmt(2 * r)},0 a{fmt(r)},{fmt(r)} 0 1,0 -{fmt(2 * r)},0 Z'


def side_wells(v):
    """옆모습: 바퀴 칸을 선화 타이어 크기로 줄이고, 바퀴집(타이어와 휠 아치 사이, mask well)과 줄어든 자리는
    앞바퀴는 앞펜더·뒷바퀴는 뒤펜더 부위로(대표 2026-12-25 '펜더 부위로, 짙은 회색')"""
    m = MASK.get(v['img'])
    g = GL.get(os.path.basename(v['img'])[:-4], {})
    if not m or len(g.get('wheels', [])) != 2:
        return
    sx, sy = v['w'] / m['w'], v['h'] / m['h']
    tf = lambda d: affinity.affine_transform(polys(d), [sx, 0, 0, sy, v['x'], v['y']])
    body = unary_union([tf(m['body']), tf(m.get('well', ''))]).buffer(0)
    by = {x['part']: x for x in v['shapes']}
    others = unary_union([polys(x['d']) for x in v['shapes'] if x.get('clip', True) and x['part'] not in ('s_f_fender', 's_quarter')])
    for (cx, cy, R, _), wn, fn in zip(sorted(g['wheels']), ('s_f_wheel', 's_r_wheel'), ('s_f_fender', 's_quarter')):
        w, f = by.get(wn), by.get(fn)
        if not w or not f:
            continue
        X, Y, r = v['x'] + cx * sx, v['y'] + cy * sy, R * sx
        mm = re.match(r'M(-?[\d.]+),(-?[\d.]+) a([\d.]+)', w['d'])
        old = Point(float(mm[1]) + float(mm[3]), float(mm[2])).buffer(float(mm[3])) if mm else Polygon()
        new = Point(X, Y).buffer(r, 64)
        extra = unary_union([old, tf(m.get('well', ''))]).difference(new).intersection(body).difference(others)
        u = unary_union([polys(f['d']), extra.buffer(0.05)]).buffer(0)
        u = unary_union([q for q in getattr(u, 'geoms', [u]) if q.area >= 1])
        if not any(q.interiors for q in getattr(u, 'geoms', [u])):
            f['d'] = d_of(u)
        w['d'] = circ_d(X, Y, r)
        w['box'] = [round(X - r, 1), round(Y - r, 1), round(2 * r, 1), round(2 * r, 1)]


PNG = None
if sys.argv[1:2] == ['--png']:
    PNG = sys.argv[2]
    sys.argv[1:3] = []
s = open(os.path.join(SRC, 'car-art-mask.ts'), encoding='utf-8').read()
MASK = json.loads(re.sub(r',\s*}', '}', s[s.index('> = {') + 4:s.rindex('}') + 1]))
WHEELS = {'front': ('r_f_wheel', 'l_f_wheel'), 'rear': ('l_r_wheel', 'r_r_wheel')}
for path in sys.argv[1:]:
    s = open(path, encoding='utf-8').read()
    i = s.index('= {', s.index('export const')) + 2
    art = json.loads(s[i:s.rindex('}') + 1])
    done = []
    # car-art-data.ts 는 차형 여럿(세단·해치백·SUV·승합·화물)을 한 파일에
    keys = ['pickup' if 'PICKUP' in s else ''] if 'side' in art else list(art.keys())
    bodies = [art] if 'side' in art else list(art.values())
    for b in bodies:
        if b.get('side'):
            side_wells(b['side'])
    if PNG:
        # 차 모양(sil)이 선화보다 좁아 선화 안인데 칠이 빈 곳(펜더 끝·범퍼 모서리·타이어): 선화 바깥선(rast.cjs 그림)까지 넓힌다. 타이어 자르기보다 먼저
        for v in (b.get(w) for b in bodies for w in ('front', 'rear', 'top')):
            if not v:
                continue
            sil = polys(v['sil'])
            f = os.path.join(PNG, os.path.basename(v['img']).replace('.svg', '.png'))
            if os.path.exists(f):
                out = drawn(f, v)
                if out.difference(sil).area >= 3:
                    sil = unary_union([sil, out]).buffer(0)
                    v['sil'] = ' '.join(d_of(q) for q in getattr(sil, 'geoms', [sil]) if not q.interiors) or v['sil']
    for (view, (left, right)), b in ((w, b) for b in bodies for w in WHEELS.items()):
        v = b.get(view)
        m = v and MASK.get(v['img'])
        if not m:
            continue
        # 이미 바퀴 칸이 있으면(traced_car.py 가 차 모양으로 잡은 것) 지우고 타이어 덮개로 다시 잡는다
        v['shapes'] = [x for x in v['shapes'] if x['part'] not in (left, right)]
        W, H = 200, 170
        sil = polys(v['sil'])
        sx, sy = v['w'] / m['w'], v['h'] / m['h']
        t = affinity.affine_transform(polys(m['tire']), [sx, 0, 0, sy, v['x'], v['y']]).intersection(sil)
        cols = unary_union([box(*g.bounds[:3], H + 2) for g in getattr(t, 'geoms', [t]) if g.area > 1])
        if cols.is_empty:
            continue
        bump = 'f_bumper' if view == 'front' else 'r_bumper'
        for x in v['shapes']:
            if x['part'] == bump:
                g = polys(x['d']).difference(cols)
                x['d'] = d_of(g)
                b = g.intersection(sil).bounds
                x['box'] = [round(b[0], 1), round(b[1], 1), round(b[2] - b[0], 1), round(b[3] - b[1], 1)]
        tz = cols.intersection(sil)
        for n, r in ((left, box(0, 0, W / 2, H + 2)), (right, box(W / 2, 0, W, H + 2))):
            g = tz.intersection(r)
            if g.is_empty:
                continue
            b = g.bounds
            v['shapes'].append({'part': n, 'd': d_of(g), 'box': [round(b[0], 1), round(b[1], 1), round(b[2] - b[0], 1), round(b[3] - b[1], 1)]})
        done.append(view)
    for key, view, v in ((k, w, b.get(w)) for k, b in zip(keys, bodies) for w in ('front', 'rear', 'top')):
        if not v:
            continue
        cz = CUT.get(key, {}).get(view, {})
        sil = polys(v['sil'])
        own = [x for x in v['shapes'] if x.get('clip', True) and x['part'] not in cz]
        if not own or any('a' in x['d'] for x in own):
            continue
        # 범퍼가 CUT_ZONES 모양이면 그 모양을 고친다(차형 TS 쪽 범퍼는 화면에 안 쓰임)
        cand = own + [{'part': k, 'cut': z} for k, z in cz.items()]
        dd = lambda x: x['cut']['d'] if 'cut' in x else x['d']
        gap = sil.difference(unary_union([polys(dd(x)) for x in cand] + [polys(x['d']) for x in v['shapes'] if x not in own and x['part'] not in cz]))
        pieces = []
        for g in getattr(gap, 'geoms', [gap]):
            if g.interiors:
                # 다른 부위를 둘러싼 고리 모양 빈틈(화물차 뒤 범퍼 둘레): 좌우로 갈라 붙인다
                x0, y0, x1, y1 = g.bounds
                st = (x1 - x0) / 6
                pieces += [q for k in range(6) for h in [box(x0 + k * st - (k == 0), y0 - 1, x0 + (k + 1) * st + (k == 5), y1 + 1)]
                           for q in getattr(g.intersection(h), 'geoms', [g.intersection(h)])]
            else:
                pieces.append(g)
        for g in pieces:
            if g.is_empty or g.area < 3 or g.geom_type != 'Polygon':
                continue
            ring = g.buffer(0.8)
            touch = lambda x: ring.intersection(polys(dd(x))).area
            # 바퀴는 맨 나중(타이어 자리만 바퀴로 둔다)
            top = max(touch(x) for x in cand)
            # 앞·뒤 모습: 범퍼와도 꽤 맞닿았으면 범퍼(범퍼 아래·옆 끝 빈틈이 램프·적재함 뒷문으로 가지 않게)
            pref = lambda x: view != 'top' and x['part'].endswith('bumper') and touch(x) >= 0.3 * top
            for best in sorted(cand, key=lambda x: (x['part'].endswith('wheel'), not pref(x), -touch(x))):
                if touch(best) <= 0:
                    continue
                u = unary_union([polys(dd(best)), g.buffer(0.05)]).buffer(0)
                if any(q.interiors for q in getattr(u, 'geoms', [u])):
                    continue  # 속 구멍은 d 로 못 적는다 → 다음으로 많이 맞닿은 부위
                b = u.intersection(sil).bounds
                bx = [round(b[0], 1), round(b[1], 1), round(b[2] - b[0], 1), round(b[3] - b[1], 1)]
                (best['cut'] if 'cut' in best else best).update(d=d_of(u), box=bx)
                break
    open(path, 'w', encoding='utf-8').write(s[:i] + json.dumps(art, ensure_ascii=False, indent=1) + ';\n')
    print(os.path.basename(path), done)
open(os.path.join(SRC, 'car-art-cut-zones.ts'), 'w', encoding='utf-8').write(
    _c[:_c.index('= {', _c.index('export const CUT_ZONES')) + 2] + json.dumps(CUT, ensure_ascii=False, indent=1) + ';\n')
