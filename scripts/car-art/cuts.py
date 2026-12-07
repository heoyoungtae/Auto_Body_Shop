"""탈부착 부품 오려 낸 모양(앞·뒷모습의 범퍼·그릴·램프·트렁크) → TS 파일.
사용: npx tsx scripts/car-art/dump-views.ts > /tmp/views.json
      python3 -I cuts.py /tmp/views.json ../../src/modules/repair/car-art-cuts.ts
경계는 cuts.json(면 좌표 다각형, 그림 왼쪽 것만 — 오른쪽은 x→200-x)에 손으로 적었다. 실루엣으로 자른다."""
import json, os, re, sys
from shapely.geometry import Polygon
from shapely.ops import unary_union

VIEWS, TS = sys.argv[1], sys.argv[2]
V = json.load(open(VIEWS))
C = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cuts.json')))


def sil_poly(d):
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


def other(part):
    return ('l_' + part[2:]) if part.startswith('r_') else ('r_' + part[2:]) if part.startswith('l_') else None


res = {}
for body, views in C.items():
    if body.startswith('_'):
        continue
    res[body] = {}
    for vn, parts in views.items():
        v = next(x for x in V[body] if x['view'] == vn)
        sil = sil_poly(v['sil']).buffer(0.6)
        out = {}
        for part, pts in parts.items():
            for name, ps in [(part, pts)] + ([(other(part), [[200 - x, y] for x, y in pts])] if other(part) else []):
                g = Polygon(ps).buffer(0).intersection(sil).simplify(0.2)
                out[name] = d_of(g)
        res[body][vn] = out

with open(TS, 'w') as f:
    f.write('// 자동 생성 파일(scripts/car-art/cuts.py) — 직접 고치지 말 것.\n')
    f.write('// 탈부착 부품을 차 그림에서 오려 낸 모양(앞·뒷모습 면 좌표). 떼어 낸 부품 그림과 빗금 자리에 쓴다(대표 2026-12-07).\n')
    f.write('export const CAR_CUTS: Record<string, Partial<Record<"front" | "rear", Record<string, string>>>> = ')
    f.write(json.dumps(res, ensure_ascii=False, indent=1))
    f.write(';\n')
