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


def from_ids(lab, ids, holes=False):
    m = np.isin(lab, ids).astype(np.uint8)
    out = fill(m)
    if holes:
        # 고리 모양 칸(은색 테·검은 판) 안의 다른 칸은 비워 둔다 — 다 채우면 안쪽 그릴 살·검은 구멍이 덮인다(쏘나타 LF 그릴·캐스퍼 앞판, 2026-12-26). 선 틈 같은 작은 조각만 채움
        n, cl, st, _ = cv2.connectedComponentsWithStats(((out > 0) & (m == 0) & (lab > 1)).astype(np.uint8), 4)
        for i in range(1, n):
            if st[i][4] >= 150:
                out[cl == i] = 0
    return out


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


def mask(lab, spec, c2, holes=False, raw=True):
    m = np.zeros(lab.shape, np.uint8)
    ids = [x for x in spec if isinstance(x, int)]
    raws = [x["raw"] for x in spec if isinstance(x, dict)] if raw else []
    polys = [x for x in spec if isinstance(x, list)]
    if ids:
        m |= from_ids(lab, ids, holes)
    for p in raws:
        # {"raw": 다각형}: 선이 끊겨 유리가 도어와 한 구역으로 이어진 그림(엑센트 해치백 뒷도어 유리) — 다각형 그대로 칠한다
        cv2.fillPoly(m, [np.array(p, np.int32)], 1)
    for p in polys:
        m |= from_poly(lab, p)
        if c2 is not None:
            m |= from_poly(lab, [[c2 - x, y] for x, y in p])
    return m


def raw_of(lab, spec):
    """은색·검정 칠의 {"raw": 다각형}은 넓히지 않고 그대로(아이오닉 5 뒤 'IONIQ 5' 글자, 대표 2026-12-29 — 넓히면 O·Q 구멍과 N 사선이 메워짐)"""
    m = np.zeros(lab.shape, np.uint8)
    for x in spec:
        if isinstance(x, dict):
            cv2.fillPoly(m, [np.array(x["raw"], np.int32)], 1)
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
        if st[i][4] >= g.size * 0.005:  # 레이 앞 모습 미러(0.85%)처럼 몸통과 떨어진 큰 조각도 넣는다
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


def legs(g, body):
    """앞·뒷모습 타이어(선화로 찾기): 범퍼 아래로 내려온 좌우 덩어리의 선을 감싼 모양.
    타이어 속이 흰 칸으로 열려 있거나(아래가 트임) 접지면 줄무늬만 있는 그림은 차 모양(body)에 안 들어가
    어두운 화면에서 바탕색(검게)으로 보였다(대표 2026-12-16 "아직도 타이어?") → 선으로 직접 찾는다"""
    H, W = g.shape
    t = np.zeros_like(body)
    ink = (g < 160).astype(np.uint8)
    rows = np.flatnonzero(ink.any(1))
    if not len(rows):
        return t
    yb = rows[-1]
    foot = ink[yb - max(6, H // 40) : yb + 1]  # 맨 아래 줄들: 타이어 접지면만 있다
    _, fx = np.nonzero(foot)
    for side in (fx[fx < W / 2], fx[fx >= W / 2]):
        if len(side) < 4:
            continue
        x0, x1 = int(side.min()), int(side.max())
        lw = x1 - x0 + 1
        if lw > W * 0.3:
            continue
        # 위로 올라가며 타이어 안쪽 옆(차 가운데 쪽)이 차 모양으로 막히는 줄 = 범퍼 아래 끝
        inner = slice(x1 + 1, min(W, x1 + 1 + lw // 2)) if x0 < W / 2 else slice(max(0, x0 - lw // 2), x0)
        y = yb
        while y > H * 0.5 and body[y, inner].mean() < 0.8:
            y -= 1
        ys, xs = np.nonzero(ink[y : yb + 1, x0 : x1 + 1])
        if len(xs) < 4:
            continue
        pts = np.stack([xs + x0, ys + y], 1).astype(np.int32)
        cv2.fillPoly(t, [cv2.convexHull(pts)], 1)
    return t


def both(m, c2):
    """좌우 한쪽만 잡힌 타이어를 맞은편에도(앞·뒷모습은 좌우 대칭)"""
    H, W = m.shape
    f = np.zeros_like(m)
    for x in range(W):
        xx = c2 - x
        if 0 <= xx < W:
            f[:, xx] = m[:, x]
    return m | f


def well_of(g, cx, cy, R, lim=1.7):
    """옆모습 바퀴집(타이어와 휠 아치 사이 틈 = 펜더 안쪽 라이너): 타이어 위쪽 반원을 1도마다 바깥으로 훑어
    타이어 바깥선 → 틈 → 처음 만나는 선(휠 아치)까지. 짙은 회색으로 따로 칠한다(대표 2026-12-25 '펜더 부위로, 짙은 회색')"""
    from scipy.ndimage import median_filter, grey_closing
    H, W = g.shape
    ink = g < 170
    angs = np.deg2rad(np.arange(155, 385.5, 1.0))  # 위쪽 반원 + 양옆 25도 아래(아치가 문턱·범퍼 끝까지 내려옴)
    ds = []
    for a in angs:
        dx, dy = np.cos(a), np.sin(a)
        st, hit, w0, first = 0, 0, 0, 0
        for rr in np.arange(R - 3, R * lim, 0.5):
            x, y = int(round(cx + dx * rr)), int(round(cy + dy * rr))
            if not (0 <= x < W and 0 <= y < H):
                break
            k = ink[y, x]
            if st == 0 and k:
                st = 1  # 타이어 바깥선
            elif st == 1 and not k:
                st, w0 = 2, rr  # 틈 시작
            elif st == 2 and k:
                if rr - w0 < R * 0.05:
                    first = first or rr  # 좁은 틈: 타이어 접지면 줄무늬(지프·픽업)일 수도, 아치가 타이어에 붙은 차(그랜저)일 수도
                    st = 1
                    continue
                hit = rr  # 휠 아치
                break
            elif st == 0 and rr > R + 3:
                st, w0 = 2, R
        ds.append(hit or first)  # 더 바깥에 아치가 없으면 처음 좁은 틈이 아치
    ds = median_filter(np.array(ds, float), 7, mode="nearest")
    nz = ds[ds > R]
    if len(nz) > 10:
        med = np.median(nz)
        ds = np.minimum(ds, med * 1.06)  # 주유구 등 튀어나온 곳
    ds = grey_closing(ds, size=41, mode="nearest")  # 사이 선(펜더 플레어 줄)에 걸려 빠진 곳
    m = np.zeros(g.shape, np.uint8)
    pts = [(cx + np.cos(a) * max(d, R), cy + np.sin(a) * max(d, R)) for a, d in zip(angs, ds)]
    cv2.fillPoly(m, [np.array(pts + [(cx, cy)], np.int32)], 1)
    cv2.circle(m, (cx, cy), R, 0, -1)
    return m


def glass_path(lab, s, c2, grow=lambda m: m):
    """유리 안에 든 은색 칸(뒷유리 엠블럼)은 유리에서 뚫어 은색이 보이게(대표 2026-12-26 투싼 뒷유리)"""
    g = grow(mask(lab, s.get("glass", []), c2))
    # 바퀴집 색 {"raw": 다각형}(유리 가장자리 음영 띠, 대표 2026-12-31 GV70 "몰딩을 따라 유리쪽에 음영") — 유리를 뚫어 밑의 짙은 회색이 보이게
    g = g & (1 - raw_of(lab, s.get("well", [])))
    ch = [x for x in s.get("chrome", []) if isinstance(x, int)]
    if not ch:
        return path(g)
    hole = cv2.dilate(np.isin(lab, ch).astype(np.uint8), np.ones((3, 3), np.uint8))
    return path(g & (1 - hole), holes=True)


def path(m, holes=False):
    # holes=True: 안쪽 구멍도 그림(유리 안 은색 엠블럼, 고리 모양 은색 테·검은 판 안쪽 등, 2026-12-26) — 구멍은 바깥선과 반대 방향이라 기본 채우기 규칙(nonzero)으로 비어 보인다
    cs, hier = cv2.findContours(m, cv2.RETR_CCOMP if holes else cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    ds = []
    for k, c in enumerate(cs):
        if cv2.contourArea(c) < 30:
            continue
        c = cv2.approxPolyDP(c, 0.8, True).reshape(-1, 2)
        if holes:
            inner = hier[0][k][3] >= 0
            area2 = float(np.sum(c[:, 0] * np.roll(c[:, 1], -1) - np.roll(c[:, 0], -1) * c[:, 1]))
            if (area2 > 0) == inner:
                c = c[::-1]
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
        tire = np.zeros_like(body)
        rim = np.zeros_like(body)
        for cx, cy, R, r in s.get("wheels", []):
            # 옆모습 바퀴: 선화의 타이어 원·휠 원에 맞춘 원(부위 구역의 바퀴 원은 대략이라 타이어 밖으로 넘치거나 모자랐다, 대표 2026-12-16)
            cv2.circle(tire, (cx, cy), R, 1, -1)
            cv2.circle(rim, (cx, cy), r, 1, -1)
        for sp in s.get("spare", []):
            # 뒷문에 단 스페어 타이어(지프, 2026-12-19): [cx,cy,R,r] 은 뒷모습 원(타이어·휠), 다각형은 옆에서 본 타이어
            if len(sp) == 4 and all(isinstance(x, int) for x in sp):
                cv2.circle(tire, (sp[0], sp[1]), sp[2], 1, -1)
                cv2.circle(rim, (sp[0], sp[1]), sp[3], 1, -1)
            else:
                tire |= from_poly(lab, sp) | cv2.fillPoly(np.zeros_like(tire), [np.array(sp, np.int32)], 1)
        well = np.zeros_like(tire)
        if name.endswith("-side"):
            for cx, cy, R, r in s.get("wheels", []):
                if "well" in s:
                    # 바퀴집 칸을 그림 구역 번호로 정함(대표 2026-12-25 '바퀴 윗쪽…가니시와 차체가 뒤범벅'):
                    # 아치 선이 두 겹인 차는 자동으로 훑으면 칸이 들쭉날쭉 섞였다. 칸 하나는 통째로 바퀴집이거나 차체다.
                    ring = np.zeros_like(tire)
                    cv2.circle(ring, (cx, cy), int(R * 1.7), 1, -1)
                    wi = cv2.dilate(np.isin(lab, [x for x in s["well"] if isinstance(x, int)]).astype(np.uint8), np.ones((5, 5), np.uint8)) & ring
                    wi = cv2.morphologyEx(wi, cv2.MORPH_CLOSE, K) | (fill(wi) & cv2.dilate(tire, K))
                else:
                    wi = well_of(g, cx, cy, R)
                # 아치 아래 양옆(타이어와 범퍼·문턱 끝 사이가 그림 바깥으로 열린 곳): 차체 아래선 위쪽까지 메움
                yy, xx = np.mgrid[:H, :W]
                ring = ((xx - cx) ** 2 + (yy - cy) ** 2 <= (R * 1.4) ** 2) & (np.abs(xx - cx) <= R * 1.4)
                ys = [np.flatnonzero(body[:, x]).max() for x in (cx - int(R * 1.3), cx + int(R * 1.3)) if 0 <= x < W and body[:, x].any()]
                lo = np.zeros_like(tire)
                lo[: (min(ys) if ys else cy)] = 1
                cand = (ring & (body == 0) & (lo > 0)).astype(np.uint8)
                n, lab2 = cv2.connectedComponents(cand, connectivity=4)
                near = cv2.dilate(tire, np.ones((7, 7), np.uint8)) > 0
                for i in set(np.unique(lab2[near & (cand > 0)])) - {0}:
                    wi[lab2 == i] = 1  # 타이어에 맞닿은 조각만(범퍼 앞 허공은 빼고)
                well |= wi & lo  # 차체 아래선 아래(땅)는 빼고
                if "well" in s:
                    well |= cv2.dilate(np.isin(lab, [x for x in s["well"] if isinstance(x, int)]).astype(np.uint8), np.ones((5, 5), np.uint8)) & body  # 정한 칸은 아래 끝까지 통째로
            well &= 1 - tire
        body = body | tire | well
        if not name.endswith(("-side", "-top")):  # 위에서 본 모습은 타이어 없음(유리만, 대표 2026-12-27 "위에서 본 모습의 유리가 안 맞네")
            tire = both((tires(body) & body) | legs(g, body), mirror_c(g)) | tire
            body = body | tire
            if "well" in s:
                # 앞·뒷모습 타이어 위 칸(바퀴집·검은 아치 플레어, 운영 사진 대표 2026-12-26): 짙은 회색, 타이어는 그 위에
                well = (cv2.dilate(np.isin(lab, [x for x in s["well"] if isinstance(x, int)]).astype(np.uint8), np.ones((5, 5), np.uint8)) & body) & (1 - tire)
        # 칠은 선 굵기 반만큼 넓혀 차 모양 안으로 자른다(대표 2026-12-26 "경계 벗어나 번짐"): 칸은 선 안쪽에서 끝나
        # 차 바깥 테두리·선 가장자리에 차 색이 가는 줄로 비쳐 보였다. 넓힌 만큼은 선 밑이라 옆 칸을 덮지 않는다
        G = lambda m: (cv2.dilate(m, np.ones((5, 5), np.uint8)) & body) | m
        # "cut": 은색·검정 칠이 덮지 않을 작은 구멍 칸(칠을 넓힐 때 메워짐 — 아반떼 MD 현대 엠블럼 H 옆 검은 구멍, 대표 2026-12-28)
        res[f"/car/{name}.svg"] = {"w": W, "h": H, "body": path(body), "tire": path(tire), "rim": path(rim), "well": path((G(well) | raw_of(lab, s.get("well", []))) & (1 - tire)), **{k: path(G(mask(lab, s.get(k, []), c2))) for k in ("lamp", "tail")}, **{k: path((G(mask(lab, s.get(k, []), c2, True, False)) | raw_of(lab, s.get(k, []))) & (1 - np.isin(lab, list(set(s.get("cut", [])) - {x for x in s.get(k, []) if isinstance(x, int)})).astype(np.uint8)), holes=True) for k in ("trim", "chrome")}, "glass": glass_path(lab, s, c2, G), **({"plate": path(G(mask(lab, s["plate"], c2)))} if s.get("plate") else {})}
    body = ",\n".join(f"  {json.dumps(k)}: {json.dumps(v, separators=(',', ':'))}" for k, v in res.items())
    with open(dst, "w") as fh:
        fh.write(
            "// 만든 파일: scripts/car-art/glass-lamp.py (glass-lamp.json). 손으로 고치지 말 것.\n"
            "// 차 그림을 차 색으로 칠할 때 유리·전조등·후미등 자리는 차 색을 빼고 원래 옅은 색으로 덮는다(대표 2026-12-16).\n"
            "// body=차 전체 모양(선화 바깥을 뺀 곳). 좌표는 선화 그림(public/car/*.svg) viewBox 기준.\n"
            "export type ArtMask = { w: number; h: number; /** 차 전체 모양(빈틈 메우기) */ body: string; /** 타이어(차 색 빼고 타이어 색) */ tire: string; /** 옆모습 휠(림) — 타이어보다 밝게 */ rim: string; /** 옆모습 바퀴집(타이어와 휠 아치 사이, 펜더 안쪽 라이너) — 짙은 회색 */ well: string; glass: string; /** 칠하지 않은 검은 플라스틱(휠 아치·문 아래·범퍼 아래 클래딩) — 짙은 회색 */ trim: string; /** 은색·크롬 가니시(운영 사진에서 은색인 곳만, 대표 2026-12-26) — 밝은 은색 */ chrome: string; lamp: string; tail: string; /** 번호판 자리 흰색(대표 2026-12-28 SM6, 정한 차만) */ plate?: string };\n\n"
            f"export const ART_MASK: Record<string, ArtMask> = {{\n{body},\n}};\n"
        )


if __name__ == "__main__":
    main()
