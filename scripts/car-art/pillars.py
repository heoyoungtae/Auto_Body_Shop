"""차 그림 옆모습에 A·B·C·D 필러 구역을 더한다(대표 2026-12-03 '견적에 필러 부위').

사용: python3 -I pillars.py ../../src/modules/repair/car-art-pillars.ts   (pip install shapely)
- 경계는 pillar-zones.json(옆 470×170, 앞이 왼쪽, 차형별 a·b·c·d 다각형)에 있다.
- 원본 도면 없이 지금 그림 파일(car-art-data.ts·car-art-pickup.ts)의 실루엣과 부위 구역만 읽는다.
- 번호 기호 자리(pin)는 필러 아래 끝이 도어 선과 만나는 곳(A 앞도어 앞선·B 도어 사이·C 뒤도어 뒷선, D는 가운데).
- 필러와 겹치는 다른 부위는 모양(d)에서 필러를 빼서 누르기·칠이 겹치지 않게 한다.
  칸 상자(box)는 그대로 둔다: 예전에 찍은 도어·쿼터 칸(0~8)이 같은 자리를 가리켜 기록이 바뀌지 않는다.
- 바퀴(휠·타이어)와 겹치는 펜더·쿼터·실·적재함은 모양에서 바퀴를 뺀다(대표 2026-12-04 "바퀴, 휠에 색칠되고 번호도 그 위에 찍히면 안 된다").
- anchor: 칸 가운데가 바퀴 위·부위 밖이면 그 칸의 번호 자리를 칸 안 판금 면으로 옮긴다(모든 면). 칸 번호(기록)는 그대로.
"""
import json, os, re, sys
from shapely.geometry import Point, Polygon, box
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
# 쿠페(2026-12-10): 위 모습이 없어 앞·뒷모습만(위 모습은 세단 것을 합쳐 쓴다)
ART['coupe'] = load_ts('car-art-coupe.ts', 'ArtView } = {')
# 3도어 해치백(2026-12-15): 네 면 모두 원본에서 만든 그림
ART['hatch3'] = load_ts('car-art-hatch3.ts', 'ArtBody = {')
# 지프(2026-12-19): 네 면 모두 원본에서 만든 그림, SUV 처럼 A·B·C·D
ART['jeep'] = load_ts('car-art-jeep.ts', 'ArtBody = {')
# 미니밴(카니발, 2026-12-24): 대표가 올린 선화, 승합처럼 A·B·C·D(B=앞도어 뒤, C=슬라이딩 도어 뒤)
ART['minivan'] = load_ts('car-art-minivan.ts', 'ArtBody = {')
# 엑센트(2026-12-24): 대표가 올린 현대 엑센트 도면. 해치백은 A·B·C·D, 세단은 A·B·C
ART['ray'] = load_ts('car-art-ray.ts', 'ArtBody = {')
ART['accent'] = load_ts('car-art-accent.ts', 'ArtBody = {')
ART['accent_sedan'] = load_ts('car-art-accent-sedan.ts', 'ArtBody = {')
# 그랜저(2026-12-25): 대표가 올린 그랜저 GN7·HG 도면. 세단처럼 A·B·C
# 아반떼(2026-12-25): 대표가 올린 아반떼 CN7·CN7 부분변경 도면. 세단처럼 A·B·C
ART['grandeur'] = load_ts('car-art-grandeur.ts', 'ArtBody = {')
ART['grandeur_hg'] = load_ts('car-art-grandeur-hg.ts', 'ArtBody = {')
ART['grandeur_ig'] = load_ts('car-art-grandeur-ig.ts', 'ArtBody = {')
ART['sonata_lf'] = load_ts('car-art-sonata-lf.ts', 'ArtBody = {')
ART['k7_yg'] = load_ts('car-art-k7-yg.ts', 'ArtBody = {')
ART['k7_premier'] = load_ts('car-art-k7-premier.ts', 'ArtBody = {')
ART['casper'] = load_ts('car-art-casper.ts', 'ArtBody = {')
ART['tivoli'] = load_ts('car-art-tivoli.ts', 'ArtBody = {')
ART['trax_crossover'] = load_ts('car-art-trax-crossover.ts', 'ArtBody = {')
ART['trax'] = load_ts('car-art-trax.ts', 'ArtBody = {')
ART['seltos'] = load_ts('car-art-seltos.ts', 'ArtBody = {')
ART['seltos_fl'] = load_ts('car-art-seltos-fl.ts', 'ArtBody = {')
ART['sonata_dn8_early'] = load_ts('car-art-sonata-dn8-early.ts', 'ArtBody = {')
ART['k8'] = load_ts('car-art-k8.ts', 'ArtBody = {')
ART['tucson_nx4'] = load_ts('car-art-tucson-nx4.ts', 'ArtBody = {')
# 세 번째 묶음(2026-12-25): SUV 는 A·B·C·D, 세단은 A·B·C
for b in ('sorento_mq4', 'model3', 'sportage_nq5', 'sonata_dn8', 'kona_sx2', 'kona_os', 'g80_dh', 'k5_dl3', 'k5_jf', 'ioniq5', 'ioniq5_fl',
          'morning_ja', 'spark_m300', 'bmw5_g30', 'avante_md', 'sm6', 'g70', 'g70_sb', 'korando_c300', 'gv70', 'venue', 'gv80'):
    ART[b] = load_ts(f"car-art-{b.replace('_', '-')}.ts", 'ArtBody = {')
# 싼타페 세대별·팰리세이드(2026-12-25): 대표가 올린 도면, SUV 처럼 A·B·C·D
for b, f in (('santafe_cm', 'santafe-cm'), ('santafe_tm', 'santafe-tm'), ('santafe_mx5', 'santafe-mx5'), ('santafe_dm', 'santafe-dm'), ('palisade', 'palisade')):
    ART[b] = load_ts(f'car-art-{f}.ts', 'ArtBody = {')
ART['avante_cn7'] = load_ts('car-art-avante-cn7.ts', 'ArtBody = {')
ART['avante_cn7fl'] = load_ts('car-art-avante-cn7fl.ts', 'ArtBody = {')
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


def no_holes(g):
    """구멍(바퀴가 부위 안에 통째로 든 경우)은 SVG 한 겹 경로로 못 그려서, 구멍 아래로 가는 틈(0.2)을 내어 한 조각으로 만든다.
    틈은 바퀴 아래(실루엣 밖)라 화면에 선이 보이지 않는다"""
    out = []
    for p in getattr(g, 'geoms', [g]):
        if p.is_empty:
            continue
        while p.geom_type == 'Polygon' and p.interiors:
            h = Polygon(p.interiors[0])
            x = h.centroid.x
            p = p.difference(box(x - 0.1, h.bounds[1] + 1, x + 0.1, p.bounds[3] + 1))
        out.extend(q for q in getattr(p, 'geoms', [p]) if q.geom_type == 'Polygon')
    return out


def d_of(g):
    out = []
    for p in no_holes(g):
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


def wheels_of(side):
    """옆모습 바퀴 원(M x,y a r,r ...) → 원보다 조금 크게(타이어 선까지)"""
    out = []
    for sh in side['shapes']:
        m = re.match(r'M([\d.]+),([\d.]+) a([\d.]+)', sh['d'])
        if sh['part'].endswith('wheel') and m:
            x, y, r = map(float, m.groups())
            out.append(Point(x + r, y).buffer(r + 1.5))
    return unary_union(out) if out else None


def anchors_of(shapes, sil, avoid=None):
    """칸 가운데가 부위 밖(바퀴 위 포함)이면 그 칸 안 판금 면의 가운데쯤으로 옮긴 자리.
    번호 기호(반지름 약 8)가 바퀴에 걸치지 않게 바퀴는 6만큼 넓혀 피하고, 실루엣 밖(바퀴 아래 틈)은 쓰지 않는다"""
    res = {}
    avoid = avoid.buffer(6) if avoid is not None else None
    for sh in shapes:
        if sh.get('clip') is False or ' a' in sh['d'] or sh.get('pin'):
            continue
        g = poly_of(sh['d']).intersection(sil)
        if avoid is not None:
            g = g.difference(avoid)
        if g.is_empty:
            continue
        bx, by, bw, bh = sh['box']
        inner = g.buffer(-5)
        if inner.is_empty:
            inner = g
        ctrs = [Point(bx + bw * (c % 3 + .5) / 3, by + bh * (c // 3 + .5) / 3) for c in range(9)]
        # 칸 가운데가 부위 안(바퀴 둘레 빼고)이면 그대로 둔다. 얇은 부위(램프·위 모습 도어 띠)는 가운데가 안이면 옮기지 않는다
        ok = [g.contains(p) for p in ctrs]
        cells = {}
        pts = {c: ctrs[c] for c in range(9) if ok[c]}
        for c in range(9):
            if ok[c]:
                continue
            col, row = c % 3, c // 3
            rect = box(bx + bw * col / 3 - 2, by + bh * row / 3 - 2, bx + bw * (col + 1) / 3 + 2, by + bh * (row + 1) / 3 + 2)
            area = inner.intersection(rect)
            if area.is_empty or area.area < 4:
                # 칸 안에 판금 면이 없으면 칸 상자(3×3 전체) 안 판금 면에서 찾는다
                area = inner.intersection(box(bx, by, bx + bw, by + bh))
                if area.is_empty:
                    area = inner
            # 칸 가운데에 가까우면서 이 부위의 다른 번호 자리와 16(기호 지름) 넘게 떨어진 곳(2 간격으로 찾음)
            x0, y0, x1, y1 = area.bounds
            best, bs = None, None
            y = y0
            while y <= y1:
                x = x0
                while x <= x1:
                    q = Point(x, y)
                    if area.contains(q):
                        near = min([q.distance(o) for o in pts.values()] or [99])
                        sc = q.distance(ctrs[c]) + (0 if near >= 16 else 200 + (16 - near) * 10)
                        if bs is None or sc < bs:
                            best, bs = q, sc
                    x += 2
                y += 2
            if best is None:
                best = area.representative_point()
            pts[c] = best
            cells[str(c)] = [round(best.x, 1), round(best.y, 1)]
        if cells:
            res[sh['part']] = cells
    return res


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
    belt = round(max(g.bounds[3] for g in rear), 1) if rear and body in ('sedan', 'hatch', 'suv', 'van', 'coupe', 'hatch3', 'jeep', 'minivan', 'ray', 'casper', 'tivoli', 'tucson_nx4', 'sorento_mq4', 'model3', 'sportage_nq5', 'sonata_dn8', 'kona_sx2', 'kona_os', 'g80_dh', 'k5_dl3', 'k5_jf', 'ioniq5', 'ioniq5_fl', 'morning_ja', 'spark_m300', 'bmw5_g30', 'avante_md', 'sm6', 'g70', 'g70_sb', 'korando_c300', 'gv70', 'venue', 'gv80', 'accent', 'accent_sedan', 'grandeur', 'grandeur_hg', 'grandeur_ig', 'sonata_lf', 'k7_yg', 'k7_premier', 'avante_cn7', 'avante_cn7fl', 'santafe_cm', 'santafe_tm', 'santafe_mx5', 'santafe_dm', 'palisade') else None
    glass = box(Polygon(zones['c']).bounds[0], -10, 480, belt) if belt and body in ('sedan', 'accent_sedan', 'grandeur', 'grandeur_hg', 'grandeur_ig', 'sonata_lf', 'k7_yg', 'k7_premier', 'k8', 'avante_cn7', 'avante_cn7fl', 'model3', 'sonata_dn8', 'g80_dh', 'k5_dl3', 'k5_jf', 'bmw5_g30', 'avante_md', 'sm6', 'g70') else None
    door_belt = round(Polygon(zones['a' if body == 'truck' else 'b']).bounds[3], 1)
    W = wheels_of(side)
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
                if W is not None:
                    g = g.difference(W)
                cut[s['part']] = d_of(g.difference(allp))
                continue
        if W is not None and g.intersection(W).area >= 0.5:
            g = g.difference(W)
            cut[s['part']] = d_of(g.difference(allp))
            continue
        if g.intersection(allp).area < 0.5:
            continue
        cut[s['part']] = d_of(g.difference(allp))
    final = [{**x, 'd': cut.get(x['part'], x['d']), 'box': boxes.get(x['part'], x['box'])} for x in side['shapes']]
    anchor = {'side': anchors_of(final + shapes, sil, W)}
    for v in ('front', 'top', 'rear'):
        if v in ART[body]:
            anchor[v] = anchors_of(ART[body][v]['shapes'], poly_of(ART[body][v]['sil']))
        else:
            anchor[v] = {}
    res[body] = {'shapes': shapes, 'cut': cut, 'box': boxes, 'anchor': anchor}

head = '''// 자동 생성 파일(scripts/car-art/pillars.py) — 직접 고치지 말 것. 경계는 scripts/car-art/pillar-zones.json.
// 옆모습 A·B·C·D 필러 구역(대표 2026-12-03). 세단·픽업·쿠페·3도어 해치백·엑센트 세단·그랜저·아반떼는 A·B·C, 해치백(왜건)·엑센트 해치백·SUV(싼타페·팰리세이드 포함)·지프·승합은 D까지, 1톤 화물은 A·B.
// cut: 필러·바퀴와 겹치는 부위의 새 모양(d). box: 칸 상자를 바꾼 부위(도어·뒤펜더는 벨트 라인부터, 대표 2026-12-04).
// anchor: 면별 부위별로 칸 가운데가 바퀴 위·부위 밖인 칸의 번호 자리(대표 2026-12-04).
import type { Shape } from "./body-map";

export type PillarArt = { shapes: Shape[]; cut: Record<string, string>; /** 칸 상자를 바꾼 부위(뒤펜더는 벨트 라인부터) */ box: Record<string, [number, number, number, number]>; /** 번호 자리를 옮긴 칸(면 → 부위 → 칸 번호 → [x,y]) */ anchor: Record<"side" | "front" | "top" | "rear", Record<string, Record<string, [number, number]>>> };

'''
open(TS, 'w', encoding='utf-8').write(head + 'export const PILLAR_ART: Record<"sedan" | "hatch" | "suv" | "van" | "truck" | "pickup" | "coupe" | "hatch3" | "jeep" | "minivan" | "ray" | "accent" | "accent_sedan" | "grandeur" | "grandeur_hg" | "grandeur_ig" | "sonata_lf" | "k7_yg" | "k7_premier" | "casper" | "tivoli" | "trax_crossover" | "trax" | "seltos" | "seltos_fl" | "sonata_dn8_early" | "k8" | "tucson_nx4" | "avante_cn7" | "avante_cn7fl" | "santafe_cm" | "santafe_tm" | "santafe_mx5" | "santafe_dm" | "palisade" | "sorento_mq4" | "model3" | "sportage_nq5" | "sonata_dn8" | "kona_sx2" | "kona_os" | "g80_dh" | "k5_dl3" | "k5_jf" | "ioniq5" | "ioniq5_fl" | "morning_ja" | "spark_m300" | "bmw5_g30" | "avante_md" | "sm6" | "g70" | "g70_sb" | "korando_c300" | "gv70" | "venue" | "gv80", PillarArt> = ' + json.dumps(res, ensure_ascii=False, indent=1) + ';\n')
print('ok', TS, {b: (len(v['shapes']), sorted(v['cut'])) for b, v in res.items()})
