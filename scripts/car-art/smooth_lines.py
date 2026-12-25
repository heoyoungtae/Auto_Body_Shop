"""흐린 저해상도 도면에서 매끈한 선 그림을 뽑는다(엑센트·싼타페·그랜저 같이 대표가 올린 작은 그림용).

예전 방식(밝기 문턱 → 뼈대 → 3px 키움 → potrace)은 픽셀 계단·점선처럼 끊긴 선·두 줄 선이 그대로 남았다.
이 방식은 선을 '벡터 줄'로 바꾼 뒤 다듬어 다시 그린다:

  1. 원본을 U배로 부드럽게 늘린다(bicubic).
  2. 어두운 가는 선을 능선 필터(sato, black_ridges)로 찾는다 → 흐린 선도 굵기와 상관없이 가운데가 가장 진하다.
  3. 두 문턱(hysteresis)으로 고른다: 진한 곳에 이어진 옅은 곳까지 살려 점선처럼 끊기지 않게.
  4. 넓게 칠한 면의 경계(유리·타이어·램프)를 더한다(extra, 호출하는 쪽이 줌).
  5. 뼈대(1px)로 줄이고 줄 조각(skan)으로 나눈다. 짧은 가지·짧은 조각은 버린다.
  6. 끝점끼리 같은 방향으로 가까우면 잇는다(끊긴 선 메움).
  7. 줄마다 좌표를 가우스로 고르게 하고 같은 굵기로 다시 그린다(안티앨리어싱) → potrace 가 매끈한 곡선으로 바꾼다.

pip install scikit-image skan opencv-python-headless
"""
import cv2
import numpy as np
from scipy import ndimage as ndi
from skimage.filters import apply_hysteresis_threshold, sato
from skimage.morphology import remove_small_holes, skeletonize


def ridge(L, U, allow=None, sigmas=(1.0, 1.6), lo=0.08, hi=0.2):
    """밝기 L(원본 크기) → U배 크기의 선 자리(bool). sigmas 는 원본 픽셀 단위 선 반폭.
    allow(원본 크기 bool): 선을 찾을 곳. 세기는 이 안에서 맞춘다(타이어처럼 진한 곳 때문에 옅은 선이 묻히지 않게)"""
    h, w = L.shape
    Lu = cv2.resize(L.astype(np.float32), (w * U, h * U), interpolation=cv2.INTER_CUBIC)
    r = sato(Lu, sigmas=[s * U for s in sigmas], black_ridges=True)
    if allow is not None:
        au = cv2.resize(allow.astype(np.uint8), (w * U, h * U), interpolation=cv2.INTER_NEAREST).astype(bool)
        r = np.where(au, r, 0)
    r = r / (np.percentile(r[r > 0], 99) + 1e-6) if (r > 0).any() else r
    return apply_hysteresis_threshold(r, lo, hi)


def ridge_nms(L, U, clip=200, lo=1.5, hi=4.0, sigmas=(0.8, 1.2), allow=None):
    """원본대로 선화(그랜저와 같은 방법, 대표 2026-12-25 "원본으로 다시 선화하라. 생략된 선이 많네"):
    밝기 L(원본 크기) → U배 크기의 선 가운데 줄(bool).
    1) 밝기 아래 끝을 clip 으로 자름 → 타이어·필러 같은 진한 면이 옅은 선을 묻지 않게(0 이면 안 자름)
    2) 능선 필터(sato, 어두운 줄, 원본 px 반폭 sigmas)
    3) 선 가로 방향으로 양옆보다 센 곳만(가는 비최대 억제) → 나란한 두 줄이 붙어 사다리가 되지 않음(메우기 없음)
    4) 두 문턱(높은 곳에 이어진 낮은 곳까지 살림). allow(원본 크기): 선을 찾을 곳"""
    from skimage.feature import hessian_matrix
    h, w = L.shape
    Lu = cv2.resize(L.astype(np.float32), (w * U, h * U), interpolation=cv2.INTER_CUBIC)
    Ln = np.clip(Lu, clip, 255) if clip else Lu
    r = sato(Ln, sigmas=[s * U for s in sigmas], black_ridges=True).astype(np.float32)
    if allow is not None:
        r[~cv2.resize(allow.astype(np.uint8), (w * U, h * U), interpolation=cv2.INTER_NEAREST).astype(bool)] = 0
    Hrr, Hrc, Hcc = hessian_matrix(r, sigma=0.75 * U, order='rc', use_gaussian_derivatives=False)
    l2 = (Hrr + Hcc - np.sqrt((Hrr - Hcc) ** 2 + 4 * Hrc ** 2)) / 2
    vy, vx = Hrc, l2 - Hrr
    n = np.hypot(vy, vx) + 1e-9
    vy, vx = (vy / n).astype(np.float32), (vx / n).astype(np.float32)
    yy, xx = np.mgrid[:r.shape[0], :r.shape[1]].astype(np.float32)
    a1 = cv2.remap(r, xx + vx, yy + vy, cv2.INTER_LINEAR)
    a2 = cv2.remap(r, xx - vx, yy - vy, cv2.INTER_LINEAR)
    return apply_hysteresis_threshold(np.where((r >= a1) & (r >= a2), r, 0), lo, hi)


def blackhat_lines(L, U, lo=5, hi=12, size=15, allow=None):
    """선과 바탕 대비가 작은 색 그림(빨간 세단·갈색 그랜저 HG)용: 둘레보다 어두운 정도(black-hat) 두 문턱 → 살짝 메워 가운데 줄.
    size 는 U배 그림 픽셀(그랜저 HG 와 같은 값)"""
    from skimage.morphology import closing, disk
    h, w = L.shape
    Lu = ndi.gaussian_filter(cv2.resize(L.astype(np.float32), (w * U, h * U), interpolation=cv2.INTER_CUBIC), 1.0)
    bh = ndi.grey_closing(Lu, size=(size, size)) - Lu
    if allow is not None:
        bh[~cv2.resize(allow.astype(np.uint8), (w * U, h * U), interpolation=cv2.INTER_NEAREST).astype(bool)] = 0
    return skeletonize(closing(apply_hysteresis_threshold(bh, lo, hi), disk(2)))


def ridge_edges(edge, U):
    """칠한 면 경계(원본 크기 bool) → U배 크기. 선형으로 늘려 계단을 줄인다"""
    h, w = edge.shape
    e = cv2.resize(ndi.uniform_filter(edge.astype(np.float32), 3), (w * U, h * U), interpolation=cv2.INTER_LINEAR)
    return e > 0.25


def _paths(skel):
    """뼈대 → [(좌표 (y,x) 배열, 앞 끝이 빈 끝?, 뒤 끝이 빈 끝?)]"""
    from skan import Skeleton
    if not skel.any():
        return []
    sk = Skeleton(skel)
    nb = ndi.convolve(skel.astype(np.uint8), np.ones((3, 3), np.uint8), mode='constant') - 1
    res = []
    for i in range(sk.n_paths):
        p = sk.path_coordinates(i).astype(np.float32)
        a, b = p[0].astype(int), p[-1].astype(int)
        res.append((p, nb[a[0], a[1]] <= 1, nb[b[0], b[1]] <= 1))
    return res


def _dir(p, at_end, n=8):
    q = p[::-1] if at_end else p
    k = min(n, len(q) - 1)
    v = q[0] - q[k]
    d = np.hypot(*v)
    return v / d if d else v


def clean(mask, U, hole=30, close=1.0, min_spur=12, min_len=14, gap=16, gap_angle=30, sigma=5.0, sigma_max=14.0, width=1.1, speck=0, ring=0, ease=False):
    """선 자리(bool, U배) → 다듬어 다시 그린 선(uint8, 0=선 255=바탕). 길이·폭·구멍 값은 원본 픽셀 단위.
    close: 이 거리 안의 나란한 두 줄은 한 줄로 붙임. hole: 이보다 작은 구멍은 메움(두 줄 선이 뼈대에서 사다리·거품 모양이 되지 않게)"""
    if close:
        r = max(1, int(round(close * U)))
        mask = cv2.morphologyEx(mask.astype(np.uint8), cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))).astype(bool)
    if hole:
        mask = remove_small_holes(mask, max_size=hole * U * U)
    skel = skeletonize(mask)
    if speck:
        # 작은 외톨이 덩어리(가로·세로 모두 speck 원본 px 미만: 유리 반사·잡티 고리)만 버림
        lab, n = ndi.label(skel, structure=np.ones((3, 3)))
        for i, s_ in enumerate(ndi.find_objects(lab)):
            if max(s_[0].stop - s_[0].start, s_[1].stop - s_[1].start) < speck * U:
                skel[s_][lab[s_] == i + 1] = False
    # 짧은 가지(한쪽 끝이 빈 끝인 짧은 줄) 버리기를 두 번(가지를 떼면 새 가지가 드러남), 짧은 외톨이 줄 버림
    for _ in range(2):
        keep = []
        for p, ea, eb in _paths(skel):
            ln = np.hypot(*np.diff(p, axis=0).T).sum() / U
            if ea and eb and ln < min_len:
                continue
            if (ea or eb) and not (ea and eb) and ln < min_spur:
                continue
            if ring and len(p) > 2 and np.hypot(*(p[0] - p[-1])) < 1.5 and ln < ring:
                continue  # 작은 고리(잡티 점)
            keep.append([p, ea, eb])
        skel = np.zeros_like(skel)
        for p, _, _ in keep:
            q = p.astype(int)
            skel[q[:, 0], q[:, 1]] = True
        skel = skeletonize(skel)
    # 끊긴 선 잇기: 빈 끝 둘이 gap 안이고, 서로를 향해 뻗으면 곧은 줄로 이음
    ends = []
    for i, (p, ea, eb) in enumerate(keep):
        if ea:
            ends.append((i, False, p[0], _dir(p, False)))
        if eb:
            ends.append((i, True, p[-1], _dir(p, True)))
    used, bridges = set(), []
    cos = np.cos(np.radians(gap_angle))
    for a in range(len(ends)):
        if a in used:
            continue
        best = None
        for b in range(len(ends)):
            if b == a or b in used or ends[b][0] == ends[a][0]:
                continue
            v = ends[b][2] - ends[a][2]
            d = np.hypot(*v)
            if d == 0 or d > gap * U:
                continue
            u = v / d
            if u @ ends[a][3] >= cos and -u @ ends[b][3] >= cos and (best is None or d < best[0]):
                best = (d, b)
        if best:
            used |= {a, best[1]}
            bridges.append(np.array([ends[a][2], ends[best[1]][2]], np.float32))
    h, w = mask.shape
    out = np.full((h, w), 255, np.uint8)
    th = max(1, int(round(width * U)))
    for p, _, _ in keep:
        q = p
        if len(p) > 5:
            # 긴 줄일수록 더 고르게(긴 선의 큰 울퉁불퉁함까지 펴기), 짧은 줄은 모양 유지
            s = float(np.clip(len(p) / 6, sigma * U, sigma_max * U))
            if np.abs(p[0] - p[-1]).max() <= 1.5:
                # 닫힌 고리(주유구 뚜껑 등): 한 바퀴 이어서 고르게
                q = np.stack([ndi.gaussian_filter1d(p[:, 0], s, mode='wrap'), ndi.gaussian_filter1d(p[:, 1], s, mode='wrap')], 1)
            else:
                q = np.stack([ndi.gaussian_filter1d(p[:, 0], s, mode='nearest'), ndi.gaussian_filter1d(p[:, 1], s, mode='nearest')], 1)
                if ease:
                    # 끝 2σ 는 원래 끝으로 서서히 되돌림(그랜저와 같음)
                    m = min(len(p) // 2, int(s * 2))
                    if m > 0:
                        wgt = np.linspace(1, 0, m)[:, None]
                        q[:m] = wgt * p[:m] + (1 - wgt) * q[:m]
                        q[-m:] = wgt[::-1] * p[-m:] + (1 - wgt[::-1]) * q[-m:]
                q[0], q[-1] = p[0], p[-1]  # 끝은 그대로(이음매가 벌어지지 않게)
        pts = np.round(q[:, ::-1] * 16).astype(np.int32).reshape(-1, 1, 2)
        cv2.polylines(out, [pts], False, 0, th, cv2.LINE_AA, shift=4)
    for b in bridges:
        pts = np.round(b[:, ::-1] * 16).astype(np.int32).reshape(-1, 1, 2)
        cv2.polylines(out, [pts], False, 0, th, cv2.LINE_AA, shift=4)
    return out


def draw_wheels(hi, wheels, U, width=1.1, spokes=10, twin=0.0):
    """옆모습 바퀴를 둥근 선으로 새로 그린다(흐린 원본의 타이어·휠 무늬는 줄로 뽑으면 찌그러진다).
    wheels: [(cx, cy, R, r)] 원본 픽셀(hi 의 왼쪽 위 기준) — R 타이어 바깥, r 휠 테.
    그 안의 예전 선은 지우고 타이어 원·휠 테·안쪽 테·허브·살을 같은 굵기로 그린다.
    twin: 살을 두 줄 한 쌍으로(사이 각도, 도). 0 이면 한 줄"""
    th = max(1, int(round(width * U)))
    sh = 16

    def P(x, y):
        return (int(round(x * U * sh)), int(round(y * U * sh)))

    def circ(cx, cy, rad):
        cv2.circle(hi, P(cx, cy), int(round(rad * U * sh)), 0, th, cv2.LINE_AA, shift=4)
    for cx, cy, R, r in wheels:
        cv2.circle(hi, P(cx, cy), int(round((R + 4) * U * sh)), 255, -1, cv2.LINE_AA, shift=4)
        circ(cx, cy, R)
        circ(cx, cy, r)
        circ(cx, cy, r * 0.88)
        circ(cx, cy, r * 0.24)
        for k in range(spokes):
            a0 = 2 * np.pi * k / spokes - np.pi / 2
            for a in ((a0 - np.radians(twin) / 2, a0 + np.radians(twin) / 2) if twin else (a0,)):
                cv2.line(hi, P(cx + np.cos(a) * r * 0.3, cy + np.sin(a) * r * 0.3), P(cx + np.cos(a) * r * 0.88, cy + np.sin(a) * r * 0.88), 0, th, cv2.LINE_AA, shift=4)
    return hi

