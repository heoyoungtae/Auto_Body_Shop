"""차 그림 옆모습에 A·B·C·D 필러 구역을 더한다(대표 2026-12-03 '견적에 필러 부위').

사용: python3 -I pillars.py ../../src/modules/repair/car-art-pillars.ts   (pip install shapely)
- 경계는 pillar-zones.json(옆 470×170, 앞이 왼쪽, 차형별 a·b·c·d 다각형)에 있다.
- 원본 도면 없이 지금 그림 파일(car-art-data.ts·car-art-pickup.ts)의 실루엣과 부위 구역만 읽는다.
- 번호 기호 자리(pin)는 필러 아래 끝이 도어 선과 만나는 곳(A 앞도어 앞선·B 도어 사이·C 뒤도어 뒷선, D는 가운데).
- 필러와 겹치는 다른 부위는 모양(d)에서 필러를 빼서 누르기·칠이 겹치지 않게 한다.
  칸 상자(box)는 그대로 둔다: 예전에 찍은 도어·쿼터 칸(0~8)이 같은 자리를 가리켜 기록이 바뀌지 않는다.
"""
import json, os, re, sys
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

BP = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(BP, '../../src/modules/repair')
TS = sys.argv[1]


def load_ts(name, start):
    s = open(os.path.join(SRC, name), encoding='utf-8').read()
    i = s.index(start) + len(start) - 1
    return json.loads(s[i:s.rindex('}') + 1])


ART = load_ts('car-art-data.ts', '> = {')
ART['pickup'] = load_ts('car-art-pickup.ts', 'ArtBody = {')
Z = json.load(open(os.path.join(BP, 'pillar-zones.json'), encoding='utf-8'))


def poly_of(d):
    """M x,y L x,y ... Z (여러 조각) → 다각형. 원(a 명령)은 다루지 않는다(바퀴는 필러와 안 겹침)"""
    polys = []
    for sub in d.split('M')[1:]:
        pts = [tuple(map(float, p.strip(' Z').split(','))) for p in sub.replace('L', '|').split('|') if p.strip(' Z')]
        if len(pts) >= 3:
            polys.append(Polygon(pts).buffer(0))
    return unary_union(polys)


def fmt(v):
    s = f'{v:.1f}'
    return s[:-2] if s.endswith('.0') else s


def d_of(g):
    out = []
    for p in getattr(g, 'geoms', [g]):
        if p.is_empty or p.area < 1:
            continue
        out.append('M' + ' L'.join(f'{fmt(x)},{fmt(y)}' for x, y in list(p.exterior.coords)[:-1]) + ' Z')
    return ' '.join(out)


def seam_x(side, part, y, end):
    """부위(도어) 모양을 높이 y에서 가로로 자른 왼쪽(min)·오른쪽(max) 끝 x"""
    s = next((x for x in side['shapes'] if x['part'] == part), None)
    if not s:
        return None
    from shapely.geometry import LineString
    cut = poly_of(s['d']).intersection(LineString([(-10, y), (480, y)]))
    if cut.is_empty:
        return None
    b = cut.bounds
    return b[0] if end == 'min' else b[2]


def pin_of(side, k, g):
    """번호 기호 자리(대표 2026-12-03 "필러의 위치도 도어 선 위치로"): 필러 아래 끝이 도어 선과 만나는 곳.
    A=앞도어 앞선, B=앞·뒤 도어 사이(뒤도어 없으면 앞도어 뒷선), C=뒤도어 뒷선. D는 도어 선이 없어 필러 가운데"""
    y = round(g.bounds[3] + 6, 1)
    x = None
    if k == 'a':
        x = seam_x(side, 's_f_door', y, 'min')
    elif k == 'b':
        x = seam_x(side, 's_r_door', y, 'min') or seam_x(side, 's_f_door', y, 'max')
    elif k == 'c':
        x = seam_x(side, 's_r_door', y, 'max')
    return [round(x, 1), y] if x is not None else None


res = {}
for body, zones in Z.items():
    side = ART[body]['side']
    sil = poly_of(side['sil'])
    shapes, pils = [], []
    for k, pts in zones.items():
        g = Polygon(pts).buffer(0)
        c = g.intersection(sil)
        if c.is_empty:
            raise SystemExit(f'{body} {k}: 실루엣 밖')
        x0, y0, x1, y1 = c.bounds
        sh = {'part': f's_{k}_pillar', 'd': d_of(g), 'box': [round(x0, 1), round(y0, 1), round(x1 - x0, 1), round(y1 - y0, 1)]}
        p = pin_of(side, k, g)
        if p:
            sh['pin'] = p
        shapes.append(sh)
        pils.append(g)
    allp = unary_union(pils)
    # 뒤펜더(쿼터) 칸 상자는 벨트 라인(유리 아래)부터(대표 2026-12-04 "이 부위의 위치가 맞는가?"):
    # 예전 상자는 지붕까지 잡아 '앞 위' 칸이 C필러·뒷유리 옆에 놓였다. 판금 면 위에 3×3 칸이 오게 한다.
    # 세단은 C필러 뒤 벨트 위가 뒷유리라 그 부분을 쿼터 모양에서도 뺀다(해치백·SUV·승합은 뒤측면 유리 둘레라 그대로).
    rear = [Polygon(zones['c']).buffer(0)] if 'c' in zones else []
    belt = round(max(g.bounds[3] for g in rear), 1) if rear and body in ('sedan', 'hatch', 'suv', 'van') else None
    glass = box(Polygon(zones['c']).bounds[0], -10, 480, belt) if belt and body == 'sedan' else None
    door_belt = round(Polygon(zones['a' if body == 'truck' else 'b']).bounds[3], 1)
    cut, boxes = {}, {}
    for s in side['shapes']:
        if s.get('clip') is False or ' a' in s['d']:
            continue
        g = poly_of(s['d'])
        # 도어 칸 상자도 창문 아래(벨트 라인)부터(대표 2026-12-04 "제안대로"): B필러 아래 끝 높이(1톤 화물은 B필러가 뒤판이라 A필러 아래 끝)
        if s['part'] in ('s_f_door', 's_r_door') and door_belt:
            x0, y0, w, h = s['box']
            boxes[s['part']] = [x0, door_belt, w, round(y0 + h - door_belt, 1)]
        if s['part'] == 's_quarter' and belt:
            x0, y0, w, h = s['box']
            boxes['s_quarter'] = [x0, belt, w, round(y0 + h - belt, 1)]
            if glass is not None:
                g = g.difference(glass)
                cut[s['part']] = d_of(g.difference(allp))
                continue
        if g.intersection(allp).area < 0.5:
            continue
        cut[s['part']] = d_of(g.difference(allp))
    res[body] = {'shapes': shapes, 'cut': cut, 'box': boxes}

head = '''// 자동 생성 파일(scripts/car-art/pillars.py) — 직접 고치지 말 것. 경계는 scripts/car-art/pillar-zones.json.
// 옆모습 A·B·C·D 필러 구역(대표 2026-12-03). 세단·픽업은 A·B·C, 해치백(왜건)·SUV·승합은 D까지, 1톤 화물은 A·B.
// cut: 필러와 겹치는 부위의 새 모양(d). box: 칸 상자를 바꾼 부위(도어·뒤펜더는 벨트 라인부터, 대표 2026-12-04).
import type { Shape } from "./body-map";

export type PillarArt = { shapes: Shape[]; cut: Record<string, string>; /** 칸 상자를 바꾼 부위(뒤펜더는 벨트 라인부터) */ box: Record<string, [number, number, number, number]> };

'''
open(TS, 'w', encoding='utf-8').write(head + 'export const PILLAR_ART: Record<"sedan" | "hatch" | "suv" | "van" | "truck" | "pickup", PillarArt> = ' + json.dumps(res, ensure_ascii=False, indent=1) + ';\n')
print('ok', TS, {b: (len(v['shapes']), sorted(v['cut'])) for b, v in res.items()})
