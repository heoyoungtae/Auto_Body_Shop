"""손으로 짚은 선 자료(…-lines.txt) → 매끈한 베지어 선 → 그림. 카니발(minivan.py)과 같은 곡선 규칙(대표 2026-12-25 "후드와 범퍼, 그릴 등 경계선을 제대로 그려라").

자료 형식: [면 mx합|my합] 아래 한 줄 = 선 하나(지나는 점 x,y; ! 붙은 점은 꺾음). '~ ' = 고르게 휘는 줄, 'one ' = 대칭으로 뒤집지 않음, 'o x,y,r' = 동그라미.
'= ' = 주름선(한 판 안에서 꺾인 자리, 부위가 나뉘는 이음이 아님) → 경계선보다 가늘고 옅게 그린다(대표 2026-12-25 "경계가 아니라 꺾인 것을 선으로 나타낸 것은 경계선과 달라야").
mx합/my합 = 좌우/위아래 대칭(왼쪽·위쪽 절반만 적고 x' = 합 − x 로 뒤집음). 좌표는 원본에서 자른 네모 안 픽셀(픽셀 가운데 기준).
"""
import numpy as np
from scipy.interpolate import Akima1DInterpolator, splprep, splev

SLACK = 0.22  # 짚은 점에서 벗어나도 되는 폭(원본 px)
FOLD_W = 0.7    # 주름선 굵기 = 경계선 × 이 값(대표 2026-12-25 싼타페 DM 시안 확인)
FOLD_OP = 0.45  # 주름선 진하기(SVG stroke/fill-opacity). 앱 선 색 필터가 SourceAlpha 라 어두운 화면에서도 같은 비율로 옅다


class Fold(list):
    """주름선 한 줄(베지어 조각 목록). 보통 선은 list"""


def split(paths):
    """선 목록 → (경계선, 주름선)"""
    return [p for p in paths if not isinstance(p, Fold)], [p for p in paths if isinstance(p, Fold)]


def fold_prefix(ln):
    """줄 앞 '= ' → (주름선인가, 나머지 줄)"""
    return (True, ln[2:].lstrip()) if ln.startswith('= ') else (False, ln)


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


def read(path):
    """[면 mx합|my합] 단위로 → {면: [베지어 선]}"""
    out, v, m = {}, None, None
    for ln in open(path, encoding='utf-8'):
        ln = ln.split('#')[0].strip()
        if not ln:
            continue
        if ln[0] == '[':
            q = ln[1:-1].split()
            v = q[0]
            m = (0 if q[1][:2] == 'mx' else 1, float(q[1][2:])) if len(q) > 1 else None
            out.setdefault(v, [])
            continue
        one = soft = fold = False
        while True:
            if ln.startswith('= '):
                fold, ln = True, ln[2:]
            elif ln.startswith('one '):
                one, ln = True, ln[4:]
            elif ln.startswith('~ '):
                soft, ln = True, ln[2:]
            else:
                break
        ax = None if one else m
        if ln.startswith('o '):
            path = circle(*map(float, ln[2:].split(',')))
        else:
            path, cur = [], []
            for t in ln.split():
                cur.append(tuple(map(float, t.rstrip('!').split(','))))
                if t.endswith('!') and len(cur) > 1:
                    path += beziers(cur, ax, soft)
                    cur = cur[-1:]
            if len(cur) > 1:
                path += beziers(cur, ax, soft)
        kind = Fold if fold else list
        out[v].append(kind(path))
        if ax:
            i, c = ax
            out[v].append(kind([tuple(np.array([c - z[0], z[1]] if i == 0 else [z[0], c - z[1]]) for z in seg) for seg in path]))
    return out

def raster(paths, w, h, U, width=1.0, val=60):
    """베지어 선 → U배 회색 그림(안티앨리어싱). 좌표는 픽셀 가운데 기준"""
    import cv2
    im = np.full((h * U, w * U), 255, np.uint8)
    t = np.linspace(0, 1, 24)[:, None]
    for path in paths:
        pts = []
        for a, b, c, d in path:
            z = (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * d
            pts += list(z)
        p = (np.array(pts) + 0.5) * U
        cv2.polylines(im, [np.round(p * 16).astype(np.int32).reshape(-1, 1, 2)], False, val, max(1, int(round(width * U))), cv2.LINE_AA, shift=4)
    return im
