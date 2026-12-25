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
선화는 그랜저(grandeur.py)와 같은 '원본대로' 방법(능선 필터·비최대 억제·두 문턱 + 칠한 면 테두리, 잡티만 버림, 줄마다 고르게 펴서 다시 그림). 바퀴는 원본 휠 살 수대로 새로 그림.
부위 구역은 accent.py 와 같은 방식. 옆모습은 앞이 왼쪽, 위 모습도 앞이 왼쪽·위쪽이 조수석이라 돌리지 않는다.
부위는 SUV(suv)와 같다(예전 SUV 그림 기록 호환). 맨 뒤 세로 뒷문 = trunk.
색 그림(차체 회색·유리 밝은 회색·램프 빨강·타이어 진한 회색)이라 밝기 띠 경계와, 둘레보다 어두운 가는 선(black-hat, 이음선)을 뽑는다.
제목 글·치수선은 잘라 내거나 지우고, 제조사 엠블럼·차 이름 글자는 둘레 색으로 메운다.
추가로 필요: pip install scikit-image skan opencv-python-headless.
"""
import sys, json, subprocess, re, os
import numpy as np
import cv2
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from skimage.morphology import skeletonize, remove_small_objects, closing, disk
from skimage.filters import sato, apply_hysteresis_threshold
from skimage.draw import line as draw_line, circle_perimeter
from scipy.spatial import cKDTree
from scipy.interpolate import Akima1DInterpolator, splprep, splev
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
               'front': ((1359, 60, 1978, 535), [], None),
               'rear': ((1371, 705, 1992, 1190), [], None)}},
    'mx5': {'src': 'hyundai-santafe-2023.png', 'name': 'santafe-mx5', 'const': 'SANTAFE_MX5_ART', 'title': 'SUV(싼타페 MX5)', 'what': '현대 싼타페 5세대(MX5, 2023 디 올 뉴 싼타페)',
            'bands': [100, 185, 222], 'bh': (9, 10),
            'spec': {
                'side': ((17, 34, 1353, 535), [((17, 30, 520, 80), 'white')], None),
                'top': ((17, 687, 1353, 1302), [], None),
                'front': ((1369, 33, 1978, 530), [], None),
                'rear': ((1369, 690, 1986, 1194), [((1650, 856, 1702, 887), 'fill'), ((1545, 908, 1812, 932), 'fill')], None)}},
    # 싼타페 3세대(DM): 대표가 올린 도면(적힌 치수는 긴 차 것이라 안 씀, 모양만)
    'dm': {'src': 'hyundai-santafe-dm.png', 'name': 'santafe-dm', 'const': 'SANTAFE_DM_ART', 'title': 'SUV(싼타페 DM)', 'what': '현대 싼타페 3세대(DM, 2012)',
           'bands': [105, 190, 222], 'bh': (9, 10),
           'spec': {
               'side': ((12, 30, 1308, 516), [], None),
               'top': ((12, 652, 1308, 1266), [], None),
               'front': ((1344, 32, 1956, 516), [], None),
               'rear': ((1344, 660, 1956, 1146), [], None)}},
    # 팰리세이드 1세대(LX2): 2019 처음 모양 도면(2022 부분변경 도면도 받았으나 차체 판 모양이 같아 하나만 쓴다)
    'pal': {'src': 'hyundai-palisade-2019.png', 'name': 'palisade', 'const': 'PALISADE_ART', 'title': 'SUV(팰리세이드)', 'what': '현대 팰리세이드 1세대(LX2, 2019)',
            'bands': [105, 190, 222], 'bh': (9, 10),
            'spec': {
                'side': ((22, 40, 1306, 511), [((22, 30, 540, 92), 'white')], None),
                'top': ((22, 652, 1306, 1240), [], None),
                'front': ((1340, 46, 1930, 505), [((1600, 250, 1662, 284), 'fill')], None),
                'rear': ((1340, 668, 1930, 1128), [((1604, 796, 1656, 822), 'fill'), ((1515, 826, 1755, 846), 'fill')], None)}},
}[MODE]
NAME = CFG['name']
SRC = CFG['src']
SPEC = CFG['spec']
THR = 200
LINES_TXT = os.path.join(BP, f'{NAME}-lines.txt')  # 선화 자료(원본과 견주어 손으로 고침). 없으면 원본에서 뽑아 처음 자료를 만든다
FILL = 238
BH, BH_MIN = CFG['bh']
CFG.setdefault('clip', CFG['bands'][0])  # 능선 볼 때 밝기 아래 끝(타이어 같은 진한 면이 옅은 선을 묻지 않게)
CFG.setdefault('ridge', (2.0, 5.0))
# 휠 살(원본 도면에서 셈): (살 수, 살 하나를 두 줄로 그림?, 살 반폭(도)) — CM 넓은 살 6, TM 갈래 살 5×2, MX5 가는 살 18, 팰리세이드 살 10
HOLLOW = 2
K = 3
U = K  # 원본대로 선화는 K배 크기에서(유리·바퀴 자리 좌표 = 그림 px × K 그대로)


def gray(rgb):
    """색 그림 → (밝기, 빨간 곳, 가는 선)"""
    a = rgb.astype(np.int32)
    L = (a[..., 0] * 299 + a[..., 1] * 587 + a[..., 2] * 114) // 1000
    red = (a.max(-1) - a.min(-1)) > 60
    return L.clip(0, 255).astype(np.uint8), red


BB = {}  # 면마다 그림 네모 안에서 차가 차지한 네모(선화 자료 좌표는 그림 네모 기준이라 그릴 때 이만큼 옮긴다)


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
    # 원본대로 선화(그랜저와 같은 방법): K배로 키운 원본에서 그려진 가는 선(능선·비최대 억제·두 문턱)을 모두 따고,
    # 진한 면(타이어·몰딩·필러)·빨간 램프·유리(밝은 띠) 테두리를 더해 가운데 줄로 만든 뒤 줄마다 고르게 펴서 다시 그린다.
    # 짧은 조각은 점·잡티만 버린다(대표 2026-12-25 "원본으로 다시 선화하라. 생략된 선이 많네")
    up = lambda m: cv2.resize(m.astype(np.uint8), (m.shape[1] * U, m.shape[0] * U), interpolation=cv2.INTER_NEAREST).astype(bool)
    rgbU = cv2.resize(np.array(full)[sl], (orig.shape[1] * U, orig.shape[0] * U), interpolation=cv2.INTER_LANCZOS4)
    aU = rgbU.astype(np.float32)
    LU = aU @ np.array([0.299, 0.587, 0.114], np.float32)
    ridge = ridge_lines(ndi.gaussian_filter(LU, 0.7 * U))  # 늘린 JPEG 의 가로 줄무늬가 선으로 잡히지 않게 조금 흐림
    Lm = ndi.median_filter(LU, 7)
    cls = np.zeros(LU.shape, np.uint8)
    dark = remove_small_objects(ndi.binary_opening(Lm < CFG['bands'][0], iterations=2), max_size=150)
    glassU = remove_small_objects(ndi.binary_opening(Lm >= CFG['bands'][1], iterations=4), max_size=3000)
    redU = remove_small_objects(ndi.median_filter(aU[..., 0] - aU[..., 1], 5) > 30, max_size=40)
    # 무늬 있는 진한 면(그릴 그물·범퍼 아래 검은 부분): 크게 뭉갠 밝기로 면을 잡아 테두리만(그랜저와 같은 생각)
    mesh = remove_small_objects(ndi.binary_opening(ndi.median_filter(LU, 15) < CFG['bands'][0] - 15, iterations=3), max_size=2500)
    cls[mesh] = 4
    cls[glassU] = 1
    cls[dark] = 2
    cls[redU] = 3
    edgeU = np.zeros(cls.shape, bool)
    for dy, dx in ((0, 1), (1, 0)):
        d = cls[dy:, dx:] != cls[:cls.shape[0] - dy, :cls.shape[1] - dx]
        edgeU[dy:, dx:] |= d
    # 넓게 칠한 진한 면(타이어 등) 속 무늬는 버림
    bigd = remove_small_objects(ndi.binary_opening(dark, iterations=4), max_size=400)
    ridge &= ~ndi.binary_erosion(bigd, iterations=3)
    sk = skeletonize(ndi.binary_dilation(ridge) | closing(edgeU, disk(1)))
    sk = remove_small_objects(sk, max_size=12 * U, connectivity=2)
    for _ in range(2):
        sk = link_ends(sk, D=12 * U, ang=35)
    lab, n = ndi.label(sk, structure=np.ones((3, 3)))
    for i, o in enumerate(ndi.find_objects(lab)):
        if max(o[0].stop - o[0].start, o[1].stop - o[1].start) < 18 * U:
            sk[o][lab[o] == i + 1] = False
    # 차 둘레: 칠한 면을 고르게(원본 3px 가우스) 한 모양의 테두리 한 줄, 그 가까이 잡힌 선은 뺌
    carS = ndi.gaussian_filter(up(car).astype(np.float32), 3 * U) > 0.5
    rim = carS & ~ndi.binary_erosion(carS)
    sk = (sk & ~ndi.binary_dilation(rim, iterations=4 * U) & carS) | rim
    hi = sk
    hsl = (slice(bb[1] * K, bb[3] * K), slice(bb[0] * K, bb[2] * K))
    BB[view] = bb
    return Image.fromarray(a).crop(bb), car[sl2], glass, tail, hi[hsl]


# ── 원본대로 선화(그랜저 grandeur.py 4102c12d 와 같은 방법, 대표 2026-12-25 "원본으로 다시 선화하라") ──
def link_ends(sk, D=30, ang=40):
    """끊긴 선 잇기: 선 끝점끼리 거리 D 안이고 두 끝의 방향이 서로 마주 보면(각 ang 안) 곧은 선으로 잇는다"""
    nb = ndi.convolve(sk.astype(np.uint8), np.ones((3, 3), np.uint8), mode='constant') - 1
    ey, ex = np.where(sk & (nb == 1))
    if len(ey) < 2:
        return sk
    lab, _ = ndi.label(sk, structure=np.ones((3, 3)))
    pts = np.stack([ey, ex], 1)
    dirs = []
    for y, x in pts:
        y0, x0 = max(0, y - 8), max(0, x - 8)
        yy, xx = np.where(sk[y0:y + 9, x0:x + 9] & (lab[y0:y + 9, x0:x + 9] == lab[y, x]))
        v = np.array([y - (yy.mean() + y0), x - (xx.mean() + x0)])
        n = np.hypot(*v)
        dirs.append(v / n if n > 0.5 else np.zeros(2))
    dirs = np.array(dirs)
    c = np.cos(np.radians(ang))
    pairs = []
    for i, j in cKDTree(pts).query_pairs(D):
        v = pts[j] - pts[i]
        d = np.hypot(*v)
        if d >= 1 and dirs[i] @ (v / d) > c and dirs[j] @ (-v / d) > c:
            pairs.append((d, i, j))
    out, used = sk.copy(), set()
    for d, i, j in sorted(pairs):
        if i in used or j in used:
            continue
        used |= {i, j}
        rr, cc = draw_line(*pts[i], *pts[j])
        out[rr, cc] = True
    return out


def ridge_lines(L):
    """밝기(U배) → 원본에 그려진 가는 선의 가운데 줄(참/거짓). 빠지는 선이 없게(대표 "원본으로 다시 선화하라. 생략된 선이 많네"):
    1) 밝기 아래 끝을 자름(CFG['clip']) → 타이어·필러 같은 진한 면이 옅은 선을 묻지 않게
    2) 능선 필터(sato, 어두운 줄) 3) 선 가로 방향으로 양옆보다 센 곳만(가는 비최대 억제) → 나란한 두 줄이 붙어 사다리가 되지 않음
    4) 두 문턱(높은 곳에 이어진 낮은 곳까지 살림)"""
    from skimage.feature import hessian_matrix
    Ln = np.clip(L, CFG['clip'], 255).astype(np.float32)
    r = sato(Ln, sigmas=[0.8 * U, 1.2 * U], black_ridges=True).astype(np.float32)
    Hrr, Hrc, Hcc = hessian_matrix(r, sigma=0.75 * U, order='rc', use_gaussian_derivatives=False)
    l2 = (Hrr + Hcc - np.sqrt((Hrr - Hcc) ** 2 + 4 * Hrc ** 2)) / 2
    vy, vx = Hrc, l2 - Hrr
    n = np.hypot(vy, vx) + 1e-9
    vy, vx = (vy / n).astype(np.float32), (vx / n).astype(np.float32)
    H, W = r.shape
    yy, xx = np.mgrid[:H, :W].astype(np.float32)
    a1 = cv2.remap(r, xx + vx, yy + vy, cv2.INTER_LINEAR)
    a2 = cv2.remap(r, xx - vx, yy - vy, cv2.INTER_LINEAR)
    return apply_hysteresis_threshold(np.where((r >= a1) & (r >= a2), r, 0), *CFG['ridge'])


def smooth_draw(sk, sigma=5 * U, width=2):
    """가운데 줄(1px) → 줄 조각마다 좌표를 가우스로 고르게 편 뒤 같은 굵기로 다시 그림(안티앨리어싱).
    픽셀 계단·울퉁불퉁한 떨림이 없어진다(대표 2026-12-25 "아직도 선이 울퉁불퉁하네"). 조각 끝(갈림·끝점)은 그대로 둬 이음매가 벌어지지 않게.
    pip install skan"""
    from skan import Skeleton
    out = np.full(sk.shape, 255, np.uint8)
    if not sk.any():
        return out
    # 짧은 외톨이 조각(점·짧은 대시)과 짧은 잔가지를 버린다(두 번: 가지를 떼면 새 가지가 드러남)
    for _ in range(2):
        g = Skeleton(sk)
        nb = ndi.convolve(sk.astype(np.uint8), np.ones((3, 3), np.uint8), mode='constant') - 1
        keep = np.zeros_like(sk)
        for i in range(g.n_paths):
            p = g.path_coordinates(i)
            ln = np.hypot(*np.diff(p, axis=0).T).sum()
            ea, eb = nb[p[0][0], p[0][1]] <= 1, nb[p[-1][0], p[-1][1]] <= 1
            ring = np.hypot(*(p[0] - p[-1])) < 1.5 and len(p) > 2   # 작은 고리(잡티 점)
            if (ea and eb and ln < 12 * U) or ((ea != eb) and ln < 3 * U) or (ring and ln < 3 * 12 * U):
                continue
            keep[p[:, 0], p[:, 1]] = True
        sk = skeletonize(keep)
    g = Skeleton(sk)
    for i in range(g.n_paths):
        p = g.path_coordinates(i).astype(np.float32)
        q = p
        if len(p) > 4:
            closed = len(p) > 8 and np.hypot(*(p[0] - p[-1])) < 1.5
            mode = 'wrap' if closed else 'nearest'
            q = np.stack([ndi.gaussian_filter1d(p[:, 0], sigma, mode=mode), ndi.gaussian_filter1d(p[:, 1], sigma, mode=mode)], 1)
            if not closed:
                # 끝 가까이는 원래 끝으로 서서히 되돌림(이음매 맞춤)
                n = min(len(p) // 2, int(sigma * 2))
                if n > 0:
                    w = np.linspace(1, 0, n)[:, None]
                    q[:n] = w * p[:n] + (1 - w) * q[:n]
                    q[-n:] = w[::-1] * p[-n:] + (1 - w[::-1]) * q[-n:]
        pts = np.round(q[:, ::-1] * 16).astype(np.int32).reshape(-1, 1, 2)
        cv2.polylines(out, [pts], False, 60, width, cv2.LINE_AA, shift=4)
    return out


def wheel_art(sk, cx, cy, R):
    """바퀴 자리(타이어 반지름 R)를 지우고 원본 휠 모양으로 다시 그림(그랜저 wheel_art 와 같은 생각)"""
    H, W = sk.shape
    yy, xx = np.ogrid[:H, :W]
    sk[(yy - cy) ** 2 + (xx - cx) ** 2 <= (R * 1.12) ** 2] = False
    r = R * 0.64
    for rad in (R, r, r * 0.93, r * 0.24, r * 0.1):
        rr, cc = circle_perimeter(int(round(cy)), int(round(cx)), int(round(rad)), shape=sk.shape)
        sk[rr, cc] = True
    n, pair, hw = WHEEL
    for k in range(n):
        t0 = np.radians(90 + k * 360 / n)
        for t in ((t0 - np.radians(hw), t0 + np.radians(hw)) if pair else (t0,)):
            p0 = (cy - r * 0.24 * np.sin(t), cx + r * 0.24 * np.cos(t))
            p1 = (cy - r * 0.93 * np.sin(t), cx + r * 0.93 * np.cos(t))
            rr, cc = draw_line(int(p0[0]), int(p0[1]), int(p1[0]), int(p1[1]))
            ok = (rr >= 0) & (rr < H) & (cc >= 0) & (cc < W)
            sk[rr[ok], cc[ok]] = True
    return sk


# ── 선화 자료(카니발 minivan.py 와 같은 방식: 선마다 지나는 점을 적고 매끈한 곡선으로 그림) ──
SLACK = 0.8  # 짚은 점에서 벗어나도 되는 폭(원본 px): 원본이 흐려 점이 조금씩 흔들리므로 카니발(0.22)보다 넓게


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


def seed_lines(sk):
    """처음 선화 자료: 원본에서 뽑은 가운데 줄(K배) → 줄마다 점 목록(원본 px). 끊긴 끝은 가는 방향으로 가까운 선까지 늘여 붙인다
    (대표 2026-12-25 "부위별 경계선들이 끊기면 안되지"). 이 자료를 원본과 견주어 손으로 고친다"""
    from skan import Skeleton
    g = Skeleton(sk)
    nb = ndi.convolve(sk.astype(np.uint8), np.ones((3, 3), np.uint8), mode='constant') - 1
    ys, xs = np.where(sk)
    tree = cKDTree(np.stack([ys, xs], 1))
    out = []
    for i in range(g.n_paths):
        p = g.path_coordinates(i).astype(float)
        if len(p) < 2:
            continue
        pts = [tuple(z) for z in p]
        for end in (0, 1):
            q = p if end else p[::-1]
            a = q[-1]
            if nb[int(a[0]), int(a[1])] > 1:
                continue
            k = min(8, len(q) - 1)
            v = q[-1] - q[-1 - k]
            n = np.hypot(*v)
            if n < 1:
                continue
            v /= n
            best = None
            for j in tree.query_ball_point(a, 12 * U):
                b = np.array([ys[j], xs[j]], float)
                w = b - a
                d = np.hypot(*w)
                if d < 2 or w @ v < d * np.cos(np.radians(40)):
                    continue
                if min(np.hypot(*(p - b).T)) < 3:   # 제 줄
                    continue
                if best is None or d < best[0]:
                    best = (d, tuple(b))
            if best:
                pts = pts + [best[1]] if end else [best[1]] + pts
        pts = [(x / U, y / U) for y, x in pts]
        if np.hypot(*np.subtract(pts[0], pts[-1])) < 0.6 and len(pts) > 4:
            pts[-1] = pts[0]
        ln = np.hypot(*np.diff(np.array(pts), axis=0).T).sum()
        if ln < 6:
            continue
        out.append(simplify_open(pts, 1.2))
    return out


def simplify_open(pts, tol):
    closed = pts[0] == pts[-1]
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
    if closed:
        m = len(pts) // 2
        r = rdp(pts[:m + 1])[:-1] + rdp(pts[m:])
        return r
    return rdp(pts)


def read_lines():
    """{NAME}-lines.txt → {면: [선(점 목록 또는 ('o', x, y, r))]}"""
    out, v = {}, None
    for ln in open(LINES_TXT, encoding='utf-8'):
        ln = ln.split('#')[0].strip() if not ln.lstrip().startswith('#') else ''
        if not ln or ln[0] == '#':
            continue
        if ln[0] == '[':
            q = ln[1:-1].split()
            v = q[0]
            out[v] = []
            if v == 'wheel':
                out['_wheel_n'] = ' '.join(q[1:])
            if len(q) > 1 and q[1][:2] in ('mx', 'my'):
                out['_mx_' + v] = (0 if q[1][1] == 'x' else 1, float(q[1][2:].lstrip('=')))
            continue
        out[v].append(ln)
    return out


def paths_of(lines, mx=None, axm=None):
    """선 목록 → 베지어 조각. mx = (축, 합): 축 0 = 좌우(x + x' = 합), 1 = 위아래. 'one ' 줄 말고는 거울로 한 번 더 그린다"""
    from traced_lines import Fold
    res = []
    for ln in lines:
        if ln.startswith('= '):  # 주름선(꺾인 곳): 경계선보다 가늘고 옅게 그린다(svg_lines)
            res += [Fold(p) for p in paths_of([ln[2:].lstrip()], mx, axm)]
            continue
        if mx and not ln.startswith(('one ', 'W ')):
            q = ln[2:] if ln.startswith('~ ') else ln
            ai, am = mx
            if q.startswith('o '):
                c = list(map(float, q[2:].split(',')))
                if abs(c[ai] - am / 2) > 0.1:
                    c[ai] = am - c[ai]
                    res.append(circle(*c))
            else:
                def flip(t):
                    c = list(map(float, t.rstrip('!').split(',')))
                    c[ai] = am - c[ai]
                    return f'{c[0]:g},{c[1]:g}' + ('!' if t.endswith('!') else '')
                toks = q.split()
                if not all(abs(float(t.rstrip('!').split(',')[ai]) - am / 2) < 0.1 for t in toks):
                    res += paths_of([(ln[:2] if ln.startswith('~ ') else '') + ' '.join(flip(t) for t in toks)], None, mx)
        axm = mx or axm
        if ln.startswith('one '):
            ln = ln[4:]
        if ln.startswith('W '):
            res += wheel_paths(*map(float, ln[2:].split(',')))
            continue
        soft = ln.startswith('~ ')
        ln = ln[2:] if soft else ln
        if ln.startswith('o '):
            res.append(circle(*map(float, ln[2:].split(','))))
            continue
        path, cur = [], []
        for t in ln.split():
            cur.append(tuple(map(float, t.rstrip('!').split(','))))
            if t.endswith('!') and len(cur) > 1:
                path += beziers(cur, axm, soft)
                cur = cur[-1:]
        if len(cur) > 1:
            path += beziers(cur, axm, soft)
        if path:
            res.append(path)
    return res


def wheel_paths(cx, cy, R):
    """바퀴: 타이어 원(R) + [wheel n b] 자료(휠 중심 기준 원본 px, 위가 +y).
    맨 위 살 하나만 적으면 n번 돌려 그린다. 'p ' 줄(볼트)은 b번, 'm ' 줄은 좌우 거울도 그린다"""
    out = [circle(cx, cy, R)]
    n, nb, rows = WHEEL_DEF
    for row in rows:
        bolt = row.startswith('p ')
        ln = row[2:] if bolt else row
        cnt = nb if bolt else n
        soft = ln.startswith('~ ')
        ln = ln[2:] if soft else ln
        for k in range(cnt):
            a = np.radians(360 * k / cnt)
            Rm = np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])
            if ln.startswith('o '):
                x, y, r = map(float, ln[2:].split(','))
                if k == 0 or (x, y) != (0, 0):
                    z = np.array([x, y]) @ Rm
                    out.append(circle(cx + z[0], cy - z[1], r))
                continue
            mirror = ln.startswith('m ')
            q = ln[2:] if mirror else ln
            for half in ((1, -1) if mirror else (1,)):
                pts = np.array([tuple(map(float, t.split(','))) for t in q.split()]) * [half, 1]
                z = pts @ Rm
                out.append(beziers(np.stack([cx + z[:, 0], cy - z[:, 1]], 1), None, soft))
    return out


def svg_lines(paths, w, h, out):
    """경계선은 진한 선 하나, 주름선('= ')은 가늘고 옅은 선 하나(traced_lines.FOLD_W·FOLD_OP)"""
    from traced_lines import split, FOLD_W, FOLD_OP

    def f(p):
        return ' '.join(f'{z * K:.1f}'.removesuffix('.0') for z in p)

    def ds(ps):
        return '\n'.join('M' + f(path[0][0]) + ''.join('C' + ' '.join(f(z) for z in seg[1:]) for seg in path) + ('Z' if np.allclose(path[0][0], path[-1][3]) else '') for path in ps)
    edge, fold = split(paths)
    body = f'<path fill="none" stroke="#000" stroke-width="{1.0 * K:g}" stroke-linecap="round" stroke-linejoin="round" d="' + ds(edge) + '"/>\n'
    if fold:
        body += f'<path data-fold="1" fill="none" stroke="#000" stroke-opacity="{FOLD_OP}" stroke-width="{1.0 * K * FOLD_W:g}" stroke-linecap="round" stroke-linejoin="round" d="' + ds(fold) + '"/>\n'
    open(out, 'w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w * K} {h * K}" preserveAspectRatio="none">\n' + body + '</svg>\n')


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
SEED = not os.path.exists(LINES_TXT) or os.environ.get('SEED') == '1'
SEEDED = {}
LINES = {} if SEED else read_lines()
WHEEL_DEF = (int(LINES.get('_wheel_n', '1').split()[0]), int((LINES.get('_wheel_n', '1').split() + ['1'])[1]), LINES.get('wheel', []))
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
    if v == 'side':
        WH = [((cx - x) / sc, (cy - y) / sc, r / sc) for cx, cy, r in json.load(open(os.path.join(BP, f'{NAME}-zones.json')))['side']['wheels']]
    if SEED:
        sk = LOADED[v][4].copy()
        if v == 'side':
            H_, W_ = sk.shape
            yy, xx = np.ogrid[:H_, :W_]
            for cx, cy, r in WH:
                sk[(yy - cy * K) ** 2 + (xx - cx * K) ** 2 <= (r * K * 1.12) ** 2] = False
        SEEDED[v] = seed_lines(sk)
    else:
        paths = [type(p)([tuple(z - np.array(BB[v][:2], float) + 0.5 for z in seg) for seg in p]) for p in paths_of(LINES[v], LINES.get('_mx_' + v))]
        svg_lines(paths, w, h, f'{OUT}/{NAME}-{v}.svg')
    im.save(f'{OUT}/{NAME}-{v}.png')
    L[v] = {'x': round(x, 1), 'y': round(y, 1), 'w': round(W, 1), 'h': round(Hh, 1), 'sil': mask_path(LOADED[v][1], sc, x, y), 'px': [w, h], 'sc': sc}
if SEED:
    with open(LINES_TXT, 'w', encoding='utf-8') as fo:
        fo.write(f'# {CFG["what"]} 선화 자료. santafe.py 가 읽는다. 한 줄 = 선 하나(지나는 점 x,y, 매끈한 곡선으로 잇고 ! 붙은 점은 꺾는다), o x,y,r = 동그라미.\n')
        fo.write('# 좌표는 면마다 그림 네모 안 원본 픽셀(왼쪽 위 0,0). 바퀴는 여기 없다(zones.json 바퀴 자리에 santafe.py 가 그린다).\n')
        for v in SEEDED:
            fo.write(f'[{v}]\n')
            for p in SEEDED[v]:
                fo.write(' '.join(f'{x:.1f},{y:.1f}'.replace('.0,', ',').removesuffix('.0') for x, y in p) + '\n')
    sys.exit(f'처음 선화 자료를 만들었습니다: {LINES_TXT} — 다시 돌리면 그립니다')
print('scale', round(s, 3), round(se, 3), {v: (L[v]['x'], L[v]['y'], L[v]['w'], L[v]['h']) for v in L})
json.dump(L, open(f'{OUT}/{NAME}-layout.json', 'w'))
json.dump({v: [int(t) for t in b] for v, b in BB.items()}, open(f'{OUT}/{NAME}-bb.json', 'w'))
for v in LOADED:
    Image.fromarray((LOADED[v][1] * 255).astype(np.uint8)).save(f'{OUT}/{NAME}-{v}-mask.png')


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
