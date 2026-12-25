"""손으로 짚은 선 자료(…-lines.txt) → 매끈한 곡선 SVG·실루엣. 카니발(minivan.py)과 같은 방법·같은 자료 형식(대표 2026-12-25 "원본으로 다시 선화하라", "후드와 범퍼, 그릴 등 경계선을 제대로 그려라").

자료 형식(minivan-lines.txt 와 같음):
  [면] 또는 [면 mx=합] / [면 my=합]  — 좌우/위아래 대칭이면 절반만 적고 뒤집는다(one 으로 시작한 줄은 대칭 안 함)
  x,y x,y ...   한 줄 = 선 하나. 점을 지나는 매끈한 곡선, ! 붙은 점에서 꺾음
  ~ ...         완만하게 휘는 줄(고르게 편 스플라인)
  = ...         주름선(한 판 안에서 꺾인 자리) — 경계선보다 가늘고 옅게(traced_lines.FOLD_W·FOLD_OP). 맨 앞에 붙인다(= one ~ …)
  o x,y,r       동그라미
  wheel cx,cy,R,r,살 수,두 줄 살 사이 각도   — 바퀴(타이어·휠 테·안쪽 테·허브·살)
좌표 = 면마다 원본에서 자른 네모 안 픽셀.
"""
import numpy as np
from scipy.interpolate import Akima1DInterpolator, splprep, splev
import os as _os, sys as _sys
_sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
from traced_lines import Fold, split, fold_prefix, FOLD_W, FOLD_OP  # noqa: E402

SLACK = float(__import__("os").environ.get("SLACK", 0.22))  # 짚은 점에서 벗어나도 되는 폭(원본 px)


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


def wheel(cx, cy, R, r, n=10, twin=0.0):
    out = [circle(cx, cy, z) for z in (R, r, r * 0.88, r * 0.24)]
    for k in range(int(n)):
        a0 = 2 * np.pi * k / n - np.pi / 2
        for a in ((a0 - np.radians(twin) / 2, a0 + np.radians(twin) / 2) if twin else (a0,)):
            out.append(beziers([(cx + np.cos(a) * r * 0.3, cy + np.sin(a) * r * 0.3), (cx + np.cos(a) * r * 0.88, cy + np.sin(a) * r * 0.88)]))
    return out


def parse(path):
    """자료 → {면: [선(베지어 조각 목록)]}"""
    out, v, m = {}, None, None
    for ln in open(path, encoding='utf-8'):
        ln = ln.split('#')[0].strip()
        if not ln:
            continue
        if ln[0] == '[':
            q = ln[1:-1].split()
            v = q[0]
            m = (0 if q[1][:2] == 'mx' else 1, float(q[1][3:])) if len(q) > 1 else None
            out[v] = []
            continue
        if ln.startswith('wheel '):
            out[v] += wheel(*map(float, ln[6:].split(',')))
            continue
        fold, ln = fold_prefix(ln)
        one = ln.startswith('one ')
        ax = None if one else m
        ln = ln[4:] if one else ln
        soft = ln.startswith('~ ')
        ln = ln[2:] if soft else ln
        if ln.startswith('o '):
            p = circle(*map(float, ln[2:].split(',')))
        else:
            p, cur = [], []
            for t in ln.split():
                cur.append(tuple(map(float, t.rstrip('!').split(','))))
                if t.endswith('!') and len(cur) > 1:
                    p += beziers(cur, ax, soft)
                    cur = cur[-1:]
            if len(cur) > 1:
                p += beziers(cur, ax, soft)
        if not p:
            continue
        kind = Fold if fold else list
        out[v].append(kind(p))
        if ax:
            i, c = ax
            out[v].append(kind([tuple(np.array([c - z[0], z[1]] if i == 0 else [z[0], c - z[1]]) for z in seg) for seg in p]))
    return out


def svg(paths, bb, K, width, out):
    """bb = (x0, y0, x1, y1) 면 자른 네모 안 픽셀. viewBox = bb 크기 × K"""
    x0, y0, x1, y1 = bb

    def f(p):
        return ' '.join(f'{(z + 0.5 - o) * K:.1f}'.removesuffix('.0') for z, o in zip(p, (x0, y0)))
    def d(ps):
        return '\n'.join('M' + f(p[0][0]) + ''.join('C' + ' '.join(f(z) for z in seg[1:]) for seg in p) + ('Z' if np.allclose(p[0][0], p[-1][3]) else '') for p in ps)
    edge, fold = split(paths)
    open(out, 'w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {(x1 - x0) * K} {(y1 - y0) * K}" preserveAspectRatio="none">\n'
                         f'<path fill="none" stroke="#000" stroke-width="{width * K:.2f}" stroke-linecap="round" stroke-linejoin="round" d="' + d(edge) + '"/>\n'
                         + (f'<path data-fold="1" fill="none" stroke="#000" stroke-opacity="{FOLD_OP}" stroke-width="{width * K * FOLD_W:.2f}" stroke-linecap="round" stroke-linejoin="round" d="' + d(fold) + '"/>\n' if fold else '')
                         + '</svg>\n')


def raster(paths, size, q=1, width=1.0):
    """선을 그림으로(uint8, 0=선 255=바탕), 크기 size=(w, h) × q"""
    from PIL import Image, ImageDraw
    im = Image.new('L', (size[0] * q, size[1] * q), 255)
    dr = ImageDraw.Draw(im)
    t = np.linspace(0, 1, 12)[:, None]
    for p in paths:
        for a, b, c, d in p:
            z = (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * d
            dr.line([((x + 0.5) * q, (y + 0.5) * q) for x, y in z], fill=0, width=max(1, int(round(width * q))))
    return np.array(im)
