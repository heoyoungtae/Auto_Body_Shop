"""바퀴 위 칸 검사(대표 2026-12-25 "가니시를 차량색으로 칠한 것과 안 칠한 것 기준없이 섞여"):
glass-lamp.json 옆모습 "arch" 가 "trim"(휠 아치 검은·회색 몰딩) 이면 바퀴집·타이어에 맞닿은 아치 띠 칸이 모두 trim,
"body"(차 색) 이면 하나도 trim 이 아니어야 한다. 어긋난 칸이 있으면 번호를 찍고 1로 끝난다.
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
                if i <= 1 or i in well or st[i][4] < 80:
                    continue
                if ((lab == i) & ann).sum() / st[i][4] < 0.6:
                    continue  # 아치 띠가 아닌 큰 판
                if (i in trim) != want:
                    bad.append(int(i))
        # 가니시 띠 안에 남은 차 색 조각(문턱·범퍼 아래·띠 끝): 둘레의 80% 넘게 가니시·바퀴집인 작은 칸
        dark = trim | well
        other = set(x for k in ("glass", "lamp", "tail") for x in s.get(k, []) if isinstance(x, int))
        inwheel = np.zeros((H, W), bool)
        for cx, cy, R, _r in s["wheels"]:
            inwheel |= np.hypot(xx - cx, yy - cy) < R * 1.02
        k9 = np.ones((9, 9), np.uint8)
        sliver = []
        for i in range(2, len(st)):
            a = st[i][4]
            if a < 60 or a > H * W * 0.002 or i in dark or i in other:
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
    print("ok" if not bad_all else f"{bad_all}개 그림 어긋남")
    sys.exit(1 if bad_all else 0)


if __name__ == "__main__":
    main()
