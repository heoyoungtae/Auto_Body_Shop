"""엑센트 그림: 대표가 올린 현대 엑센트(HC) 도면 한 장(옆·앞·위·뒤) → 면별 선화 SVG + 실루엣 + 부위 구역 TS.
(대표 2026-12-24 "현대 엑센트 5도어 해치백" 차형, 이어서 4도어 세단 도면도 올림)

사용: python3 -I accent.py hb OUTDIR ../../src/modules/repair/car-art-accent.ts && cp OUTDIR/accent-*.svg ../../public/car/
     python3 -I accent.py sd OUTDIR ../../src/modules/repair/car-art-accent-sedan.ts && cp OUTDIR/accent-sedan-*.svg ../../public/car/
원본(이 폴더에 둔다, 저장소에는 넣지 않는다): 둘 다 왼쪽 위 옆모습·오른쪽 위 앞모습·왼쪽 아래 위 모습·오른쪽 아래 뒷모습.
  hyundai-accent-hb.png — 5도어 해치백(1610×1024, 흰 차·옅은 회색 선), 부위 경계 accent-zones.json
  hyundai-accent-sd.png — 4도어 세단(2015×1215, 빨간 차), 부위 경계 accent-sedan-zones.json
jeep.py 와 같은 방식. 옆모습은 앞이 왼쪽, 위 모습도 앞이 왼쪽·위쪽이 조수석이라 돌리지 않는다.
부위는 해치백(hatch)·세단(sedan)과 같다(예전 그림 기록 호환). 해치백의 맨 뒤 해치 = trunk.
색 그림(유리 회색·램프 빨강·타이어 회색)이라 밝기로 선만 뽑고, 넓게 칠한 곳은 테두리만 남긴다.
안테나·치수선·제목 글은 잘라 내거나 지우고, 제조사 엠블럼·차 이름 글자는 둘레 색으로 메운다.
해치백 도면은 선이 옅은 회색, 세단 도면은 빨간 바탕 위 선이라 둘레보다 어두운 가는 선(black-hat)을 진하게 만들고 가운데 줄만 남겨 뽑는다.
추가로 필요: pip install scikit-image(가운데 줄 뽑기).
"""
import sys, json, subprocess, re, os
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from skimage.morphology import skeletonize
import cv2
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import smooth_lines
import lines_art  # noqa: E402
from shapely.geometry import Polygon, box as rect, Point
from shapely.ops import unary_union

BP = os.path.dirname(os.path.abspath(__file__))
MODE, OUT, TS = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(OUT, exist_ok=True)

# 면: (자르기(원본 좌표), 지울 사각형(원본 좌표, 흰색 또는 ('fill' = 바로 왼쪽 띠의 색으로 메움)), 돌리기(PIL transpose 값 또는 None))
CFG = {
    # 해치백: 흰 바탕에 옅은 회색 선
    'hb': {'src': 'hyundai-accent-hb.png', 'name': 'accent', 'const': 'ACCENT_ART', 'title': '해치백(엑센트)', 'what': '현대 엑센트 5도어 해치백', 'note': '해치백(hatch)과 같은 부위 id(맨 뒤 해치 = trunk)',
           'spec': {
               'side': ((62, 14, 1030, 378), [(826, 0, 866, 41)], None),
               'top': ((64, 520, 1030, 988), [(812, 762, 856, 782)], None),
               'front': ((1088, 8, 1548, 378), [(1310, 0, 1332, 33), ((1296, 220, 1342, 244), 'fill')], None),
               'rear': ((1088, 538, 1548, 910), [(1310, 536, 1328, 581), (1298, 680, 1342, 712), (1386, 702, 1444, 722)], None)}},
    # 세단: 빨간색으로 칠한 차에 진한 선
    'sd': {'src': 'hyundai-accent-sd.png', 'name': 'accent-sedan', 'const': 'ACCENT_SEDAN_ART', 'title': '세단(엑센트)', 'what': '현대 엑센트 4도어 세단', 'note': '세단(sedan)과 같은 부위 id',
           'spec': {
               'side': ((62, 30, 1268, 442), [((904, 4, 964, 50), 'white')], None),
               'top': ((58, 635, 1270, 1190), [((878, 902, 932, 922), 'fill')], None),
               'front': ((1370, 34, 1898, 442), [((1633, 22, 1649, 42), 'white'), ((1622, 250, 1668, 280), 'fill')], None),
               'rear': ((1370, 690, 1925, 1110), [((1632, 676, 1652, 712), 'white'), ((1596, 800, 1670, 852), 'fill')], None)}},
}[MODE]
NAME = CFG['name']
SRC = CFG['src']
SPEC = CFG['spec']
THR = 200
# 원본대로 선화(그랜저와 같은 방법): 메우기 없음(아주 작은 거품 12px²만), 잡티만 버림, 24px·40도 안 끊긴 끝 잇기, 가우스 5px(끝 2σ 되돌림)
FAITHFUL = dict(hole=12, close=0, min_spur=3, min_len=12, gap=24, gap_angle=40, sigma=5, sigma_max=5, speck=18, ring=36, ease=True)
# 옆모습 바퀴(잘라 낸 옆모습 원본 픽셀: 중심·타이어 반지름·휠 테 반지름, 밝기 단면으로 잰 값)와 살 모양
WHEELS = {'hb': ([(189, 287, 73, 47), (793, 287, 73, 47)], 10, 9), 'sd': ([(218, 321, 86, 65), (934, 322, 86, 64)], 10, 0)}[MODE]
BH, BH_MIN = (9, 14) if MODE == 'hb' else (13, 10)
HOLLOW = {'side': 2, 'top': 2, 'front': 2, 'rear': 2}
K = 3


def gray(rgb):
    """색 그림 → (선을 진하게 한 밝기, 빨간 곳, 원래 밝기, 가는 선). 빨간 램프는 따로 띠를 주어 둘레가 선으로 남게 한다"""
    a = rgb.astype(np.int32)
    L = (a[..., 0] * 299 + a[..., 1] * 587 + a[..., 2] * 114) // 1000
    red = (a.max(-1) - a.min(-1)) > 60
    if MODE == 'hb':
        L = np.where(red, np.minimum(L, 150), L)
    # 해치백 도면은 선이 옅은 회색(밝기 200~230), 세단 도면은 빨간 바탕(밝기 110쯤) 위 진한 선이라 밝기만으로는 안 잡힌다:
    # 둘레보다 어두운 가는 선(black-hat)을 진하게
    bh = ndi.grey_closing(L, size=(BH, BH)) - L
    thin = bh > BH_MIN
    E = np.where(thin, np.minimum(L, 120), L)
    return E.clip(0, 255).astype(np.uint8), red, L.clip(0, 255).astype(np.uint8), thin


def load(view):
    box, erase, op = SPEC[view]
    full = Image.open(os.path.join(BP, SRC)).convert('RGB')
    d = ImageDraw.Draw(full)
    for e in erase:
        r, how = (e if isinstance(e[0], tuple) else (e, 'white'))
        if how == 'fill':
            # 둘레 색으로 메움(엠블럼·안테나): 사각형 바로 왼쪽 띠의 가운데 색
            px = np.array(full)[r[1]:r[3], max(0, r[0] - 6):r[0]].reshape(-1, 3)
            d.rectangle(r, fill=tuple(int(v) for v in np.median(px, 0)))
        else:
            d.rectangle(r, fill=(255, 255, 255))
    a, red, orig, thinsrc = gray(np.array(full))
    sl = (slice(box[1], box[3]), slice(box[0], box[2]))
    a, red, orig, thinsrc = a[sl].copy(), red[sl], orig[sl], thinsrc[sl]
    # 넓게 칠한 곳(타이어·범퍼 아래 띠·램프 안)은 테두리만 남긴다: 어두운 화면에서 큰 덩어리로 보이지 않게.
    # 5×5 가 들어가는 곳 = 칠한 면, 그 바깥 테두리 한 줄만 선으로 둔다
    dark = a < THR
    st = np.ones((2 * HOLLOW[view] + 1,) * 2, bool)
    # 원본은 흐리게 늘린 그림이라 3×3 평균으로 본다.
    # 칠한 면은 원래 밝기로 본다(진하게 만든 선이 칠한 면으로 잡혀 두 줄이 되지 않게)
    blur = ndi.uniform_filter(orig.astype(np.float32), 3)
    fill = ndi.binary_opening(blur < THR, structure=st)
    # 칠한 면의 둘레와, 칠한 면 안에서 진하기가 다른 곳(램프·타이어·범퍼 띠·유리)의 경계를 선으로
    mb = ndi.median_filter(blur, 5)
    if MODE == 'hb':
        band = np.where(red, 4, np.digitize(mb, [110, 160, THR]))
    else:
        # 빨간 차체(4)·진한 빨강 램프(5)·회색(타이어·필러)·밝은 유리
        redm = ndi.median_filter(red.astype(np.uint8), 5).astype(bool)
        band = np.where(redm, np.where(mb < 85, 5, 4), np.digitize(mb, [130, 180, THR]))

    def edges(band):
        band = np.where(fill, band, 9)
        edge = np.zeros_like(fill)
        for dy, dx in ((0, 1), (1, 0)):
            diff = band[dy:, dx:] != band[:band.shape[0] - dy, :band.shape[1] - dx]
            edge[dy:, dx:] |= diff
            edge[:band.shape[0] - dy, :band.shape[1] - dx] |= diff
        return edge & fill
    edge = edges(band)
    # 매끈한 선용 경계: 세단 휠 살(회색 무늬)은 크게 흐려 테·타이어 경계만(벌집 모양 선 막음)
    edge2 = edge if MODE == 'hb' else edges(np.where(redm, np.where(mb < 85, 5, 4), np.digitize(ndi.median_filter(blur, 11), [130, THR])))
    # 흐린 선은 굵다: 가운데 줄(뼈대)만 남기고 고르게 3px 로
    if MODE == 'hb':
        thin = ndi.binary_dilation(skeletonize(ndi.binary_closing(dark & ~fill, iterations=1)), structure=np.ones((3, 3)))
        line = (thin & ~fill) | edge
        allow = ~fill
    else:
        # 가는 선은 빨간 차체 위에서만 본다(타이어·휠의 회색 무늬는 띠 경계만)
        near_red = ndi.binary_dilation(redm, iterations=4)
        thin = ndi.binary_dilation(skeletonize(ndi.binary_closing(thinsrc & fill & near_red, iterations=1)), structure=np.ones((3, 3)))
        line = thin | edge
        allow = fill & near_red
    lab, n = ndi.label(line, structure=np.ones((3, 3)))
    if n:
        sizes = ndi.sum(line, lab, range(1, n + 1))
        line = np.isin(lab, [i + 1 for i, sz in enumerate(sizes) if sz >= 12])
    a = np.where(line, np.minimum(a, 90), 255).astype(np.uint8)
    im = Image.fromarray(a)
    assert op is None  # 매끈한 선은 뒤집지 않은 그림 기준
    if op is not None:
        im = im.transpose(op)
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
    # 매끈한 선(smooth_lines.py): 능선 필터로 찾은 가는 선 + 칠한 면 경계 → 줄로 바꿔 다듬어 다시 그림.
    # 구역·실루엣은 위의 예전 그림(같은 테두리 bb)으로 만들어 부위 경계 값이 바뀌지 않게 한다
    up = lambda m: cv2.resize(m.astype(np.uint8), (m.shape[1] * K, m.shape[0] * K), interpolation=cv2.INTER_NEAREST).astype(bool)
    near = up(ndi.binary_dilation(keep_full(keep, bb, a.shape), iterations=2))
    # 원본에 그어진 가는 선(능선 가운데 줄) + 칠한 면 경계(살짝 메움)
    if MODE == 'hb':
        rid = smooth_lines.ridge_nms(orig, K, clip=200, lo=1.0, hi=4.0)
    else:
        # 빨간 차체 위 선은 대비가 작아 능선 필터가 잔무늬까지 잡음 → 그랜저 HG 처럼 black-hat 두 문턱
        rid = smooth_lines.blackhat_lines(orig, K, allow=allow, lo=3, hi=7)
    if MODE == 'hb':
        # 흰 차: 그랜저 GN7 과 같은 넓은 면만(진한 회색 필러·타이어·그릴, 그릴 그물 같은 무늬 회색, 빨간 램프)의 테두리.
        # 옅은 유리 테두리는 원본에 그어진 선(능선)으로 이미 잡힘(겹치면 사다리)
        from skimage.morphology import remove_small_objects
        Lm = ndi.median_filter(orig, 7)
        cls = np.zeros(orig.shape, np.uint8)
        cls[remove_small_objects(ndi.binary_opening(ndi.median_filter(orig, 15) < 190, iterations=3), max_size=2500)] = 1
        cls[remove_small_objects(ndi.binary_opening(Lm < 160, iterations=2), max_size=150)] = 2
        cls[remove_small_objects(ndi.median_filter(red.astype(np.uint8), 5).astype(bool), max_size=40)] = 3
        edge2 = np.zeros(cls.shape, bool)
        for dy, dx in ((0, 1), (1, 0)):
            d_ = cls[dy:, dx:] != cls[:cls.shape[0] - dy, :cls.shape[1] - dx]
            edge2[dy:, dx:] |= d_
    ed = cv2.morphologyEx(smooth_lines.ridge_edges(edge2, K).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8)).astype(bool)
    mask = (ndi.binary_dilation(rid) | ed) & near
    sl2 = (slice(bb[1] * K, bb[3] * K), slice(bb[0] * K, bb[2] * K))
    wl = [(cx - bb[0], cy - bb[1], R, r) for cx, cy, R, r in WHEELS[0]] if view == 'side' else []
    BB[view] = tuple(int(z) for z in bb)
    return Image.fromarray(g).crop(bb), (mask[sl2], wl)


def keep_full(keep, bb, shape):
    m = np.zeros(shape, bool)
    m[bb[1]:bb[3], bb[0]:bb[2]] = keep[bb[1]:bb[3], bb[0]:bb[2]]
    return m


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


def trace_svg(hi, out, thr, k):
    big = Image.fromarray(hi)
    bw = big.point(lambda v: 0 if v < thr else 255).convert('1')
    pbm = out + '.pbm'
    bw.save(pbm)
    subprocess.run(['potrace', '-s', '-o', out + '.svg', '--turdsize', str(2 * k), '--alphamax', '1.2', '--opttolerance', '1.0', '-u', '1', pbm], check=True)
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
HI = {}
ims = {}
BB = {}
_LP = os.path.join(BP, f'{NAME}-lines.txt')
LINES = lines_art.parse(_LP) if os.path.exists(_LP) else {}
for v in SPEC:
    ims[v], HI[v] = load(v)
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
    mk, wl = HI[v]
    # 원본대로(그랜저와 같은 값): 메우기 없음, 잡티만 버림(외톨이 12·잔가지 3·작은 고리 36·덩어리 18 원본 px), 12px·35도 안 끝 잇기, 가우스 5px
    hi = smooth_lines.draw_wheels(smooth_lines.clean(mk, K, width=1.1 * s / sc, **FAITHFUL), wl, K, width=1.1 * s / sc, spokes=WHEELS[1], twin=WHEELS[2])
    if wl:
        print('wheels(glass-lamp.json)', [[round(cx * K), round(cy * K), round(R * K), round(r * K)] for cx, cy, R, r in wl])
    if os.environ.get('DRAFT'):
        # 손으로 짚을 선 자료의 밑그림용: 자동으로 뽑은 선 그림과 자른 네모
        Image.fromarray(hi).save(f"{os.environ['DRAFT']}/{NAME}-{v}.png")
        json.dump(BB[v], open(f"{os.environ['DRAFT']}/{NAME}-{v}.json", 'w'))
    if v in LINES:
        # 손으로 짚은 선 자료(카니발과 같은 방법): 매끈한 곡선 SVG, 실루엣도 이 선으로
        # 자른 네모 밖으로 몇 픽셀 나간 선(지붕·미러)이 있으면 그 쪽 네모만 넓힌다: 선이 잘리면 차 색이 그 칸에 안 찬다. 배율·자리는 그대로라 부위 구역이 안 움직인다
        z = np.array([q for path in LINES[v] for seg in path for q in seg])
        b0 = BB[v]
        lo, hi_ = np.floor(z.min(0) - 1).astype(int), np.ceil(z.max(0) + 2).astype(int)
        bb = (min(b0[0], int(lo[0])), min(b0[1], int(lo[1])), max(b0[2], int(hi_[0])), max(b0[3], int(hi_[1])))
        x, y = x - (b0[0] - bb[0]) * sc, y - (b0[1] - bb[1]) * sc
        wl = [(cx + b0[0] - bb[0], cy + b0[1] - bb[1], R, r) for cx, cy, R, r in wl]
        w, h = bb[2] - bb[0], bb[3] - bb[1]
        W, Hh = w * sc, h * sc
        lines_art.svg(LINES[v], bb, K, 1.0 * s / sc, f'{OUT}/{NAME}-{v}.svg')
        full_ = lines_art.raster(LINES[v], (bb[2] + 4, bb[3] + 4), 1, 1.0)
        sil_full = silhouette(Image.fromarray(full_), 235)[bb[1]:bb[3], bb[0]:bb[2]]
    else:
        trace_svg(hi, f'{OUT}/{NAME}-{v}', 128, K)
        # 실루엣(부위를 자르는 차 테두리)은 새 선 그림으로: 예전 흐린 그림의 타이어는 크고 어긋나 차 색이 타이어 밖으로 삐져나왔다
        small = Image.fromarray(hi).resize(im.size, Image.BOX)
    sil = sil_full if v in LINES else silhouette(small, 235)
    yy, xx = np.mgrid[:h, :w]
    for cx, cy, R, r in wl:
        sil |= (xx - cx) ** 2 + (yy - cy) ** 2 <= (R + 0.5) ** 2
    im.save(f'{OUT}/{NAME}-{v}.png')
    L[v] = {'x': round(x, 1), 'y': round(y, 1), 'w': round(W, 1), 'h': round(Hh, 1), 'sil': mask_path(sil, sc, x, y), 'px': [w, h]}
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

head = f'''// 자동 생성 파일(scripts/car-art/accent.py {MODE}) — 직접 고치지 말 것.
// {CFG['title']} 그림: 대표가 올린 {CFG['what']} 도면(2026-12-24)을 선화로 바꾼 것.
// 면 좌표와 "s_" 규칙은 car-art-data.ts 와 같다. {CFG['note']}.
import type {{ ArtBody }} from "./car-art-data";

'''
open(TS, 'w').write(head + f"export const {CFG['const']}: ArtBody = " + json.dumps(V, ensure_ascii=False, indent=1) + ';\n')
print('ok', TS)
