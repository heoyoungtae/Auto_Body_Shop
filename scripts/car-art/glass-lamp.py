"""차 그림 유리·전조등·후미등 자리(차 색으로 칠하지 않을 곳)를 만든다.

  node scripts/car-art/rast.cjs /tmp/car-png
  python3 -I scripts/car-art/glass-lamp.py /tmp/car-png src/modules/repair/car-art-mask.ts
  python3 -I scripts/car-art/glass-lamp.py /tmp/car-png --label OUT   # 구역 번호 그림(번호 고르기용)

선화 안 흰 구역(연결 성분)을 번호로 고르거나 다각형으로 감싼 뒤, 선 굵기만큼 메우고 속을 채워 외곽선으로 바꾼다.
"""
import json, os, sys
import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
K = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))


def labels(g):
    return cv2.connectedComponentsWithStats((g > 200).astype(np.uint8), 4)


def mirror_c(g):
    b = (g < 128).astype(np.uint8)
    W = g.shape[1]
    best = (-1, W)
    for c2 in range(W - 60, W + 60):
        lo, hi = max(0, c2 - W + 1), min(W - 1, c2)
        if hi <= lo:
            continue
        s = int((b[:, lo:hi + 1] & b[:, c2 - hi:c2 - lo + 1][:, ::-1]).sum())
        if s > best[0]:
            best = (s, c2)
    return best[1]


def fill(m):
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, K)
    cs, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    out = np.zeros_like(m)
    cv2.drawContours(out, cs, -1, 1, -1)
    return out


def from_ids(lab, ids):
    m = np.isin(lab, ids).astype(np.uint8)
    return fill(m)


def from_poly(lab, poly):
    H, W = lab.shape
    pm = np.zeros((H, W), np.uint8)
    cv2.fillPoly(pm, [np.array(poly, np.int32)], 1)
    m = np.zeros((H, W), np.uint8)
    for i in np.unique(lab[pm > 0]):
        if i == 0:
            continue
        cm = lab == i
        if (pm[cm] > 0).mean() >= 0.7:
            m[cm] = 1
    return fill(m) & cv2.dilate(pm, K)


def mask(lab, spec, c2):
    m = np.zeros(lab.shape, np.uint8)
    ids = [x for x in spec if isinstance(x, int)]
    polys = [x for x in spec if not isinstance(x, int)]
    if ids:
        m |= from_ids(lab, ids)
    for p in polys:
        m |= from_poly(lab, p)
        if c2 is not None:
            m |= from_poly(lab, [[c2 - x, y] for x, y in p])
    return m


def outline(g):
    """선화 바깥(그림 가장자리에서 흰 칸으로 이어지는 곳)을 뺀 차 전체 모양. 부위 구역 사이 빈틈을 차 색으로 메울 때 쓴다"""
    white = (g > 200).astype(np.uint8)
    H, W = g.shape
    pad = np.pad(white, 1, constant_values=1)
    ff = pad.copy()
    mask = np.zeros((H + 4, W + 4), np.uint8)
    cv2.floodFill(ff, mask, (0, 0), 2)
    inside = (ff[1:-1, 1:-1] != 2).astype(np.uint8)
    inside = cv2.morphologyEx(inside, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    n, lab, st, _ = cv2.connectedComponentsWithStats(inside, 8)
    keep = np.zeros_like(inside)
    for i in range(1, n):
        if st[i][4] >= g.size * 0.01:
            keep[lab == i] = 1
    return keep


def tires(body):
    """앞·뒷모습 타이어: 차 모양 아래쪽에서 좌우로 갈라져 내려온 다리(폭이 좁은 덩어리) — 차 색으로 칠하지 않는다(대표 2026-12-16)"""
    H, W = body.shape
    t = np.zeros_like(body)
    for y in range(H - 1, int(H * 0.6), -1):
        xs = np.flatnonzero(np.diff(np.concatenate([[0], body[y], [0]])))
        runs = [(a, b) for a, b in zip(xs[::2], xs[1::2]) if b - a < W * 0.2]
        if len(runs) < 2:
            # 맨 아래 몇 줄은 한쪽 타이어만 닿을 수 있다(그림 끝이 기울어짐) → 다리를 찾기 전에는 건너뜀
            if t[y + 1 :].any():
                break
            continue
        for a, b in (runs[0], runs[-1]):
            t[y, a:b] = 1
    return cv2.morphologyEx(t, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))


def both(m, c2):
    """좌우 한쪽만 잡힌 타이어를 맞은편에도(앞·뒷모습은 좌우 대칭)"""
    H, W = m.shape
    f = np.zeros_like(m)
    for x in range(W):
        xx = c2 - x
        if 0 <= xx < W:
            f[:, xx] = m[:, x]
    return m | f


def path(m):
    cs, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    ds = []
    for c in cs:
        if cv2.contourArea(c) < 30:
            continue
        c = cv2.approxPolyDP(c, 0.8, True).reshape(-1, 2)
        ds.append("M" + "L".join(f"{x} {y}" for x, y in c) + "Z")
    return "".join(ds)


def main():
    src, dst = sys.argv[1], sys.argv[2]
    if dst == "--label":
        out = sys.argv[3]
        os.makedirs(out, exist_ok=True)
        for f in sorted(os.listdir(src)):
            g = cv2.imread(os.path.join(src, f), 0)
            n, lab, st, cen = labels(g)
            vis = cv2.cvtColor(g, cv2.COLOR_GRAY2BGR)
            for i in range(1, n):
                if st[i][4] < g.size * 0.0015:
                    continue
                vis[lab == i] = np.random.RandomState(i).randint(60, 230, 3)
                cv2.putText(vis, str(i), (int(cen[i][0]) - 10, int(cen[i][1]) + 8), 0, 0.8, (0, 0, 0), 2)
            cv2.imwrite(os.path.join(out, f), vis)
        return
    spec = json.load(open(os.path.join(HERE, "glass-lamp.json")))
    res = {}
    for name, s in spec.items():
        if name == "_":
            continue
        g = cv2.imread(os.path.join(src, name + ".png"), 0)
        _, lab, _, _ = labels(g)
        c2 = mirror_c(g) if s.get("mirror") else None
        H, W = g.shape
        body = outline(g)
        res[f"/car/{name}.svg"] = {"w": W, "h": H, "body": path(body), "tire": path(both(tires(body), mirror_c(g)) & body) if not name.endswith("-side") else "", **{k: path(mask(lab, s.get(k, []), c2)) for k in ("glass", "lamp", "tail")}}
    body = ",\n".join(f"  {json.dumps(k)}: {json.dumps(v, separators=(',', ':'))}" for k, v in res.items())
    with open(dst, "w") as fh:
        fh.write(
            "// 만든 파일: scripts/car-art/glass-lamp.py (glass-lamp.json). 손으로 고치지 말 것.\n"
            "// 차 그림을 차 색으로 칠할 때 유리·전조등·후미등 자리는 차 색을 빼고 원래 옅은 색으로 덮는다(대표 2026-12-16).\n"
            "// body=차 전체 모양(선화 바깥을 뺀 곳). 좌표는 선화 그림(public/car/*.svg) viewBox 기준.\n"
            "export type ArtMask = { w: number; h: number; /** 차 전체 모양(빈틈 메우기) */ body: string; /** 앞·뒷모습 타이어(차 색 빼고 타이어 색) */ tire: string; glass: string; lamp: string; tail: string };\n\n"
            f"export const ART_MASK: Record<string, ArtMask> = {{\n{body},\n}};\n"
        )


main()
