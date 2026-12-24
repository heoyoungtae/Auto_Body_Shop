"""싼타페 세대별 그림: 대표가 올린 현대 싼타페 도면(옆·앞·위·뒤 한 장씩) → 면별 선화 SVG + 실루엣 + 부위 구역 TS.
(대표 2026-12-25 "싼타페" — 2006·2018·2021·2023 도면 네 장)

사용: python3 -I santafe.py cm OUTDIR ../../src/modules/repair/car-art-santafe-cm.ts && cp OUTDIR/santafe-cm-*.svg ../../public/car/
     python3 -I santafe.py tm OUTDIR ../../src/modules/repair/car-art-santafe-tm.ts && cp OUTDIR/santafe-tm-*.svg ../../public/car/
     python3 -I santafe.py mx5 OUTDIR ../../src/modules/repair/car-art-santafe-mx5.ts && cp OUTDIR/santafe-mx5-*.svg ../../public/car/
원본(이 폴더에 둔다, 저장소에는 넣지 않는다): 넷 다 왼쪽 위 옆모습·오른쪽 위 앞모습·왼쪽 아래 위 모습·오른쪽 아래 뒷모습.
  hyundai-santafe-2006.png — 2세대 CM(옅은 회색 차), 부위 경계 santafe-cm-zones.json
  hyundai-santafe-2021.png — 4세대 TM 부분변경 '더 뉴 싼타페'(푸른 회색 차), 부위 경계 santafe-tm-zones.json
  hyundai-santafe-2023.png — 5세대 MX5 '디 올 뉴 싼타페'(회색 차), 부위 경계 santafe-mx5-zones.json
  hyundai-palisade-2019.png — 팰리세이드 1세대 LX2(푸른 회색 차), 부위 경계 palisade-zones.json(모드 pal)
  hyundai-santafe-2018.png(TM 처음 모양)은 SUV 기본 그림과 같은 도면이라 따로 만들지 않는다. DM(3세대)은 도면이 없어 SUV 기본 그림.
accent.py 와 같은 방식. 옆모습은 앞이 왼쪽, 위 모습도 앞이 왼쪽·위쪽이 조수석이라 돌리지 않는다.
부위는 SUV(suv)와 같다(예전 SUV 그림 기록 호환). 맨 뒤 세로 뒷문 = trunk.
색 그림(차체 회색·유리 밝은 회색·램프 빨강·타이어 진한 회색)이라 밝기 띠 경계와, 둘레보다 어두운 가는 선(black-hat, 이음선)을 뽑는다.
제목 글·치수선은 잘라 내거나 지우고, 제조사 엠블럼·차 이름 글자는 둘레 색으로 메운다.
추가로 필요: pip install scikit-image(가운데 줄 뽑기).
"""
import sys, json, subprocess, re, os
import numpy as np
import cv2
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from skimage.morphology import skeletonize
from shapely.geometry import Polygon, box as rect, Point
from shapely.ops import unary_union
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import smooth_lines  # noqa: E402

BP = os.path.dirname(os.path.abspath(__file__))
MODE, OUT, TS = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(OUT, exist_ok=True)

# 면: (자르기(원본 좌표), 지울 사각형(원본 좌표, ('white' = 흰색, 'fill' = 바로 왼쪽 띠의 색으로 메움)), 돌리기)
# bands: 칠한 면 안 밝기 띠 경계(타이어·검은 몰딩 | 차체 | 유리), bh: black-hat 크기·문턱
CFG = {
    'cm': {'src': 'hyundai-santafe-2006.png', 'name': 'santafe-cm', 'const': 'SANTAFE_CM_ART', 'title': 'SUV(싼타페 CM)', 'what': '현대 싼타페 2세대(CM, 2006)',
           'bands': [140, 178, 222], 'bh': (9, 12),
           'spec': {
               'side': ((18, 30, 1318, 541), [((18, 30, 540, 92), 'white')], None),
               'top': ((19, 745, 1318, 1286), [], None),
               'front': ((1385, 30, 1988, 540), [], None),
               'rear': ((1385, 700, 1990, 1205), [], None)}},
    'tm': {'src': 'hyundai-santafe-2021.png', 'name': 'santafe-tm', 'const': 'SANTAFE_TM_ART', 'title': 'SUV(싼타페 TM)', 'what': '현대 싼타페 4세대(TM, 2021 더 뉴 싼타페)',
           'bands': [105, 195, 222], 'bh': (9, 10),
           'spec': {
               'side': ((14, 60, 1328, 535), [((14, 40, 520, 88), 'white')], None),
               'top': ((14, 688, 1326, 1302), [], None),
               'front': ((1359, 60, 1963, 535), [], None),
               'rear': ((1371, 705, 1992, 1190), [], None)}},
    'mx5': {'src': 'hyundai-santafe-2023.png', 'name': 'santafe-mx5', 'const': 'SANTAFE_MX5_ART', 'title': 'SUV(싼타페 MX5)', 'what': '현대 싼타페 5세대(MX5, 2023 디 올 뉴 싼타페)',
            'bands': [100, 185, 222], 'bh': (9, 10),
            'spec': {
                'side': ((17, 34, 1353, 535), [((17, 30, 520, 80), 'white')], None),
                'top': ((17, 687, 1353, 1302), [], None),
                'front': ((1369, 33, 1978, 530), [], None),
                'rear': ((1369, 690, 1986, 1194), [((1650, 856, 1702, 887), 'fill'), ((1545, 908, 1812, 932), 'fill')], None)}},
    # 팰리세이드 1세대(LX2): 2019 처음 모양 도면(2022 부분변경 도면도 받았으나 차체 판 모양이 같아 하나만 쓴다)
    'pal': {'src': 'hyundai-palisade-2019.png', 'name': 'palisade', 'const': 'PALISADE_ART', 'title': 'SUV(팰리세이드)', 'what': '현대 팰리세이드 1세대(LX2, 2019)',
            'bands': [105, 190, 222], 'bh': (9, 10),
            'spec': {
                'side': ((22, 40, 1306, 505), [((22, 30, 540, 92), 'white')], None),
                'top': ((22, 652, 1306, 1240), [], None),
                'front': ((1340, 46, 1930, 505), [((1600, 250, 1662, 284), 'fill')], None),
                'rear': ((1340, 668, 1930, 1128), [((1604, 796, 1656, 822), 'fill'), ((1515, 826, 1755, 846), 'fill')], None)}},
}[MODE]
NAME = CFG['name']
SRC = CFG['src']
SPEC = CFG['spec']
THR = 200
FILL = 238
BH, BH_MIN = CFG['bh']
HOLLOW = 2
K = 3


def gray(rgb):
    """색 그림 → (밝기, 빨간 곳, 가는 선)"""
    a = rgb.astype(np.int32)
    L = (a[..., 0] * 299 + a[..., 1] * 587 + a[..., 2] * 114) // 1000
    red = (a.max(-1) - a.min(-1)) > 60
    return L.clip(0, 255).astype(np.uint8), red


def load(view):
    box, erase, op = SPEC[view]
    full = Image.open(os.path.join(BP, SRC)).convert('RGB')
    d = ImageDraw.Draw(full)
    for r, how in erase:
        if how == 'fill':
            px = np.array(full)[r[1]:r[3], max(0, r[0] - 6):r[0]].reshape(-1, 3)
            d.rectangle(r, fill=tuple(int(v) for v in np.median(px, 0)))
        else:
            d.rectangle(r, fill=(255, 255, 255))
    orig, red = gray(np.array(full))
    sl = (slice(box[1], box[3]), slice(box[0], box[2]))
    orig, red = orig[sl], red[sl]
    st = np.ones((2 * HOLLOW + 1,) * 2, bool)
    blur = ndi.uniform_filter(orig.astype(np.float32), 3)
    # 칠한 면 = 바탕(흰색)이 아닌 곳
    fill = ndi.binary_opening(blur < FILL, structure=st)
    fill = ndi.binary_fill_holes(ndi.binary_closing(fill, iterations=2)) & (blur < 252)
    # 띠는 넓게 거른 밝기로 본다(가는 테두리 선이 띠가 되어 선이 두 줄로 잡히지 않게)
    # 둘레보다 어두운 가는 선(black-hat). 바탕(흰색)을 차체 색으로 메운 뒤 보아 차 둘레가 굵은 띠로 잡히지 않게 한다
    bg = ~ndi.binary_dilation(fill, iterations=1)
    Lb = ndi.gaussian_filter(np.where(bg, np.median(orig[fill]), orig).astype(np.float32), 0.8)
    thinsrc = (ndi.grey_closing(Lb, size=(BH, BH)) - Lb) > BH_MIN
    mb = ndi.median_filter(ndi.grey_closing(blur, size=(7, 7)), 5)
    redm = ndi.median_filter(red.astype(np.uint8), 5).astype(bool)
    band = np.where(redm, 5, np.digitize(mb, CFG['bands']))
    band = np.where(fill, band, 9)
    edge = np.zeros_like(fill)
    for dy, dx in ((0, 1), (1, 0)):
        diff = band[dy:, dx:] != band[:band.shape[0] - dy, :band.shape[1] - dx]
        edge[dy:, dx:] |= diff
        edge[:band.shape[0] - dy, :band.shape[1] - dx] |= diff
    # 가는 선(이음선·문 손잡이·몰딩)과 띠 경계를 합쳐 가운데 줄만 남긴다(한 줄, 고르게 3px)
    # 원본은 모든 경계에 진한 테두리 선이 있다: 그 선(black-hat)을 쓰고, 선이 없는 띠 경계만 더한다(두 줄 고리가 생기지 않게)
    # 휠·타이어(진한 띠 0·밝은 휠 3) 안 무늬는 띠 경계만 쓴다(가는 선을 다 그리면 어지럽다)
    body = ndi.binary_dilation(np.isin(band, (1, 2, 5)), iterations=3)
    tl = ndi.binary_closing(thinsrc & body, iterations=1)
    raw = tl | (edge & ~ndi.binary_dilation(tl, iterations=4))
    line = ndi.binary_dilation(skeletonize(raw), structure=np.ones((3, 3)))
    lab, n = ndi.label(line, structure=np.ones((3, 3)))
    if n:
        sizes = ndi.sum(line, lab, range(1, n + 1))
        line = np.isin(lab, [i + 1 for i, sz in enumerate(sizes) if sz >= 24])
    # 차 둘레는 원본의 칠한 면(바탕 아닌 곳)으로 닫는다: 선이 끊겨도 차 색 칠하기(유리·바퀴 자리 찾기)가 바깥으로 새지 않게
    car = ndi.binary_opening(fill, iterations=2)
    lab, n = ndi.label(car)
    if n > 1:
        sz = ndi.sum(car, lab, range(1, n + 1))
        car = np.isin(lab, [i + 1 for i, v in enumerate(sz) if v > sz.max() * 0.01])
    line |= car & ~ndi.binary_erosion(car, iterations=3)
    a = np.where(line, 90, 255).astype(np.uint8)
    ys, xs = np.where(line | car)
    bb = (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)
    sl2 = (slice(bb[1], bb[3]), slice(bb[0], bb[2]))
    # 유리(밝은 띠)·후미등(빨강) 자리: 차 색 칠하기에서 빼는 곳(glass-lamp.json 에 넣는다)
    glass = ndi.binary_opening((band == 3) & car, iterations=2)[sl2]
    tail = ndi.binary_opening(redm & car, iterations=1)[sl2]
    # 매끈한 선(smooth_lines.py, 엑센트와 같은 방법): 능선 필터로 찾은 가는 선 + 칠한 면 경계 + 차 둘레 → 줄로 바꿔 다듬어 다시 그림.
    # 구역·실루엣·유리 자리는 위 그림(같은 테두리 bb)으로 만들어 부위 경계 값이 바뀌지 않는다
    # 휠 살(회색 무늬)은 크게 흐린 밝기로 띠 두 단계만 봐 벌집 모양 선이 생기지 않게
    band2 = np.where(redm, 5, np.digitize(ndi.median_filter(blur, 11), CFG['bands'][::2]))
    band2 = np.where(fill, band2, 9)
    edge2 = np.zeros_like(fill)
    for dy, dx in ((0, 1), (1, 0)):
        diff = band2[dy:, dx:] != band2[:band2.shape[0] - dy, :band2.shape[1] - dx]
        edge2[dy:, dx:] |= diff
        edge2[:band2.shape[0] - dy, :band2.shape[1] - dx] |= diff
    edge2 &= fill
    # 차 둘레는 혹 없이(원본 3px 가우스로 모양을 고른 뒤 테두리)
    carS = ndi.gaussian_filter(car.astype(np.float32), 3) > 0.5
    rim = carS & ~ndi.binary_erosion(carS, iterations=1)
    up = lambda m: cv2.resize(m.astype(np.uint8), (m.shape[1] * K, m.shape[0] * K), interpolation=cv2.INTER_NEAREST).astype(bool)
    near = up(ndi.binary_dilation(line | car, iterations=2) & ndi.binary_dilation(car, iterations=3))
    # 원본은 작은 그림을 늘린 JPEG 라 네모 무늬가 능선으로 잡힌다: 먼저 흐리고, 문턱을 높이고, 짧은 조각은 버린다
    rid = smooth_lines.ridge(ndi.gaussian_filter(orig.astype(np.float32), 1.2), K, body & car, lo=0.15, hi=0.35)
    lab, n = ndi.label(rid, structure=np.ones((3, 3)))
    if n:
        ext = ndi.find_objects(lab)
        rid = np.isin(lab, [i + 1 for i, e in enumerate(ext) if max(e[0].stop - e[0].start, e[1].stop - e[1].start) >= 15 * K])
    # 넓게 잡힌 덩어리(어두운 면·휠 무늬가 능선으로 잡힌 곳)는 빼고 가는 선만: 뼈대가 벌집 모양이 되지 않게
    thick = cv2.morphologyEx(rid.astype(np.uint8), cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7 * K + 1, 7 * K + 1))).astype(bool)
    rid &= ~cv2.dilate(thick.astype(np.uint8), np.ones((3, 3), np.uint8), iterations=K).astype(bool)
    # 휠·타이어 안(진한 띠 0)은 능선을 쓰지 않는다
    dark = ndi.binary_opening(band == 0, iterations=3)
    rid &= ~up(ndi.binary_dilation(dark, iterations=2))
    # 차 둘레는 칠한 면 경계(rim) 한 줄로만: 둘레 가까이 잡힌 능선은 빼 두 줄이 되지 않게
    nearrim = ndi.binary_dilation(rim, iterations=6)
    rid &= ~up(nearrim)
    edge2 &= ~nearrim
    hi = (rid | smooth_lines.ridge_edges(edge2 | rim, K)) & near
    if os.environ.get('DBG'):
        dbg = np.full(hi.shape + (3,), 255, np.uint8); dbg[rid] = (255, 0, 0); dbg[smooth_lines.ridge_edges(edge2, K)] = (0, 160, 0); dbg[smooth_lines.ridge_edges(rim, K)] = (0, 0, 255)
        Image.fromarray(dbg).save(f'/tmp/sf/dbg-{view}.png')
    hsl = (slice(bb[1] * K, bb[3] * K), slice(bb[0] * K, bb[2] * K))
    return Image.fromarray(a).crop(bb), car[sl2], glass, tail, hi[hsl]


def silhouette(im, thr):
    m = np.array(im) < thr
    c = ndi.binary_closing(np.pad(m, 4), structure=np.ones((3, 3)), iterations=2)
    filled = ndi.binary_fill_holes(c)
    filled = ndi.binary_opening(filled, iterations=1)
    lab, n = ndi.label(filled)
    if n > 1:
        sizes = ndi.sum(filled, lab, range(1, n + 1))
        filled = np.isin(lab, [i + 1 for i, s in enumerate(sizes) if s > sizes.max() * 0.01])
    return filled[4:-4, 4:-4]


ALPHA, OPTT = 1.0, 0.6


def trace_hi(hi, out, k):
    """smooth_lines.clean 이 K배로 다시 그린 선(uint8) → potrace"""
    w, h = hi.shape[1] // k, hi.shape[0] // k
    global ALPHA, OPTT
    ALPHA, OPTT = 1.2, 1.0  # 매끈한 선은 potrace 도 곡선을 더 넓게(그랜저와 같은 값)
    trace_svg(Image.fromarray(hi), out, 128, 1)


def trace_svg(im, out, thr, k):
    w, h = im.size
    big = im.resize((w * k, h * k), Image.LANCZOS)
    bw = big.point(lambda v: 0 if v < thr else 255).convert('1')
    pbm = out + '.pbm'
    bw.save(pbm)
    subprocess.run(['potrace', '-s', '-o', out + '.svg', '--turdsize', str(2 * k), '--alphamax', str(ALPHA), '--opttolerance', str(OPTT), '-u', '1', pbm], check=True)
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
LOADED = {v: load(v) for v in SPEC}
ims = {v: t[0] for v, t in LOADED.items()}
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
    # 선 굵기는 화면에서 옆모습과 같게(원본 배율이 면마다 달라서)
    hi = smooth_lines.clean(LOADED[v][4], K, close=2.0, hole=80, width=1.1 * s / sc)
    if v == 'side':
        # 휠 살 무늬는 흐린 원본에서 벌집처럼 잡힌다: 바퀴 안은 지우고 휠 테(0.66R)·가운데(0.12R)를 원으로 그린다
        lw = max(1, int(round(1.1 * K)))
        for cx, cy, r in json.load(open(os.path.join(BP, f'{NAME}-zones.json')))['side']['wheels']:
            c = (int(round((cx - x) / sc * K * 16)), int(round((cy - y) / sc * K * 16)))
            R = r / sc * K
            cv2.circle(hi, c, int(R * 1.08 * 16), 255, -1, cv2.LINE_AA, shift=4)
            # 바퀴 아래쪽은 차 둘레 선이 타이어와 겹쳐 두 줄이 된다: 가운데 아래 반원(1.2R)을 지우고 타이어 원만
            cv2.ellipse(hi, c, (int(R * 1.2 * 16), int(R * 1.2 * 16)), 0, 0, 180, 255, -1, cv2.LINE_AA, shift=4)
            for f in (1.0, 0.66, 0.12):
                cv2.circle(hi, c, int(R * f * 16), 0, lw, cv2.LINE_AA, shift=4)
    trace_hi(hi, f'{OUT}/{NAME}-{v}', K)
    im.save(f'{OUT}/{NAME}-{v}.png')
    L[v] = {'x': round(x, 1), 'y': round(y, 1), 'w': round(W, 1), 'h': round(Hh, 1), 'sil': mask_path(LOADED[v][1], sc, x, y), 'px': [w, h], 'sc': sc}
print('scale', round(s, 3), round(se, 3), {v: (L[v]['x'], L[v]['y'], L[v]['w'], L[v]['h']) for v in L})
json.dump(L, open(f'{OUT}/{NAME}-layout.json', 'w'))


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


ZP = os.path.join(BP, f'{NAME}-zones.json')
if not os.path.exists(ZP):
    sys.exit(f'{NAME}-zones.json 없음: 그림만 만들었습니다')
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
    V[v] = {'img': f'/car/{NAME}-{v}.svg', 'x': g['x'], 'y': g['y'], 'w': g['w'], 'h': g['h'], 'sil': g['sil'], 'shapes': fn(P[v], sil_poly(g['sil']))}

head = f'''// 자동 생성 파일(scripts/car-art/santafe.py {MODE}) — 직접 고치지 말 것.
// {CFG['title']} 그림: 대표가 올린 {CFG['what']} 도면(2026-12-25)을 선화로 바꾼 것.
// 면 좌표와 "s_" 규칙은 car-art-data.ts 와 같다. SUV(suv)와 같은 부위 id(맨 뒤 세로 뒷문 = trunk).
import type {{ ArtBody }} from "./car-art-data";

'''
open(TS, 'w').write(head + f"export const {CFG['const']}: ArtBody = " + json.dumps(V, ensure_ascii=False, indent=1) + ';\n')
print('ok', TS)


# ── 유리·등·바퀴 자리(glass-lamp.json 항목, 좌표는 선화 SVG viewBox = PNG×K) ──
def polys(mask, min_frac, keep=None):
    lab, n = ndi.label(mask)
    out = []
    tot = mask.shape[0] * mask.shape[1]
    for i in range(1, n + 1):
        m = lab == i
        if m.sum() < tot * min_frac:
            continue
        ys, xs = np.nonzero(m)
        if keep and not keep(xs.mean() / mask.shape[1], ys.mean() / mask.shape[0]):
            continue
        r = subprocess.run(['potrace', '-b', 'geojson', '-o', '-', '--turdsize', '10', '--opttolerance', '1'], input=_pbm(m), capture_output=True, check=True)
        for f in json.loads(r.stdout)['features']:
            ring = f['geometry']['coordinates'][0]
            pts = simplify([(x * K, (m.shape[0] - y) * K) for x, y in ring], 2.0)
            out.append({'raw': [[int(round(x)), int(round(y))] for x, y in pts]})
    return out


def _pbm(m):
    pb = OUT + '/_g.pbm'
    Image.fromarray(np.where(m, 0, 255).astype(np.uint8)).convert('1').save(pb)
    d = open(pb, 'rb').read()
    os.remove(pb)
    return d


GL = {}
for v in ('side', 'front', 'rear'):
    _, car, glass, tail, _hi = LOADED[v]
    g = L[v]
    e = {}
    if v == 'side':
        # 옆모습 유리: 차 위쪽 절반의 밝은 면(아래쪽 밝은 곳은 휠)
        e['wheels'] = [[int(round((cx - g['x']) / g['sc'] * K)), int(round((cy - g['y']) / g['sc'] * K)), int(round(r / g['sc'] * K)), int(round(r * 0.66 / g['sc'] * K))] for cx, cy, r in P['side']['wheels']]
        e['glass'] = polys(glass, 0.002, lambda fx, fy: fy < 0.45)
    else:
        e['mirror'] = False
        # 앞·뒷모습 유리: 가장 큰 밝은 면 하나(앞유리·뒷유리)
        gl = polys(glass, 0.01, lambda fx, fy: fy < 0.45 and 0.25 < fx < 0.75)
        e['glass'] = gl[:1]
    if v == 'front':
        lx1, lx2, ly1, ly2 = P['front']['lamp']
        def px(xx, yy):
            return [int(round((xx - g['x']) / g['sc'] * K)), int(round((yy - g['y']) / g['sc'] * K))]
        e['lamp'] = [{'raw': [px(a, b) for a, b in ((x1, ly1), (x2, ly1), (x2, ly2), (x1, ly2))]} for x1, x2 in ((lx1, lx2), (200 - lx2, 200 - lx1))]
    else:
        e['tail'] = polys(tail, 0.0006)
    GL[f'{NAME}-{v}'] = e
json.dump(GL, open(f'{OUT}/{NAME}-glass-lamp.json', 'w'))
print('glass-lamp', {k: {kk: len(vv) if isinstance(vv, list) else vv for kk, vv in e.items()} for k, e in GL.items()})
