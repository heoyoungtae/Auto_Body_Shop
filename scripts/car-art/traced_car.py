"""참고 그림을 보고 손으로 짚은 선 자료(<이름>-lines.txt)로 새로 그린 차형 → 면별 선화 SVG + 실루엣 + 부위 구역 TS.
(대표 2026-12-25 "앱에 기록된 차종 … 각각의 차형을 만들고자" — 운영 차가 많은 차종부터)

사용: python3 -I traced_car.py <모드> OUTDIR ../../src/modules/repair/car-art-<이름>.ts && cp OUTDIR/<이름>-*.svg ../../public/car/
  모드 ray — 기아 레이(2023 참고 그림), 해치백과 같은 부위(맨 뒤 해치 = trunk, 조수석 2열 슬라이딩 도어 = r_door)
  모드 ig  — 현대 그랜저 IG(수출명 Azera 2018 참고 그림), 세단과 같은 부위
  모드 lf  — 현대 쏘나타 LF(2015 참고 그림), 세단과 같은 부위
  모드 casper — 현대 캐스퍼(2024 참고 그림), SUV와 같은 부위
  모드 tivoli — 쌍용 티볼리(2020 참고 그림, 판 모양이 같아 전 연식), SUV와 같은 부위
  모드 nx4 — 현대 투싼 NX4(2020 참고 그림), SUV와 같은 부위
  모드 k8 — 기아 K8(2022 참고 그림), 세단과 같은 부위
  모드 seltos — 기아 셀토스(2019~2023 부분변경 전: 참고 그림에 운영 차 사진대로 앞·뒤 다시 그림), SUV와 같은 부위
  모드 self — 기아 더 뉴 셀토스(2023 부분변경 참고 그림), SUV와 같은 부위
  모드 trax — 쉐보레 트랙스 1세대(2017 부분변경 참고 그림), SUV와 같은 부위
  모드 trc — 쉐보레 트랙스 크로스오버(2023 RS 참고 그림), SUV와 같은 부위
  모드 mq4·nq5·sx2·kos — 기아 쏘렌토 MQ4·스포티지 NQ5·현대 코나 SX2·코나 OS, SUV와 같은 부위
  모드 md3·dn8·dn8e·dh — 테슬라 모델 3·현대 쏘나타 DN8 디 엣지·DN8 전기형·제네시스 G80 DH, 세단과 같은 부위
  모드 dl3·jf·iq5·iq5fl — 기아 K5 DL3·K5 JF(2016 부분변경 전)·현대 아이오닉 5·더 뉴 아이오닉 5(2025), K5는 세단·아이오닉 5는 SUV와 같은 부위
  모드 ja·sp — 기아 모닝 JA·쉐보레 스파크 M300, 해치백과 같은 부위
  모드 g30·md·sm6·g70·g70sb — BMW 5시리즈 G30·현대 아반떼 MD·SM6·제네시스 G70·G70 슈팅브레이크, 세단과 같은 부위
  모드 kr·gv7·vn·gv8 — 쌍용 코란도 C300·제네시스 GV70·현대 베뉴·제네시스 GV80, SUV와 같은 부위
  모드 k7 / k7p — 기아 K7 YG(Cadenza 2017)·K7 프리미어(Cadenza 2020), 세단과 같은 부위
면 그림(이 폴더에 둔다, 저장소에는 넣지 않는다): <이름>-side/top/front/rear.png. 선 자료 좌표 = 이 면 그림 화소.
옆·위 모두 앞 = 왼쪽(돌리지 않음). 읽는 법은 lines_art.py(카니발과 같음). 부위 경계는 <이름>-zones.json.
accent.py 와 같은 배치·부위 규칙. 면 그림은 자동 선 뽑기 없이 손으로 짚은 선만 쓴다.
"""
import sys, json, subprocess, re, os
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lines_art  # noqa: E402
from shapely.geometry import Polygon, box as rect, Point
from shapely.ops import unary_union

BP = os.path.dirname(os.path.abspath(__file__))
MODE, OUT, TS = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(OUT, exist_ok=True)
CFG = {
    'ray': {'name': 'ray', 'const': 'RAY_ART', 'title': '해치백(레이)', 'what': '기아 레이(2023)', 'note': '해치백(hatch)과 같은 부위 id(맨 뒤 해치 = trunk, 2열 슬라이딩 도어 = r_door)',
            'wheels': [(118.6, 257.2, 49.2, 34), (548.7, 257.2, 49.2, 34)]},
    'ig': {'name': 'grandeur-ig', 'const': 'GRANDEUR_IG_ART', 'title': '세단(그랜저 IG)', 'what': '현대 그랜저 IG(2018)', 'note': '세단(sedan)과 같은 부위 id',
           'wheels': [(172, 200, 56.3, 42.2), (658.8, 200, 56.3, 42.2)]},
    'lf': {'name': 'sonata-lf', 'const': 'SONATA_LF_ART', 'title': '세단(쏘나타 LF)', 'what': '현대 쏘나타 LF(2015)', 'note': '세단(sedan)과 같은 부위 id',
           'wheels': [(170.5, 206.5, 60, 45.8), (654, 206.5, 60, 45.8)]},
    'casper': {'name': 'casper', 'const': 'CASPER_ART', 'title': 'SUV(캐스퍼)', 'what': '현대 캐스퍼(2024)', 'note': 'SUV(suv)와 같은 부위 id',
               'wheels': [(122.5, 225.3, 53.3, 40.3), (529.3, 225.3, 53.3, 40.3)]},
    'k7': {'name': 'k7-yg', 'const': 'K7_YG_ART', 'title': '세단(K7 YG)', 'what': '기아 K7 YG(수출명 Cadenza 2017)', 'note': '세단(sedan)과 같은 부위 id',
           'wheels': [(172, 195.7, 57.2, 43), (643, 195.7, 57.2, 43)]},
    'k7p': {'name': 'k7-premier', 'const': 'K7_PREMIER_ART', 'title': '세단(K7 프리미어)', 'what': '기아 K7 프리미어(수출명 Cadenza 2020)', 'note': '세단(sedan)과 같은 부위 id',
            'wheels': [(165.7, 193.5, 56.5, 44), (643, 193.5, 56.5, 44)]},
    'tivoli': {'name': 'tivoli', 'const': 'TIVOLI_ART', 'title': 'SUV(티볼리)', 'what': '쌍용 티볼리(2020)', 'note': 'SUV(suv)와 같은 부위 id',
               'wheels': [(158, 256, 57.5, 43.3), (609, 256, 57.5, 43.3)]},
    'nx4': {'name': 'tucson-nx4', 'const': 'TUCSON_NX4_ART', 'title': 'SUV(투싼 NX4)', 'what': '현대 투싼 NX4(2020)', 'note': 'SUV(suv)와 같은 부위 id',
            'wheels': [(160.5, 227, 63, 48.5), (634.5, 227, 63, 48.5)]},
    'k8': {'name': 'k8', 'const': 'K8_ART', 'title': '세단(K8)', 'what': '기아 K8(2022)', 'note': '세단(sedan)과 같은 부위 id',
           'wheels': [(164, 194, 57, 43.5), (641, 194, 57, 43.5)]},
    'seltos': {'name': 'seltos', 'const': 'SELTOS_ART', 'title': 'SUV(셀토스)', 'what': '기아 셀토스(2019~2023 부분변경 전, 운영 차 사진으로 뒤·앞 다시 그림)', 'note': 'SUV(suv)와 같은 부위 id',
               'wheels': [(154, 235, 57.7, 43), (605.7, 235, 57.7, 43)]},
    'self': {'name': 'seltos-fl', 'const': 'SELTOS_FL_ART', 'title': 'SUV(더 뉴 셀토스)', 'what': '기아 더 뉴 셀토스(2023 부분변경)', 'note': 'SUV(suv)와 같은 부위 id',
             'wheels': [(154, 235, 57.7, 43), (605.7, 235, 57.7, 43)]},
    'trax': {'name': 'trax', 'const': 'TRAX_ART', 'title': 'SUV(트랙스)', 'what': '쉐보레 트랙스 1세대(2017 부분변경)', 'note': 'SUV(suv)와 같은 부위 id',
             'wheels': [(173, 246.3, 60, 45.7), (609.5, 246.3, 60, 45.7)]},
    'trc': {'name': 'trax-crossover', 'const': 'TRAX_CROSSOVER_ART', 'title': 'SUV(트랙스 크로스오버)', 'what': '쉐보레 트랙스 크로스오버(2023 RS)', 'note': 'SUV(suv)와 같은 부위 id',
            'wheels': [(169.7, 247, 59.7, 44), (634, 247, 59.7, 44)]},
    'mq4': {'name': 'sorento-mq4', 'const': 'SORENTO_MQ4_ART', 'title': 'SUV(쏘렌토 MQ4)', 'what': '기아 쏘렌토 MQ4(2021)', 'note': 'SUV(suv)와 같은 부위 id',
            'wheels': [(165, 240, 57.2, 43.5), (645, 240, 57.2, 43.5)]},
    'md3': {'name': 'model3', 'const': 'MODEL3_ART', 'title': '세단(모델 3)', 'what': '테슬라 모델 3(2018)', 'note': '세단(sedan)와 같은 부위 id',
            'wheels': [(137.8, 193.5, 60, 45.6), (638, 193.5, 60, 45.6)]},
    'nq5': {'name': 'sportage-nq5', 'const': 'SPORTAGE_NQ5_ART', 'title': 'SUV(스포티지 NQ5)', 'what': '기아 스포티지 NQ5(2021, 국내형 길이)', 'note': 'SUV(suv)와 같은 부위 id',
            'wheels': [(160.3, 229, 62, 47.1), (611.3, 229, 62, 47.1)]},
    'dn8': {'name': 'sonata-dn8', 'const': 'SONATA_DN8_ART', 'title': '세단(쏘나타 DN8)', 'what': '현대 쏘나타 DN8 디 엣지(2024)', 'note': '세단(sedan)와 같은 부위 id',
            'wheels': [(167.5, 197.7, 57, 43.3), (653.5, 197.7, 57, 43.3)]},
    'dn8e': {'name': 'sonata-dn8-early', 'const': 'SONATA_DN8_EARLY_ART', 'title': '세단(쏘나타 DN8 전기형)', 'what': '현대 쏘나타 DN8 전기형(2019 센슈어스)', 'note': '세단(sedan)와 같은 부위 id',
             'wheels': [(167.5, 197.7, 57, 43.3), (653.5, 197.7, 57, 43.3)]},
    'sx2': {'name': 'kona-sx2', 'const': 'KONA_SX2_ART', 'title': 'SUV(코나 SX2)', 'what': '현대 코나 SX2(2023)', 'note': 'SUV(suv)와 같은 부위 id',
            'wheels': [(147, 216.8, 54.7, 41.6), (593, 216.8, 54.7, 41.6)]},
    'kos': {'name': 'kona-os', 'const': 'KONA_OS_ART', 'title': 'SUV(코나 OS)', 'what': '현대 코나 OS(2018)', 'note': 'SUV(suv)와 같은 부위 id',
            'wheels': [(153.5, 217.5, 58, 44.1), (598.5, 217.5, 58, 44.1)]},
    'dh': {'name': 'g80-dh', 'const': 'G80_DH_ART', 'title': '세단(G80 DH)', 'what': '제네시스 G80 DH(현대 제네시스 2014)', 'note': '세단(sedan)와 같은 부위 id',
            'wheels': [(159, 204.5, 62, 47.1), (675, 204.5, 62, 47.1)]},
    'dl3': {'name': 'k5-dl3', 'const': 'K5_DL3_ART', 'title': '세단(K5 DL3)', 'what': '기아 K5 DL3(2020)', 'note': '세단(sedan)와 같은 부위 id',
            'wheels': [(168, 196.3, 57.3, 43.5), (658, 195, 57.3, 43.5)]},
    'iq5': {'name': 'ioniq5', 'const': 'IONIQ5_ART', 'title': 'SUV(아이오닉 5)', 'what': '현대 아이오닉 5(2024)', 'note': 'SUV(suv)와 같은 부위 id',
            'wheels': [(155, 216, 62, 47.1), (668.5, 216, 62, 47.1)]},
    'iq5fl': {'name': 'ioniq5-fl', 'const': 'IONIQ5_FL_ART', 'title': 'SUV(더 뉴 아이오닉 5)', 'what': '현대 더 뉴 아이오닉 5(2025)', 'note': 'SUV(suv)와 같은 부위 id',
            'wheels': [(155, 216, 62, 47.1), (668.5, 216, 62, 47.1)]},
    'jf': {'name': 'k5-jf', 'const': 'K5_JF_ART', 'title': '세단(K5 JF)', 'what': '기아 K5 JF(2016)', 'note': '세단(sedan)와 같은 부위 id', 'top_h': 380,
            'wheels': [(162, 202.5, 57, 43.3), (649, 202.5, 57, 43.3)]},
    'ja': {'name': 'morning-ja', 'const': 'MORNING_JA_ART', 'title': '해치백(모닝 JA)', 'what': '기아 모닝 JA(2021 GT라인)', 'note': '해치백(hatch)과 같은 부위 id',
            'wheels': [(120.5, 214.4, 50.8, 38.5), (544.2, 214.4, 50.8, 38.5)]},
    'g30': {'name': 'bmw5-g30', 'const': 'BMW5_G30_ART', 'title': '세단(5시리즈 G30)', 'what': 'BMW 5시리즈 G30(2017)', 'note': '세단(sedan)와 같은 부위 id',
            'wheels': [(147.5, 196.2, 58.2, 39.1), (652.3, 196.2, 58.2, 39.1)]},
    'kr': {'name': 'korando-c300', 'const': 'KORANDO_C300_ART', 'title': 'SUV(코란도 C300)', 'what': '쌍용 코란도 C300(2019)', 'note': 'SUV(suv)와 같은 부위 id',
            'wheels': [(162.0, 241.2, 61.4, 43.9), (627.6, 241.2, 61.6, 43.7)]},
    'gv7': {'name': 'gv70', 'const': 'GV70_ART', 'title': 'SUV(GV70)', 'what': '제네시스 GV70(2020)', 'note': 'SUV(suv)와 같은 부위 id',
            'wheels': [(143.7, 227.3, 63.4, 49.3), (638.0, 227.3, 63.4, 49.3)]},
    'md': {'name': 'avante-md', 'const': 'AVANTE_MD_ART', 'title': '세단(아반떼 MD)', 'what': '현대 아반떼 MD(2014 부분변경)', 'note': '세단(sedan)와 같은 부위 id',
            'wheels': [(148.1, 206.6, 54.7, 44.7), (631.3, 206.6, 54.9, 44.8)]},
    'sm6': {'name': 'sm6', 'const': 'SM6_ART', 'title': '세단(SM6)', 'what': '르노삼성 SM6(르노 탈리스만 2019)', 'note': '세단(sedan)와 같은 부위 id',
            'wheels': [(170.2, 198.4, 56.7, 44.7), (656.7, 198.4, 56.7, 44.7)]},
    'sp': {'name': 'spark-m300', 'const': 'SPARK_M300_ART', 'title': '해치백(스파크 M300)', 'what': '쉐보레 스파크 M300(2011)', 'note': '해치백(hatch)과 같은 부위 id',
            'wheels': [(148.4, 246.7, 54.8, 38.1), (612.0, 249.1, 54.8, 38.1)]},
    'vn': {'name': 'venue', 'const': 'VENUE_ART', 'title': 'SUV(베뉴)', 'what': '현대 베뉴(2020)', 'note': 'SUV(suv)와 같은 부위 id',
            'wheels': [(142.2, 228.7, 56.6, 40.1), (580.2, 228.7, 56.8, 39.9)]},
    'g70': {'name': 'g70', 'const': 'G70_ART', 'title': '세단(G70)', 'what': '제네시스 G70(2021 부분변경)', 'note': '세단(sedan)와 같은 부위 id',
            'wheels': [(155.5, 186.5, 57.8, 41.5), (639.0, 186.5, 58.0, 41.3)]},
    'g70sb': {'name': 'g70-sb', 'const': 'G70_SB_ART', 'title': '세단(G70 슈팅브레이크)', 'what': '제네시스 G70 슈팅브레이크(2022)', 'note': '세단(sedan)와 같은 부위 id',
            'wheels': [(155.5, 186.5, 57.8, 41.5), (639.0, 186.5, 58.0, 41.3)]},
    'gv8': {'name': 'gv80', 'const': 'GV80_ART', 'title': 'SUV(GV80)', 'what': '제네시스 GV80(2024 부분변경)', 'note': 'SUV(suv)와 같은 부위 id',
            'wheels': [(150.6, 230.2, 65.8, 50.9), (644.7, 230.2, 65.8, 50.9)]},
}[MODE]
NAME = CFG['name']
SPEC = {'side': None, 'top': None, 'front': None, 'rear': None}
# 옆모습 바퀴(면 그림 픽셀: 중심·타이어 반지름·휠 반지름, 선 자료와 같음)
WHEELS = (CFG['wheels'],)
K = 3
BB = {}


def load(view):
    """면 그림 → (그림, (없음, 바퀴)). 자른 네모 = 원본에 그은 선(어두운 점)이 있는 곳"""
    im = Image.open(os.path.join(BP, f'{NAME}-{view}.png')).convert('L')
    m = np.array(im) < 200
    lab, n = ndi.label(m, structure=np.ones((3, 3)))
    sizes = ndi.sum(m, lab, range(1, n + 1))
    keep = np.isin(lab, [i + 1 for i, sz in enumerate(sizes) if sz >= 10])
    ys, xs = np.where(keep)
    bb = (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)
    BB[view] = bb
    wl = [(cx - bb[0], cy - bb[1], R, r) for cx, cy, R, r in WHEELS[0]] if view == 'side' else []
    return im.crop(bb), (None, wl)


def keep_full(keep, bb, shape):
    m = np.zeros(shape, bool)
    m[bb[1]:bb[3], bb[0]:bb[2]] = keep[bb[1]:bb[3], bb[0]:bb[2]]
    return m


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
HI = {}
ims = {}
BB = {}
LINES = lines_art.parse(os.path.join(BP, f'{NAME}-lines.txt'))
for v in SPEC:
    ims[v], HI[v] = load(v)
sw, sh = ims['side'].size
tw, th = ims['top'].size
s = min(456 / sw, 156 / sh)
# top_h: 위 모습 선이 자른 그림 위아래로 나간 차(K5 JF 미러)는 선 전체 높이로 배율을 잡는다
st = min(sw * s / tw, 192 / CFG.get('top_h', th))  # 위 모습: 옆모습과 같은 길이(원본이 달라 배율이 다르다)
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
    mk, wl = HI[v]
    if True:
        # 손으로 짚은 선 자료(카니발과 같은 방법): 매끈한 곡선 SVG, 실루엣도 이 선으로
        # 자른 네모 밖으로 몇 픽셀 나간 선(지붕·미러)이 있으면 그 쪽 네모만 넓힌다: 선이 잘리면 차 색이 그 칸에 안 찬다. 배율·자리는 그대로라 부위 구역이 안 움직인다
        z = np.array([q for path in LINES[v] for seg in path for q in seg])
        b0 = BB[v]
        lo, hi_ = np.maximum(np.floor(z.min(0) - 1), 0).astype(int), np.ceil(z.max(0) + 2).astype(int)
        bb = (min(b0[0], int(lo[0])), min(b0[1], int(lo[1])), max(b0[2], int(hi_[0])), max(b0[3], int(hi_[1])))
        x, y = x - (b0[0] - bb[0]) * sc, y - (b0[1] - bb[1]) * sc
        wl = [(cx + b0[0] - bb[0], cy + b0[1] - bb[1], R, r) for cx, cy, R, r in wl]
        w, h = bb[2] - bb[0], bb[3] - bb[1]
        if os.environ.get('BBDUMP'):
            json.dump(bb, open(f'{OUT}/bb-{v}.json', 'w'))
        W, Hh = w * sc, h * sc
        lines_art.svg(LINES[v], bb, K, 1.0 * s / sc, f'{OUT}/{NAME}-{v}.svg')
        full_ = lines_art.raster(LINES[v], (bb[2] + 4, bb[3] + 4), 1, 1.0)
        sil_full = silhouette(Image.fromarray(full_), 235)[bb[1]:bb[3], bb[0]:bb[2]]
    sil = sil_full
    if wl:
        print('wheels(glass-lamp.json)', [[round((cx + 0.5) * K), round((cy + 0.5) * K), round(R * K), round(r * K)] for cx, cy, R, r in wl])
    yy, xx = np.mgrid[:h, :w]
    for cx, cy, R, r in wl:
        sil |= (xx - cx) ** 2 + (yy - cy) ** 2 <= (R + 0.5) ** 2
    im.save(f'{OUT}/{NAME}-{v}.png')
    L[v] = {'x': round(x, 1), 'y': round(y, 1), 'w': round(W, 1), 'h': round(Hh, 1), 'sil': mask_path(sil, sc, x, y), 'px': [w, h]}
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
    """옆모습: 앞도어, 뒷도어(조수석은 2열 슬라이딩 도어), 뒤펜더(쿼터), 맨 뒤 해치(trunk)"""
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
    # 앞펜더는 앞범퍼 끝부터, 뒤펜더는 뒷범퍼 앞까지(대표 2026-12-25 "위에서 보는 것에서 색이 칠해지지 않고 비어있게"): 옆 띠 앞뒤 끝이 어느 칸에도 안 들던 것
    k = [a] + list(p['ks'][1:4]) + [f]
    for side, y1, y2 in (('r', 0, dy), ('l', H - dy, H)):
        for i, n in enumerate(['f_fender', 'f_door', 'r_door', 'quarter']):
            out.append(shape(f'{side}_{n}', rect(k[i], y1, k[i + 1], y2), sil))
    mx, my, mw, mh = p['mirror']
    out.append(shape('r_mirror', mirror_g(mx, my, mw, mh), sil, free=True))
    out.append(shape('l_mirror', mirror_g(mx, H - my - mh, mw, mh), sil, free=True))
    return out


def tires_of(sil, W=200, H=170):
    """앞·뒷모습 타이어 자리: 차 모양이 가운데에서 끊겨 두 기둥으로 갈라지는 높이 아래(범퍼 칸에서 뺀다 — 대표 2026-12-25 "앞뒤에서도 타이어가 포함된 이유는?")"""
    ys = [y for y in np.arange(H, 0, -0.5) if sil.contains(Point(W / 2, y))]
    if not ys:
        return Polygon()
    t = sil.intersection(rect(0, ys[0] + 0.5, W, H + 2))
    # 범퍼 네모 아래 끝까지 잘라 낸다(타이어가 구멍이 되면 d 에 바깥 둘레만 남아 빠지지 않는다)
    return unary_union([rect(*g.bounds[:3], H + 2) for g in getattr(t, 'geoms', [t]) if g.area > 1])


def front_shapes(p, sil, W=200, H=170):
    # 앞·뒷모습 유리는 다른 차형처럼 색을 칠하지 않는다(대표 2026-12-03). 위 모습 앞유리만 유리색
    lx1, lx2, ly1, ly2 = p['lamp']
    gx1, gx2, gy1, gy2 = p['grille']
    lampR, lampL, gr = rect(lx1, ly1, lx2, ly2), rect(*flipx((lx1, ly1, lx2, ly2))), rect(gx1, gy1, gx2, gy2)
    fx1, fx2, fy1, fy2 = p['fender']
    fenR, fenL = rect(fx1, fy1, fx2, fy2), rect(*flipx((fx1, fy1, fx2, fy2)))
    out = [shape('windshield', rect(0, 0, W, p['belt']), sil),
           shape('hood', rect(0, p['belt'], W, p['hoodB']).difference(gr).difference(fenR).difference(fenL), sil),
           shape('f_bumper', rect(0, p['bumper'], W, H).difference(gr).difference(lampR).difference(lampL).difference(tires_of(sil)), sil),
           shape('r_f_fender', fenR, sil), shape('l_f_fender', fenL, sil),
           shape('r_headlamp', lampR, sil, 'lamp'), shape('grille', gr, sil, 'grille'), shape('l_headlamp', lampL, sil, 'lamp')]
    mx, my, mw, mh = p['mirror']
    out.append(shape('r_mirror', mirror_g(mx, my, mw, mh), sil, free=True))
    out.append(shape('l_mirror', mirror_g(W - mx - mw, my, mw, mh), sil, free=True))
    out += tire_shapes(sil, 'r_f_wheel', 'l_f_wheel', W, H)
    return out


def tire_shapes(sil, left, right, W=200, H=170):
    # 범퍼 칸에서 뺀 타이어는 그 쪽 바퀴 부위(앞모습 = 앞바퀴, 왼쪽에 보이는 것이 조수석)
    t = tires_of(sil, W, H)
    t = t.intersection(sil)
    return [shape(n, t.intersection(r), sil) for n, r in ((left, rect(0, 0, W / 2, H + 2)), (right, rect(W / 2, 0, W, H + 2))) if not t.intersection(r).is_empty]


def rear_shapes(p, sil, W=200, H=170):
    lx1, lx2, ly1, ly2 = p['lamp']
    lampL, lampR = rect(lx1, ly1, lx2, ly2), rect(*flipx((lx1, ly1, lx2, ly2)))
    gx1, gx2, gy1, gy2 = p['glass']
    out = [shape('roof', rect(0, 0, W, p['belt']).difference(rect(gx1, gy1, gx2, gy2)), sil),
           shape('rear_glass', rect(gx1, gy1, gx2, gy2), sil),
           shape('trunk', rect(0, p['belt'], W, p['bumper']).difference(lampL).difference(lampR), sil),
           shape('r_bumper', rect(0, p['bumper'], W, H).difference(lampL).difference(lampR).difference(tires_of(sil)), sil),
           shape('l_taillamp', lampL, sil, 'tail'), shape('r_taillamp', lampR, sil, 'tail')]
    mx, my, mw, mh = p['mirror']
    out.append(shape('l_mirror', mirror_g(mx, my, mw, mh), sil, free=True))
    out.append(shape('r_mirror', mirror_g(W - mx - mw, my, mw, mh), sil, free=True))
    out += tire_shapes(sil, 'l_r_wheel', 'r_r_wheel', W, H)
    return out


L['side']['sil'] = d_of(unary_union([sil_poly(L['side']['sil'])] + [Point(cx, cy).buffer(r) for cx, cy, r in P['side']['wheels']]))
V = {}
for v, fn in (('side', side_shapes), ('top', top_shapes), ('front', front_shapes), ('rear', rear_shapes)):
    g = L[v]
    V[v] = {'img': f'/car/{NAME}-{v}.svg', 'x': g['x'], 'y': g['y'], 'w': g['w'], 'h': g['h'], 'sil': g['sil'], 'shapes': fn(P[v], sil_poly(g['sil']))}

head = f'''// 자동 생성 파일(scripts/car-art/traced_car.py {MODE}) — 직접 고치지 말 것.
// {CFG['title']} 그림: {CFG['what']} 참고 그림을 손으로 짚은 선({NAME}-lines.txt)으로 새로 그린 것(2026-12-25).
// 면 좌표와 "s_" 규칙은 car-art-data.ts 와 같다. {CFG['note']}.
import type {{ ArtBody }} from "./car-art-data";

'''
open(TS, 'w').write(head + f"export const {CFG['const']}: ArtBody = " + json.dumps(V, ensure_ascii=False, indent=1) + ';\n')
print('ok', TS)
