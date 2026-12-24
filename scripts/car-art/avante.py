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
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cv2
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from skimage.morphology import skeletonize, remove_small_objects, remove_small_holes, closing, disk
from skimage.filters import apply_hysteresis_threshold
from skimage.draw import line as draw_line, circle_perimeter
from scipy.spatial import cKDTree
from shapely.geometry import Polygon, box as rect, Point
from shapely.ops import unary_union

BP = os.path.dirname(os.path.abspath(__file__))
MODE, OUT, TS = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(OUT, exist_ok=True)

# 면: (자르기(원본 좌표), 지울 사각형(원본 좌표, ('white' = 흰색, 'fill' = 바로 왼쪽 띠의 색으로 메움)), 돌리기)
# bands: 칠한 면 안 밝기 띠 경계(타이어·검은 몰딩 | 차체 | 유리), bh: black-hat 크기·문턱
CFG = {
    # 7세대 CN7 처음 모양 '올 뉴 아반떼'(2021 도면, 빨간 차)
    'cn7': {'src': 'hyundai-avante-cn7.png', 'name': 'avante-cn7', 'const': 'AVANTE_CN7_ART', 'title': '세단(아반떼 CN7)', 'what': '현대 아반떼 7세대(CN7, 2021 올 뉴 아반떼)',
            'red': True, 'bands': [130, 185, 215], 'hyst': (8, 20), 'dark': 150,
            'spec': {
                'side': ((36, 120, 1322, 540), [((20, 20, 520, 95), 'white')], None),
                'top': ((36, 720, 1325, 1300), [((52, 980, 88, 1030), 'fill')], None),
                'front': ((1396, 140, 1962, 540), [((1662, 333, 1700, 357), 'fill')], None),
                'rear': ((1396, 805, 1962, 1205), [((1655, 930, 1700, 960), 'fill'), ((1610, 976, 1752, 996), 'fill')], None)}},
    # 7세대 CN7 부분변경 '더 뉴 아반떼'(2024 도면, 회색 차): 앞·뒤 범퍼·램프 모양이 달라 따로 둔다
    'cn7fl': {'src': 'hyundai-avante-cn7fl.png', 'name': 'avante-cn7fl', 'const': 'AVANTE_CN7FL_ART', 'title': '세단(아반떼 CN7 부분변경)', 'what': '현대 아반떼 7세대 부분변경(CN7, 2024 더 뉴 아반떼)',
              'red': False, 'bands': [110, 195, 218], 'hyst': (8, 20), 'dark': 118, 'near': 18,
              'spec': {
                  'side': ((36, 120, 1326, 540), [((20, 20, 520, 95), 'white')], None),
                  'top': ((36, 720, 1328, 1300), [((50, 985, 92, 1035), 'fill')], None),
                  'front': ((1396, 140, 1962, 540), [((1668, 333, 1712, 357), 'fill')], None),
                  'rear': ((1396, 805, 1965, 1205), [((1664, 938, 1708, 964), 'fill'), ((1608, 980, 1766, 1002), 'fill')], None)}},
}[MODE]
NAME = CFG['name']
SRC = CFG['src']
SPEC = CFG['spec']
THR = 200
FILL = 238
HOLLOW = 2
# 두 줄로 붙은 선(지붕 몰딩·A필러)은 한 줄로, 짧은 조각은 버리고 조금 먼 끊김도 잇는다(엑센트 값보다 세게: 원본이 더 흐림)
U = 2   # 원본을 2배로 키워서 선을 뽑는다(흐린 원본의 가는 선이 끊기지 않게)
K = 2   # potrace 전에 한 번 더 키우는 배율
SIGMA = 5 * U  # 줄 좌표 고르게 펴는 정도(키운 그림 픽셀)
EDGE_NEAR = 11  # 차 둘레 선 둘레 이 거리(키운 그림 px) 안의 원래 선은 뺀다


def gray(rgb):
    """색 그림 → (밝기, 빨간 곳, 진한 빨강(램프)). 빨간 차는 차체(초록 35~40)와 램프(초록 0~10)를 초록 값으로 가른다"""
    a = rgb.astype(np.int32)
    L = (a[..., 0] * 299 + a[..., 1] * 587 + a[..., 2] * 114) // 1000
    red = (a.max(-1) - a.min(-1)) > 60
    lamp = red & (a[..., 1] < 20)
    return L.clip(0, 255).astype(np.uint8), red, lamp


def find_wheels(band, car):
    """옆모습 바퀴: 차 아래쪽의 차체 색 아닌 둥근 덩어리(타이어+휠). 큰 원판으로 열어 뒷범퍼 아래 검은 띠 같은 가는 것은 떼어 낸다"""
    H, W = car.shape
    body = (band == 5) if CFG['red'] else np.isin(band, (1, 2))
    m = car & ~ndi.binary_opening(body, iterations=2)
    m[:int(H * 0.45)] = False
    m = ndi.binary_fill_holes(m)
    r0 = int(H * 0.11)
    yy, xx = np.ogrid[-r0:r0 + 1, -r0:r0 + 1]
    m = ndi.binary_opening(m, structure=(xx ** 2 + yy ** 2) <= r0 * r0)
    lab, n = ndi.label(m)
    out = []
    for sl in ndi.find_objects(lab):
        y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
        if (x1 - x0) < H * 0.3:
            continue
        r = (x1 - x0) / 2
        out.append(((x0 + x1) / 2, y1 - r, r))
    return sorted(out)[:2]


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


def lines_of(rgb, view):
    """색 그림 → 선(참/거짓). 둘레보다 어두운 가는 선(black-hat, 두 문턱) + 칠한 면(타이어·유리·램프·차체 색)의 경계.
    작은 구멍은 메워 겹선·점선이 한 줄이 되게 하고, 가운데 줄만 남겨 끊긴 끝을 이은 뒤 고른 굵기로 그린다"""
    a = rgb.astype(np.float32)
    L = a @ np.array([0.299, 0.587, 0.114], np.float32)
    sat = a.max(-1) - a.min(-1)
    # 빨간 차는 빨강 값으로 본다(밝기로는 선이 차체보다 10쯤만 어둡고, 빨강 값은 30쯤 차이)
    Ls = ndi.gaussian_filter(a[..., 0] if CFG['red'] else L, 1.0)
    ridge = apply_hysteresis_threshold(ndi.grey_closing(Ls, size=(15, 15)) - Ls, *CFG['hyst'])
    med = ndi.median_filter(L, 7)
    # 넓게 칠한 회색(타이어·필러·선루프): 테두리만 선으로, 속의 무늬는 버린다
    big = remove_small_objects(ndi.binary_opening((med < CFG['dark']) & (sat < 25), iterations=4), max_size=400)
    ridge &= ~ndi.binary_erosion(big, iterations=3)
    if CFG['red']:
        R, G, B = a[..., 0], a[..., 1], a[..., 2]
        cls = np.zeros(L.shape, np.uint8)            # 흰 바탕
        cls[(sat < 25) & (L < 238)] = 1               # 밝은 회색(유리·휠)
        cls[(sat < 25) & (L < 150)] = 2               # 진한 회색(타이어·몰딩)
        cls[(R - G > 60) & (G >= 20)] = 3             # 차체(빨강, 초록 35~40)
        cls[(R - G > 60) & (G < 20)] = 4              # 램프(진한 빨강, 초록 0~10)
        cls = ndi.median_filter(cls, 9)
        edge = np.zeros(cls.shape, bool)
        for dy, dx in ((0, 1), (1, 0)):
            d = cls[dy:, dx:] != cls[:cls.shape[0] - dy, :cls.shape[1] - dx]
            edge[dy:, dx:] |= d
    else:
        edge = big ^ ndi.binary_erosion(big, iterations=2)
    line = closing(ridge | edge, disk(2))
    line = remove_small_holes(line, max_size=400)
    sk = skeletonize(line)
    sk = remove_small_objects(sk, max_size=40, connectivity=2)
    for _ in range(2):
        sk = link_ends(sk)
    sk = remove_small_objects(sk, max_size=60, connectivity=2)
    return sk


def wheel_art(sk, cx, cy, R, r):
    """바퀴를 원으로 다시 그림: 타이어 원·휠 원·허브, 5갈래 두 줄 바큇살"""
    H, W = sk.shape
    yy, xx = np.ogrid[:H, :W]
    sk[(yy - cy) ** 2 + (xx - cx) ** 2 <= (R - 3) ** 2] = False
    def ring(rad):
        rr, cc = circle_perimeter(int(cy), int(cx), int(rad), shape=sk.shape)
        sk[rr, cc] = True
    for rad in (R, r, r * 0.9, r * 0.22):
        ring(rad)
    for k in range(5):
        t = np.radians(90 + k * 72)
        for off in (-0.08, 0.08):
            t0, t1 = t + off * 1.6, t + off * 0.45
            p0 = (cy - r * 0.24 * np.sin(t0), cx + r * 0.24 * np.cos(t0))
            p1 = (cy - r * 0.88 * np.sin(t1), cx + r * 0.88 * np.cos(t1))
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
            if (ea and eb and ln < 14 * U) or ((ea != eb) and ln < 6 * U):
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


def load(view):
    """한 면 → (선 그림(U배, 매끈하게 다시 그림), 차 모양·유리·후미등(같은 크기), 바퀴). 선은 grandeur.py 와 같은 방식"""
    box, erase, op = SPEC[view]
    full = Image.open(os.path.join(BP, SRC)).convert('RGB')
    d = ImageDraw.Draw(full)
    for r, how in erase:
        if how == 'fill':
            px = np.array(full)[r[1]:r[3], max(0, r[0] - 6):r[0]].reshape(-1, 3)
            d.rectangle(r, fill=tuple(int(v) for v in np.median(px, 0)))
        else:
            d.rectangle(r, fill=(255, 255, 255))
    crop = full.crop(box)
    # 유리·후미등·바퀴 자리는 원본 크기에서 밝기 띠로 찾는다
    orig, red, lamp = gray(np.array(crop))
    blur = ndi.uniform_filter(orig.astype(np.float32), 3)
    fill = ndi.binary_opening(blur < FILL, structure=np.ones((5, 5), bool))
    car = ndi.binary_opening(ndi.binary_fill_holes(ndi.binary_closing(fill, iterations=2)) & (blur < 252), iterations=2)
    redm = ndi.median_filter(red.astype(np.uint8), 5).astype(bool)
    lampm = ndi.median_filter(lamp.astype(np.uint8), 5).astype(bool)
    mb = ndi.median_filter(blur, 5)
    band = np.where(lampm, 6, np.where(redm, 5, np.digitize(mb, CFG['bands']))) if CFG['red'] else np.where(redm, 5, np.digitize(mb, CFG['bands']))
    band = np.where(car, band, 9)
    glass = ndi.binary_opening((band == 3) & car, iterations=2)
    tail = ndi.binary_opening((lampm if CFG['red'] else redm) & car, iterations=1)
    wheels = find_wheels(band, car) if view == 'side' else []
    # 선: 2배로 키워 찾고 다듬는다
    big = crop.resize((crop.width * U, crop.height * U), Image.LANCZOS)
    rgb = np.array(big)
    sk = lines_of(rgb, view)
    # 차 둘레: 흰 바탕이 아닌 곳을 메운 모양을 가우스로 고르게 한 테두리(끊기지 않는 바깥선). 그 둘레 가까이의 원래 선은 뺀다
    a = rgb.astype(np.int16)
    ink = ((a.min(-1) < 238) | ((a.max(-1) - a.min(-1)) > 20))
    body = ndi.binary_fill_holes(ndi.binary_closing(np.pad(ink, 6), iterations=4))[6:-6, 6:-6]
    body = ndi.binary_opening(body, iterations=3)
    lab, n = ndi.label(body)
    if n > 1:
        sz = ndi.sum(body, lab, range(1, n + 1))
        body = np.isin(lab, [i + 1 for i, v in enumerate(sz) if v > sz.max() * 0.01])
    body = ndi.gaussian_filter(body.astype(np.float32), 3 * U) > 0.5
    rim = body & ~ndi.binary_erosion(body)
    near = ndi.binary_dilation(rim, iterations=CFG.get('near', EDGE_NEAR))
    sk = (sk & ~near & body) | rim
    for cx, cy, R in wheels:
        sk = wheel_art(sk, cx * U, cy * U, R * U, R * 0.72 * U)
    im = smooth_draw(sk)
    ys, xs = np.where(im < THR)
    bb = (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)
    up = lambda m: np.repeat(np.repeat(m, U, 0), U, 1)[bb[1]:bb[3], bb[0]:bb[2]]
    wh = [(cx * U - bb[0], cy * U - bb[1], R * U) for cx, cy, R in wheels]
    return Image.fromarray(im).crop(bb), up(car), up(glass), up(tail), wh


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


def trace_svg(im, out, thr, k):
    w, h = im.size
    big = im.resize((w * k, h * k), Image.LANCZOS)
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
    trace_svg(im, f'{OUT}/{NAME}-{v}', THR, K)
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
    _, car, glass, tail, _ = LOADED[v]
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
