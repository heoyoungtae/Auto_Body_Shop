"""그랜저 그림: 대표가 올린 현대 그랜저 도면 두 장(옆·앞·위·뒤) → 면별 선화 SVG + 실루엣 + 부위 구역 TS.
(대표 2026-12-25 그랜저 HG(아제라 2012)·그랜저 GN7(2023) 도면 올림)

사용: python3 -I grandeur.py hg OUTDIR ../../src/modules/repair/car-art-grandeur-hg.ts && cp OUTDIR/grandeur-hg-*.svg ../../public/car/
     python3 -I grandeur.py gn OUTDIR ../../src/modules/repair/car-art-grandeur.ts && cp OUTDIR/grandeur-*.svg ../../public/car/
원본(이 폴더에 둔다, 저장소에는 넣지 않는다):
  hyundai-azera-2012.png — 그랜저 HG(2041×1629, 갈색 차). 옆모습 두 개 중 위(앞이 왼쪽), 위 모습은 앞이 오른쪽이라 180° 돌림. 경계 grandeur-hg-zones.json
  hyundai-grandeur-2023.png — 그랜저 GN7(2064×1243, 흰 차·회색 선). 경계 grandeur-zones.json
accent.py 를 바탕으로 선을 더 깔끔하게 뽑는다(대표 2026-12-25 "선이 깔끔하지 않네"): 2배로 키워 가는 선을 두 문턱으로 찾고,
겹선·점선은 메워 한 줄로, 끊긴 끝은 잇고, 고른 굵기로 그린다. GN7 옆모습 바퀴는 원으로 새로 그린다. pip install scikit-image
마지막에 줄마다 좌표를 가우스로 고르게 펴서 다시 그린다(smooth_draw, 대표 "아직도 선이 울퉁불퉁하네"). pip install skan opencv-python-headless
부위는 세단(sedan)과 같다(예전 그림 기록 호환).
"""
import sys, json, subprocess, re, os
import numpy as np
import cv2
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from skimage.morphology import skeletonize, remove_small_objects, remove_small_holes, closing, disk
from skimage.filters import apply_hysteresis_threshold, sato
from skimage.draw import line as draw_line, circle_perimeter
from scipy.spatial import cKDTree
from shapely.geometry import Polygon, box as rect, Point
from shapely.ops import unary_union

BP = os.path.dirname(os.path.abspath(__file__))
MODE, OUT, TS = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(OUT, exist_ok=True)

# 면: (자르기(원본 좌표), 지울 사각형(원본 좌표, 흰색 또는 ('fill' = 바로 왼쪽 띠의 색으로 메움)), 돌리기(PIL transpose 값 또는 None))
CFG = {
    # 5세대 HG(수출명 아제라, 2011~2016): 갈색으로 칠한 차에 진한 선. 위 모습은 앞이 오른쪽이라 180° 돌린다(앞 왼쪽·위쪽 조수석)
    'hg': {'src': 'hyundai-azera-2012.png', 'name': 'grandeur-hg', 'const': 'GRANDEUR_HG_ART', 'title': '세단(그랜저 HG)', 'what': '현대 그랜저 HG(아제라 2012)', 'note': '세단(sedan)과 같은 부위 id',
           'spec': {
               'side': ((38, 30, 1328, 432), [((40, 30, 470, 88), 'white'), ((975, 44, 1000, 62), 'white')], None),
               'top': ((38, 1030, 1330, 1600), [], Image.Transpose.ROTATE_180),
               'front': ((1372, 498, 1945, 897), [((1628, 708, 1690, 744), 'fill')], None),
               'rear': ((1372, 1105, 1945, 1503), [((1632, 1218, 1686, 1248), 'fill'), ((1648, 1118, 1668, 1138), 'fill')], None)}},
    # 7세대 GN7(2022~): 흰 차에 회색 선
    'gn': {'src': 'hyundai-grandeur-2023.png', 'name': 'grandeur', 'const': 'GRANDEUR_ART', 'title': '세단(그랜저)', 'what': '현대 그랜저 GN7(2023)', 'note': '세단(sedan)과 같은 부위 id',
           'spec': {
               'side': ((35, 120, 1330, 505), [((982, 124, 1008, 142), 'white')], None),
               'top': ((35, 660, 1338, 1222), [((60, 915, 86, 965), 'fill')], None),
               'front': ((1390, 120, 1955, 505), [((1650, 280, 1696, 304), 'fill')], None),
               'rear': ((1395, 740, 1952, 1124), [((1653, 864, 1699, 892), 'fill'), ((1560, 908, 1790, 932), 'fill'), ((1665, 752, 1687, 772), 'fill')], None)}},
}[MODE]
NAME = CFG['name']
SRC = CFG['src']
SPEC = CFG['spec']
THR = 200
U = 2   # 원본을 2배로 키워서 선을 뽑는다(흐린 원본의 가는 선이 끊기지 않게)
K = 2   # potrace 전에 한 번 더 키우는 배율
# 가는 선 찾기 문턱(둘레보다 어두운 정도, 낮음·높음): 낮은 문턱 선도 높은 문턱 선에 이어져 있으면 살린다(끊긴 점선이 되지 않게)
RIDGE = {'hg': (2.0, 5.0), 'gn': (1.5, 4.0)}[MODE]  # 능선 세기 두 문턱(낮음·높음): 높은 곳에 이어진 낮은 곳까지 살림
# 옆모습 바퀴(원본 좌표 중심·타이어 반지름·휠 반지름): GN7 휠 무늬는 흐려 뭉개지므로 원으로 새로 그린다
RIDGE_CLIP = {'hg': 125, 'gn': 200}[MODE]  # 둘레 대비 밝기 아래 끝(이보다 진한 곳은 같은 세기로 봄)
SPECK = 18        # 이보다 작은 외톨이 덩어리는 잡티(원본 px)
LINK = 12         # 끊긴 선 끝 잇는 거리(원본 px)
MIN_PIECE, MIN_SPUR = 12, 3  # 버릴 외톨이 조각·잔가지 길이(원본 px): 짧게 잡아 원본 선을 빼먹지 않게
SIGMA = 5 * U  # 줄 좌표 고르게 펴는 정도(키운 그림 픽셀)
WHEELS = {'gn': [(282, 408, 93, 68), (1014, 408, 93, 68)]}.get(MODE, [])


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
    1) 밝기 아래 끝을 자름(RIDGE_CLIP) → 타이어·필러 같은 진한 면이 옅은 선을 묻지 않게
    2) 능선 필터(sato, 어두운 줄) 3) 선 가로 방향으로 양옆보다 센 곳만(가는 비최대 억제) → 나란한 두 줄이 붙어 사다리가 되지 않음
    4) 두 문턱(높은 곳에 이어진 낮은 곳까지 살림)"""
    import cv2
    from skimage.feature import hessian_matrix
    Ln = np.clip(L, RIDGE_CLIP, 255).astype(np.float32)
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
    return apply_hysteresis_threshold(np.where((r >= a1) & (r >= a2), r, 0), *RIDGE)


def lines_of(rgb, view):
    """색 그림 → 선(참/거짓). 둘레보다 어두운 가는 선(black-hat, 두 문턱) + 칠한 면(타이어·유리·램프·차체 색)의 경계.
    작은 구멍은 메워 겹선·점선이 한 줄이 되게 하고, 가운데 줄만 남겨 끊긴 끝을 이은 뒤 고른 굵기로 그린다"""
    a = rgb.astype(np.float32)
    L = a @ np.array([0.299, 0.587, 0.114], np.float32)
    sat = a.max(-1) - a.min(-1)
    if MODE == 'hg':
        # HG: 갈색 차에 선이 차체보다 조금만 진하고 잔무늬가 많아 black-hat(둘레보다 어두운 정도) 두 문턱이 더 맞음
        Ls = ndi.gaussian_filter(L, 1.0)
        ridge = apply_hysteresis_threshold(ndi.grey_closing(Ls, size=(15, 15)) - Ls, 5, 12)
        ridge = skeletonize(closing(ridge, disk(2)))
    else:
        ridge = ridge_lines(L)
    med = ndi.median_filter(L, 7)
    # 넓게 칠한 회색(타이어·필러·선루프): 테두리만 선으로, 속의 무늬는 버린다
    big = remove_small_objects(ndi.binary_opening((med < 150) & (sat < 25), iterations=4), max_size=400)
    ridge &= ~ndi.binary_erosion(big, iterations=3)
    if MODE == 'hg':
        R, G, B = a[..., 0], a[..., 1], a[..., 2]
        cls = np.zeros(L.shape, np.uint8)            # 흰 바탕
        cls[(sat < 25) & (L < 238)] = 1               # 밝은 회색(유리·휠)
        cls[(sat < 25) & (L < 150)] = 2               # 진한 회색(타이어·선루프)
        cls[(R - B > 30) & (R - G < 100)] = 3         # 차체(갈색)
        cls[(R - G) >= 100] = 4                       # 빨간 램프
        cls = ndi.median_filter(cls, 9)
        edge = np.zeros(cls.shape, bool)
        for dy, dx in ((0, 1), (1, 0)):
            d = cls[dy:, dx:] != cls[:cls.shape[0] - dy, :cls.shape[1] - dx]
            edge[dy:, dx:] |= d
    else:
        # GN7: 흰 차에 칠한 면(유리 옅은 회색·필러/몰딩/타이어 진한 회색·후미등 빨강)의 경계도 모두 선으로(대표 "원본으로 다시 선화하라. 생략된 선이 많네")
        R, G = a[..., 0], a[..., 1]
        Lm = ndi.median_filter(L, 7)
        cls = np.zeros(L.shape, np.uint8)
        # 넓은 면만: 유리(옅은 회색, 넓음)·진한 회색(필러·몰딩·타이어)·빨간 후미등. 차체의 옅은 그늘·가는 선은 면으로 치지 않음
        glass = remove_small_objects(ndi.binary_opening((Lm < 240) & (Lm >= 160), iterations=4), max_size=3000)
        dark = remove_small_objects(ndi.binary_opening(Lm < 160, iterations=2), max_size=150)
        red = remove_small_objects((ndi.median_filter(R - G, 5)) > 30, max_size=40)
        # 무늬 있는 회색 면(그릴 그물·범퍼 아래 검은 부분): 크게 뭉갠 밝기로 면을 잡아 테두리만
        mesh = remove_small_objects(ndi.binary_opening(ndi.median_filter(L, 15) < 190, iterations=3), max_size=2500)
        cls[mesh] = 1  # 그릴 그물 같은 회색 면
        cls[dark] = 2  # 진한 면(필러·몰딩·타이어) 테두리
        cls[red] = 3   # 빨간 후미등. 유리 테두리는 원본에 그어진 선(능선)으로 이미 잡힘
        edge = np.zeros(cls.shape, bool)
        for dy, dx in ((0, 1), (1, 0)):
            d = cls[dy:, dx:] != cls[:cls.shape[0] - dy, :cls.shape[1] - dx]
            edge[dy:, dx:] |= d
    # 가는 선은 이미 가운데 줄(겹선이 붙지 않게 메우지 않음), 칠한 면 경계만 살짝 메움
    line = ndi.binary_dilation(ridge) | closing(edge, disk(1))
    sk = skeletonize(line)
    sk = remove_small_objects(sk, max_size=12 * U, connectivity=2)  # 점(잡티)만 버림
    for _ in range(2):
        sk = link_ends(sk, D=LINK * U, ang=35)
    # 작은 외톨이 덩어리(가로·세로 모두 원본 SPECK px 미만: 유리 반사·잡티 고리) 버림
    lab, n = ndi.label(sk, structure=np.ones((3, 3)))
    for i, sl in enumerate(ndi.find_objects(lab)):
        if max(sl[0].stop - sl[0].start, sl[1].stop - sl[1].start) < SPECK * U:
            sk[sl][lab[sl] == i + 1] = False
    return sk


def wheel_art(sk, cx, cy, R, r):
    """바퀴를 원본 휠 모양대로 다시 그림(원본이 흐려 선으로 뽑으면 뭉개짐): 타이어 원·휠 테 두 줄·허브 두 원,
    GN7 원본 휠 = 가는 살 20개(허브에서 테까지)"""
    H, W = sk.shape
    yy, xx = np.ogrid[:H, :W]
    sk[(yy - cy) ** 2 + (xx - cx) ** 2 <= (R - 3) ** 2] = False
    def ring(rad):
        rr, cc = circle_perimeter(int(cy), int(cx), int(rad), shape=sk.shape)
        sk[rr, cc] = True
    for rad in (R, r, r * 0.93, r * 0.26, r * 0.12):
        ring(rad)
    for k in range(20):
        t = np.radians(90 + k * 18)
        p0 = (cy - r * 0.26 * np.sin(t), cx + r * 0.26 * np.cos(t))
        p1 = (cy - r * 0.93 * np.sin(t + 0.06), cx + r * 0.93 * np.cos(t + 0.06))
        rr, cc = draw_line(int(p0[0]), int(p0[1]), int(p1[0]), int(p1[1]))
        ok = (rr >= 0) & (rr < H) & (cc >= 0) & (cc < W)
        sk[rr[ok], cc[ok]] = True
    return sk


def smooth_draw(sk, sigma=SIGMA, width=2):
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
            if (ea and eb and ln < MIN_PIECE * U) or ((ea != eb) and ln < MIN_SPUR * U) or (ring and ln < 3 * MIN_PIECE * U):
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


TRACED_WHEELS = {  # 바퀴도 grandeur-lines.txt 에 짚어 넣었으므로 비움(선 파일에 없는 그림만 여기서 원으로 그림)
    'gn': [],
    'hg': [],
}[MODE]


def wheel_paths(c, R, r, n, kind):
    """바퀴: 타이어·휠 테·허브는 정확한 원, 살은 원본 살 수대로(GN7 가는 살 20개, HG 쐐기 살 10개)"""
    from traced_lines import circle, beziers
    cx, cy = c
    out = [circle(cx, cy, z) for z in ((R, r, r * 0.93, r * 0.26, r * 0.12) if kind == 'thin' else (R, r, r * 0.95, r * 0.22, r * 0.1))]
    for k in range(n):
        t = np.radians(90 + k * 360 / n)
        if kind == 'thin':
            a, b = (cx + r * 0.26 * np.cos(t), cy - r * 0.26 * np.sin(t)), (cx + r * 0.93 * np.cos(t + 0.05), cy - r * 0.93 * np.sin(t + 0.05))
            out.append(beziers([a, b]))
        else:
            for sgn in (-1, 1):
                t0, t1 = t + sgn * np.radians(7), t + sgn * np.radians(6)
                a = (cx + r * 0.22 * np.cos(t0), cy - r * 0.22 * np.sin(t0))
                b = (cx + r * 0.95 * np.cos(t1), cy - r * 0.95 * np.sin(t1))
                out.append(beziers([a, b]))
    return out


FOLDS = {}  # 면 → (경계선만, 주름선만, 가는 주름선) 그림(load 와 같은 자리로 자름). 주름선이 없으면 None


def traced(view, w, h):
    """손으로 짚은 선(grandeur-lines.txt) → U배 선 그림. 없으면 None(자동으로 뽑음)"""
    import sys as _s
    _s.path.insert(0, BP)
    from traced_lines import read, raster, split, FOLD_W
    sec = read(os.path.join(BP, 'grandeur-lines.txt')).get(f'{MODE}-{view}')
    if not sec:
        return None
    if view == 'side':
        for c, R, r, n, kind in TRACED_WHEELS:
            sec = sec + wheel_paths(c, R, r, n, kind)
    edge, fold = split(sec)
    # 주름선('= ')은 선 그림(실루엣·SVG 모양)에는 예전처럼 같이 그리고, SVG 가리개(mask)로 가늘고 옅게 보이게 한다
    # (대표 2026-12-25 "꺾인 것을 선으로 나타낸 것은 경계선과 달라야"). 가리개를 빼면 예전 그림과 같아서 glass-lamp.py 칸이 그대로다
    er = raster(edge, w, h, U, width=1.0, val=60)
    ff = raster(fold, w, h, U, width=1.0, val=60)
    FOLDS[view] = tuple(Image.fromarray(z) for z in (er, ff, raster(fold, w, h, U, width=FOLD_W, val=60))) if fold else None
    return Image.fromarray(raster(sec, w, h, U, width=1.0, val=60))


def load(view):
    box, erase, op = SPEC[view]
    tr = traced(view, box[2] - box[0], box[3] - box[1])
    if tr is not None:
        # 손으로 짚은 선: 위 모습 HG 는 돌린 원본에서 짚었으므로 다시 돌리지 않는다
        m = np.array(tr) < THR
        ys, xs = np.where(m)
        cb = (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)
        if FOLDS.get(view) is not None:
            FOLDS[view] = tuple(z.crop(cb) for z in FOLDS[view])
        return tr.crop(cb)
    full = Image.open(os.path.join(BP, SRC)).convert('RGB')
    d = ImageDraw.Draw(full)
    for e in erase:
        r, how = (e if isinstance(e[0], tuple) else (e, 'white'))
        if how == 'fill':
            # 둘레 색으로 메움(엠블럼·안테나·글자): 사각형 바로 왼쪽 띠의 가운데 색
            px = np.array(full)[r[1]:r[3], max(0, r[0] - 6):r[0]].reshape(-1, 3)
            d.rectangle(r, fill=tuple(int(v) for v in np.median(px, 0)))
        else:
            d.rectangle(r, fill=(255, 255, 255))
    crop = full.crop(box)
    crop = crop.resize((crop.width * U, crop.height * U), Image.LANCZOS)
    rgb = np.array(crop)
    sk = lines_of(rgb, view)
    # 차 둘레: 원본에서 흰 바탕이 아닌 곳을 메운 모양의 테두리를 선으로 넣는다(흐린 바깥선이 끊겨 실루엣이 새지 않게)
    a = rgb.astype(np.int16)
    ink = ((a.min(-1) < 238) | ((a.max(-1) - a.min(-1)) > 20))
    body = ndi.binary_fill_holes(ndi.binary_closing(np.pad(ink, 6), iterations=4))[6:-6, 6:-6]
    body = ndi.binary_opening(body, iterations=3)
    lab, n = ndi.label(body)
    if n > 1:
        sz = ndi.sum(body, lab, range(1, n + 1))
        body = np.isin(lab, [i + 1 for i, v in enumerate(sz) if v > sz.max() * 0.01])
    body = ndi.gaussian_filter(body.astype(np.float32), 3 * U) > 0.5  # 둘레 혹·톱니 없앰
    rim = body & ~ndi.binary_erosion(body)
    near = ndi.binary_dilation(rim, iterations=6)
    sk = (sk & ~near & body) | rim
    if view == 'side':
        for cx, cy, R, r in WHEELS:
            sk = wheel_art(sk, (cx - box[0]) * U, (cy - box[1]) * U, R * U, r * U)
    im = Image.fromarray(smooth_draw(sk))
    if op is not None:
        im = im.transpose(op)
    m = np.array(im) < THR
    ys, xs = np.where(m)
    return im.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))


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


def potrace_svg(im, out, thr, k):
    w, h = im.size
    big = im.resize((w * k, h * k), Image.LANCZOS)
    bw = big.point(lambda v: 0 if v < thr else 255).convert('1')
    pbm = out + '.pbm'
    bw.save(pbm)
    subprocess.run(['potrace', '-s', '-o', out + '.svg', '--turdsize', str(2 * k), '--alphamax', '1.2', '--opttolerance', '1.0', '-u', '1', pbm], check=True)
    os.remove(pbm)
    return open(out + '.svg').read()


def trace_svg(im, out, thr, k, fold=None):
    """선 그림 → 채운 모양 SVG. fold = (경계선만, 주름선만, 가는 주름선) 그림이면 주름선 자리를 가리개로 가늘고 옅게(traced_lines.FOLD_W·FOLD_OP)"""
    s = potrace_svg(im, out, thr, k)
    if fold is not None:
        from traced_lines import FOLD_OP
        e, f, c = (np.array(z) < thr for z in fold)
        g = re.search(r'<g ([^>]*)>(.*?)</g>', s, flags=re.S)
        tf = re.search(r'transform="[^"]*"', g.group(1)).group(0)

        def shapes(m, name):
            t = potrace_svg(Image.fromarray(np.where(m, 0, 255).astype(np.uint8)), out + name, thr, k)
            os.remove(out + name + '.svg')
            return re.search(r'<g [^>]*>(.*?)</g>', t, flags=re.S).group(1)
        # 가리개로 감출 곳: 주름선 둘레(조금 넓게, 경계선 자리는 빼고). 그 위에 가는 주름선(경계선 자리는 빼고)을 옅게 다시 그린다
        hide = shapes(ndi.binary_dilation(f, iterations=2) & ~ndi.binary_dilation(e), '-hide')
        core = shapes(c & ~e, '-core')
        W, H = (z * k for z in im.size)
        mask = (f'<mask id="fold" maskUnits="userSpaceOnUse" x="0" y="0" width="{W}" height="{H}">'
                f'<rect width="{W}" height="{H}" fill="#fff"/><g {tf} fill="#000">{hide}</g></mask>\n')
        s = s.replace(g.group(0), mask + '<g mask="url(#fold)">' + g.group(0) + '</g>\n'
                      + f'<g data-fold="1" {tf} fill="#000000" fill-opacity="{FOLD_OP}" stroke="none">{core}</g>')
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
ims = {v: load(v) for v in SPEC}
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
    fd = FOLDS.get(v)
    trace_svg(im, f'{OUT}/{NAME}-{v}', THR, K, fd)  # 주름선이 있으면 가리개로 가늘고 옅게
    im.save(f'{OUT}/{NAME}-{v}.png')
    L[v] = {'x': round(x, 1), 'y': round(y, 1), 'w': round(W, 1), 'h': round(Hh, 1), 'sil': mask_path(silhouette(im, THR), sc, x, y), 'px': [w, h]}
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

head = f'''// 자동 생성 파일(scripts/car-art/grandeur.py {MODE}) — 직접 고치지 말 것.
// {CFG['title']} 그림: 대표가 올린 {CFG['what']} 도면(2026-12-25)을 선화로 바꾼 것.
// 면 좌표와 "s_" 규칙은 car-art-data.ts 와 같다. {CFG['note']}.
import type {{ ArtBody }} from "./car-art-data";

'''
open(TS, 'w').write(head + f"export const {CFG['const']}: ArtBody = " + json.dumps(V, ensure_ascii=False, indent=1) + ';\n')
print('ok', TS)
