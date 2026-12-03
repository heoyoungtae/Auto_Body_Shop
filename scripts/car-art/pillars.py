"""차 그림 옆모습에 A·B·C·D 필러 구역을 더한다(대표 2026-12-03 '견적에 필러 부위').

사용: python3 -I pillars.py ../../src/modules/repair/car-art-pillars.ts   (pip install shapely)
- 경계는 pillar-zones.json(옆 470×170, 앞이 왼쪽, 차형별 a·b·c·d 다각형)에 있다.
- 원본 도면 없이 지금 그림 파일(car-art-data.ts·car-art-pickup.ts)의 실루엣과 부위 구역만 읽는다.
- 필러와 겹치는 다른 부위는 모양(d)에서 필러를 빼서 누르기·칠이 겹치지 않게 한다.
  칸 상자(box)는 그대로 둔다: 예전에 찍은 도어·쿼터 칸(0~8)이 같은 자리를 가리켜 기록이 바뀌지 않는다.
"""
import json, os, re, sys
from shapely.geometry import Polygon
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
        shapes.append({'part': f's_{k}_pillar', 'd': d_of(g), 'box': [round(x0, 1), round(y0, 1), round(x1 - x0, 1), round(y1 - y0, 1)]})
        pils.append(g)
    allp = unary_union(pils)
    cut = {}
    for s in side['shapes']:
        if s.get('clip') is False or ' a' in s['d']:
            continue
        g = poly_of(s['d'])
        if g.intersection(allp).area < 0.5:
            continue
        cut[s['part']] = d_of(g.difference(allp))
    res[body] = {'shapes': shapes, 'cut': cut}

head = '''// 자동 생성 파일(scripts/car-art/pillars.py) — 직접 고치지 말 것. 경계는 scripts/car-art/pillar-zones.json.
// 옆모습 A·B·C·D 필러 구역(대표 2026-12-03). 세단·해치백·픽업은 A·B·C, SUV·승합은 D까지, 1톤 화물은 A·B.
// cut: 필러와 겹치는 부위의 새 모양(d). 칸 상자(box)는 그대로라 예전 기록의 칸이 같은 자리를 가리킨다.
import type { Shape } from "./body-map";

export type PillarArt = { shapes: Shape[]; cut: Record<string, string> };

'''
open(TS, 'w', encoding='utf-8').write(head + 'export const PILLAR_ART: Record<"sedan" | "hatch" | "suv" | "van" | "truck" | "pickup", PillarArt> = ' + json.dumps(res, ensure_ascii=False, indent=1) + ';\n')
print('ok', TS, {b: (len(v['shapes']), sorted(v['cut'])) for b, v in res.items()})
