"""예전 차형 그림을 손으로 짚은 선 자료({차형}-lines.txt)로 다시 그린다 — 경계선·주름선 구분(대표 2026-12-25).
사용: python3 -I build.py OUT 뒤에 python3 -I sedan.py ../../public/car [차형 ...]   (차형 없으면 선 자료가 있는 것 모두)
build.py 가 자른 면 그림과 같은 자리·크기(viewBox = 자른 그림 × 3)라 부위 구역·차 모양(car-art-data.ts)은 그대로 쓴다."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lines_art  # noqa: E402

BP = os.path.dirname(os.path.abspath(__file__))
OUT = sys.argv[1]
K = 3  # build.py 의 potrace 배율과 같게
# build.py 가 자른 면 그림 크기(원본 px)
SIZE = {
    'sedan': {'side': (543, 174), 'top': (542, 246), 'front': (248, 174), 'rear': (248, 173)},
    'hatch': {'side': (1046, 376), 'front': (521, 377), 'rear': (492, 390)},  # 위 모습은 세단 것을 늘여 씀
    'van': {'side': (917, 349), 'top': (918, 406), 'front': (402, 347), 'rear': (402, 349)},
    'truck': {'side': (318, 126), 'front': (127, 118), 'rear': (127, 122)},  # 원본이 작아 ×6, 위 모습은 따로 그린 것
    'coupe': {'side': (675, 210), 'front': (304, 215), 'rear': (287, 215)},  # coupe.py 를 대신함, 위 모습은 세단 것
    'pickup': {'side': (690, 232), 'top': (695, 283), 'front': (284, 230), 'rear': (283, 232)},  # pickup.py 를 대신함
    'hatch3': {'side': (770, 297), 'top': (769, 396), 'front': (400, 299), 'rear': (401, 296)},  # hatch3.py 를 대신함
    'jeep': {'side': (1687, 678), 'top': (633, 257), 'front': (257, 243), 'rear': (257, 242)},  # jeep.py 를 대신함
    'suv': {'side': (636, 227), 'top': (637, 293), 'front': (296, 227), 'rear': (297, 228)},
}
# 배율이 다른 차형: 화물은 원본이 작아 build.py 가 ×6 으로 그림 — 선 굵기는 화면에서 같게(배율×굵기 = 3)
SCALE = {'truck': (6, 0.5)}
os.makedirs(OUT, exist_ok=True)
for body in sys.argv[2:] or [b for b in SIZE if os.path.exists(os.path.join(BP, f'{b}-lines.txt'))]:
    L = lines_art.parse(os.path.join(BP, f'{body}-lines.txt'))
    k, width = SCALE.get(body, (K, 1.0))
    for v, (w, h) in SIZE[body].items():
        lines_art.svg(L[v], (0, 0, w, h), k, width, f'{OUT}/{body}-{v}.svg')
        print(body, v, len(L[v]))
