"""바퀴 위 칸 검사(대표 2026-12-25 "가니시를 차량색으로 칠한 것과 안 칠한 것 기준없이 섞여"):
glass-lamp.json 옆모습 "arch" 가 "trim"(휠 아치 검은·회색 몰딩) 이면 바퀴집·타이어에 맞닿은 아치 띠 칸이 모두 trim,
"body"(차 색) 이면 하나도 trim 이 아니어야 하고, 바퀴집 칸은 타이어에 맞닿은 틈 칸만·두께 1.3R 아래("deep_well": 지프·픽업 플레어, 화물 적재함 아래는 뺌). 어긋난 칸이 있으면 번호를 찍고 1로 끝난다.
python3 -I band-check.py /tmp/car-png ../../src/modules/repair/car-art-mask.ts"""
import json, os, re, sys
import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))


def rast(d, H, W):
    img = np.zeros((H, W), np.uint8)
    for sub in re.findall(r"M([^Z]*)Z", d):
        pts = np.array([[float(a) for a in p.split()] for p in sub.split("L")], np.int32)
        cv2.fillPoly(img, [pts], 1)
    return img


def main():
    png, mask_ts = sys.argv[1], sys.argv[2]
    spec = json.load(open(os.path.join(HERE, "glass-lamp.json")))
    t = open(mask_ts).read()
    bad_all = 0
    for name, s in spec.items():
        if not name.endswith("-side") or "arch" not in s:
            continue
        m = json.loads(re.search(r'"/car/%s.svg": (\{.*?\})(,\n|\n)' % re.escape(name), t).group(1))
        H, W = m["h"], m["w"]
        g = cv2.imread(os.path.join(png, name + ".png"), 0)
        _, lab, st, _ = cv2.connectedComponentsWithStats((g > 200).astype(np.uint8), 4)
        near = cv2.dilate(((rast(m["well"], H, W) | rast(m["tire"], H, W)) > 0).astype(np.uint8), np.ones((int(H * 0.012) + 3,) * 2, np.uint8))
        trim, well, want = set(s.get("trim", [])), set(s.get("well", [])), s["arch"] == "trim"
        yy, xx = np.mgrid[:H, :W]
        bad = []
        for cx, cy, R, _r in s["wheels"]:
            d = np.hypot(xx - cx, yy - cy)
            ann = (d > R * 0.95) & (d < R * 1.5) & (yy < cy + R * 0.35)
            for i in np.unique(lab[(near > 0) & ann]):
                if i <= 1 or i in well or i in s.get("bumper", []) or st[i][4] < 80:  # bumper: 바퀴집에 닿은 범퍼 끝(지프 철제 범퍼)
                    continue
                if ((lab == i) & ann).sum() / st[i][4] < 0.6:
                    continue  # 아치 띠가 아닌 큰 판
                if (i in trim) != want:
                    bad.append(int(i))
        # 바퀴집 칸(차 색 아치): 타이어에 맞닿은 맨 안쪽 틈 칸만. 아치 테(두 선 사이 띠)를 바퀴집으로 칠하면
        # 앞뒤가 달라지고(모델 3), 틈 선이 없어 테까지 한 칸이면 바퀴집이 너무 두껍다(엑센트, 원본은 1.14R).
        if not want and not s.get("deep_well"):
            tire = cv2.dilate(rast(m["tire"], H, W), np.ones((int(H * 0.02) + 9,) * 2, np.uint8))
            for i in well:
                if not (tire & (lab == i)).any():
                    bad.append(int(i))
            for cx, cy, R, _r in s["wheels"]:
                # 바퀴 꼭대기에서 위로: 바퀴집 칸이 두 겹(틈+아치 테)이면 테까지 칠한 것
                seq = [int(v) for v in lab[int(cy - R * 1.6):int(cy - R * 0.9), int(cx)][::-1] if v > 1]
                layers = []
                for v in seq:
                    if v in well:
                        if v not in layers:
                            layers.append(v)
                    elif layers:
                        break
                # 틈 칸 위에 얹힌 작은 덧조각(GV80 앞바퀴 위 고정 탭, 틈 칸의 15% 미만)은 겹으로 세지 않는다
                big = max((st[v][4] for v in layers), default=0)
                layers = [v for v in layers if st[v][4] >= big * 0.15]
                if len(layers) > 1:
                    print(f"{name}: 바퀴 {cx} 바퀴집 두 겹 {layers} — 아치 테까지 칠함?")
                    bad += layers
            wl = rast(m["well"], H, W)
            for cx, cy, R, _r in s["wheels"]:
                col = wl[:cy, max(0, int(cx) - 3):int(cx) + 4].max(1)
                ys = np.where(col > 0)[0]
                if len(ys) and (cy - ys.min()) / R > 1.3:
                    print(f"{name}: 바퀴 {cx} 바퀴집 두께 {(cy - ys.min()) / R:.2f}R — 틈 선 없이 아치 테까지 칠함?")
                    bad.append(-1)
        # 가니시 띠 안에 남은 차 색 조각(문턱·범퍼 아래·띠 끝): 둘레의 80% 넘게 가니시·바퀴집인 작은 칸
        dark = trim | well | set(s.get("chrome", []))  # 은색 가니시도 가니시(대표 2026-12-26)
        other = set(x for k in ("glass", "lamp", "tail", "chrome") for x in s.get(k, []) if isinstance(x, int))
        inwheel = np.zeros((H, W), bool)
        for cx, cy, R, _r in s["wheels"]:
            inwheel |= np.hypot(xx - cx, yy - cy) < R * 1.02
        k9 = np.ones((9, 9), np.uint8)
        sliver = []
        for i in range(2, len(st)):
            a = st[i][4]
            if a < 60 or a > H * W * 0.002 or i in dark or i in other or i in s.get("bumper", []):
                continue
            cm = (lab == i).astype(np.uint8)
            if (inwheel & (cm > 0)).sum() > a * 0.5:
                continue
            L = lab[(cv2.dilate(cm, k9) > 0) & (cm == 0)]
            L = L[(L > 1) & (L != i)]
            if len(L) and np.isin(L, list(dark)).mean() > 0.8:
                sliver.append(int(i))
        if bad or sliver:
            bad_all += 1
            print(f"{name}: arch={s['arch']} 어긋난 칸 {sorted(set(bad))} 가니시 사이 차 색 조각 {sliver}")
    # 앞·뒷모습 좌우: 램프·후미등·가니시·유리 칸이 한쪽만 칠해져 있으면 실패(코디네이터 12-25 캐스퍼 뒤 램프 한쪽만)
    for name, s in spec.items():
        if not (name.endswith("-front") or name.endswith("-rear")):
            continue
        p = os.path.join(png, name + ".png")
        if not os.path.exists(p):
            continue
        g = cv2.imread(p, 0)
        H, W = g.shape
        n, lab, st, _ = cv2.connectedComponentsWithStats((g > 200).astype(np.uint8), 4)
        b = (g < 128).astype(np.uint8)
        best = (-1, W)
        for c2 in range(W - 60, W + 60):
            lo, hi = max(0, c2 - W + 1), min(W - 1, c2)
            if hi > lo:
                sc = int((b[:, lo:hi + 1] & b[:, c2 - hi:c2 - lo + 1][:, ::-1]).sum())
                if sc > best[0]:
                    best = (sc, c2)
        c2 = best[1]
        for k in ("lamp", "tail", "trim", "glass", "chrome"):
            ids = [i for i in s.get(k, []) if isinstance(i, int) and i < n]
            miss = []
            for i in ids:
                if st[i][4] < 40:
                    continue
                ys, xs = np.nonzero(lab == i)
                y, x = ys[len(ys) // 2], xs[len(xs) // 2]
                if 0 <= c2 - x < W:
                    j = int(lab[y, c2 - x])
                    if j > 1 and j not in ids and abs(st[j][4] - st[i][4]) < max(30, 0.3 * st[i][4]) and j not in miss:
                        miss.append(j)
            if miss:
                bad_all += 1
                print(f"{name}: {k} 좌우 한쪽만 — 맞은편 칸 {miss}")
    print("ok" if not bad_all else f"{bad_all}개 그림 어긋남")
    sys.exit(1 if bad_all else 0)


if __name__ == "__main__":
    main()
