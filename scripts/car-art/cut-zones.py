"""범퍼 부위 구역 = 오려 낸 범퍼 모양(cuts.json) ∩ 예전 구역(그릴·램프 뺀 것) ∩ 실루엣 → TS 파일.
예전 구역은 범퍼 윗선부터 땅까지·차 폭 전체라 칸 가운데(번호 자리)가 바퀴·견인 고리 위에 찍혔다(대표 2026-12-10).
칸 가운데가 구역 밖이면 그 칸 안 구역의 대표점(없으면 가장 가까운 구역 점)을 번호 자리로 둔다.
사용: npx tsx scripts/car-art/dump-views.ts > /tmp/views.json  (CUT_ZONES 를 비운 상태에서 — 예전 구역이 필요하다)
      python3 -I cut-zones.py /tmp/views.json ../../src/modules/repair/car-art-cut-zones.ts"""
import json, os, re, sys
from shapely.geometry import Point, Polygon, box as rect
from shapely.ops import nearest_points, unary_union

VIEWS, TS = sys.argv[1], sys.argv[2]
V = json.load(open(VIEWS))
C = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cuts.json')))
PARTS = ('f_bumper', 'r_bumper')


def poly(d):
    polys = []
    for sub in re.split(r'(?=M)', d):
        nums = re.findall(r'-?\d+(?:\.\d+)?', sub)
        if len(nums) >= 6:
            polys.append(Polygon(list(zip(map(float, nums[0::2]), map(float, nums[1::2])))).buffer(0))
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
for body, views in C.items():
    if body.startswith('_'):
        continue
    for vn, parts in views.items():
        v = next(x for x in V[body] if x['view'] == vn)
        sil = poly(v['sil']).buffer(0.6)
        for part in PARTS:
            if part not in parts:
                continue
            old = next(s for s in v['shapes'] if s['part'] == part)
            g = Polygon(parts[part]).buffer(0).intersection(poly(old['d'])).intersection(sil).simplify(0.2)
            g = unary_union([p for p in getattr(g, 'geoms', [g]) if p.geom_type == 'Polygon' and p.area >= 1])
            x0, y0, x1, y1 = g.bounds
            bx = [round(x0, 1), round(y0, 1), round(x1 - x0, 1), round(y1 - y0, 1)]
            anchor = {}
            for c in range(9):
                cw, ch = bx[2] / 3, bx[3] / 3
                cx0, cy0 = bx[0] + cw * (c % 3), bx[1] + ch * (c // 3)
                ctr = Point(cx0 + cw / 2, cy0 + ch / 2)
                if g.buffer(-1.5).contains(ctr):
                    continue
                part_in = g.intersection(rect(cx0, cy0, cx0 + cw, cy0 + ch))
                p = part_in.representative_point() if part_in.area > 4 else nearest_points(g.buffer(-1.5), ctr)[0]
                anchor[str(c)] = [round(p.x, 1), round(p.y, 1)]
            z = {'d': d_of(g), 'box': bx}
            if anchor:
                z['anchor'] = anchor
            res.setdefault(body, {}).setdefault(vn, {})[part] = z

with open(TS, 'w') as f:
    f.write('// 자동 생성 파일(scripts/car-art/cut-zones.py) — 직접 고치지 말 것.\n')
    f.write('// 범퍼 부위 구역 = 오려 낸 범퍼 모양 ∩ 예전 구역(그릴·램프 뺀 것). 칸 상자·번호 자리도 이 모양으로(대표 2026-12-10).\n')
    f.write('export type CutZone = { d: string; box: [number, number, number, number]; anchor?: Record<string, [number, number]> };\n')
    f.write('export const CUT_ZONES: Record<string, Partial<Record<"front" | "rear", Record<string, CutZone>>>> = ')
    f.write(json.dumps(res, ensure_ascii=False, indent=1))
    f.write(';\n')
