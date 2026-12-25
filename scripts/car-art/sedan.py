"""기본 세단 그림을 손으로 짚은 선 자료(sedan-lines.txt)로 다시 그린다 — 경계선·주름선 구분(대표 2026-12-25).
사용: python3 -I build.py OUT 뒤에 python3 -I sedan.py ../../public/car
build.py 가 자른 면 그림과 같은 자리·크기(viewBox = 자른 그림 × 3)라 부위 구역·차 모양(car-art-data.ts)은 그대로 쓴다."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lines_art  # noqa: E402

BP = os.path.dirname(os.path.abspath(__file__))
OUT = sys.argv[1]
K = 3  # build.py 의 sedan potrace 배율과 같게
SIZE = {'side': (543, 174), 'top': (542, 246), 'front': (248, 174), 'rear': (248, 173)}  # build.py 가 자른 그림 크기
L = lines_art.parse(os.path.join(BP, 'sedan-lines.txt'))
os.makedirs(OUT, exist_ok=True)
for v, (w, h) in SIZE.items():
    lines_art.svg(L[v], (0, 0, w, h), K, 1.0, f'{OUT}/sedan-{v}.svg')
    print(v, len(L[v]))
