# 차 그림(선화) 만들기

**차형을 새로 만들거나 고칠 때는 먼저 [`STANDARD.md`](STANDARD.md)(차형 그리기 기준)를 읽고 따릅니다. 대표가 새로 정한 것은 그날 그 문서에 더합니다.**

앱의 차 전개도 그림(`public/car/*.svg`)과 부위 구역(`src/modules/repair/car-art-data.ts`)을 만드는 스크립트입니다.

- 원본: GetOutlines(https://getoutlines.com) 무료 도면, **CC BY 4.0**. 화면 아래와 도움말에 출처를 적었습니다.
  - 세단: hyundai-elantra-2017 / 해치백: hyundai-i30-2008(위 모습은 세단 것을 늘여 씀)
  - SUV: hyundai-santa-fe-2018 / 승합: hyundai-h-1-2008 / 소형 화물: kia-bongo-iii-2010(위 모습은 직접 그림)
  - 픽업트럭: chevrolet-colorado-zr2-2019 — `pickup.py` 로 따로 만듭니다(아래)
  - 3도어 해치백: mini-cooper-s-2007-2008 — `hatch3.py` 로 따로 만듭니다(아래)
  - 지프(각진 SUV): jeep-wrangler-unlimited-2019(옆)·jeep-wrangler-2018(위·앞·뒤) — `jeep.py` 로 따로 만듭니다(아래)
  - 미니밴(카니발): 대표가 올린 기아 카니발 선화 — `minivan.py` 로 따로 만듭니다(아래)
  - 엑센트(해치백·세단): 대표가 올린 현대 엑센트 도면 — `accent.py` 로 따로 만듭니다(아래)
  - 그랜저(GN7·HG): 대표가 올린 현대 그랜저 도면 — `grandeur.py` 로 따로 만듭니다(아래)
  - 싼타페 CM·DM·TM·MX5, 팰리세이드: 대표가 올린 현대 도면 — `santafe.py` 로 따로 만듭니다(아래)
  - 레이: 참고 그림을 보고 손으로 짚은 선(ray-lines.txt) — `traced_car.py ray` 로 따로 만듭니다(아래)
  - 아반떼(CN7·CN7 부분변경): 대표가 올린 현대 아반떼 도면 — `avante.py` 로 따로 만듭니다(아래). 아반떼 AD 도면은 위 세단(hyundai-elantra-2017)과 같아 따로 만들지 않습니다
- 원본 그림은 저장소에 넣지 않습니다. 위 이름의 무료 PNG/GIF 를 받아 스크립트와 같은 폴더에 두고 돌립니다.

```
pip install numpy pillow scipy shapely   # potrace 도 필요(apt-get install potrace)
python3 -I build.py OUT     # 자르기·엠블럼/안테나/워터마크 지우기·potrace 벡터화·실루엣·배치(layout.json)
python3 -I zones.py OUT ../../src/modules/repair/car-art-data.ts   # 부위 구역·3×3 칸 상자
cp OUT/*.svg ../../public/car/
```

부위 경계(이음선 x, 벨트라인 y, 램프·그릴 사각형 등)는 `zones.py` 의 `P` 에 차형·면별로 적혀 있습니다.
경계는 거칠게 잡고 화면에서 실루엣으로 잘라 씁니다.

## 픽업트럭

픽업은 원본 도면을 다 다시 받지 않아도 되게 따로 만듭니다. 부위 경계는 `pickup-zones.json` 에 있습니다.
옆모습은 뒤펜더(쿼터) 자리가 적재함 옆판(`s_bed`)이고, 1톤 화물 그림에 있는 부위를 면마다 모두 갖고 있어
예전에 화물차 그림으로 찍은 픽업 기록도 그대로 읽힙니다.

```
# chevrolet-colorado-zr2-2019.png 를 이 폴더에 두고
python3 -I pickup.py OUT ../../src/modules/repair/car-art-pickup.ts
cp OUT/pickup-*.svg ../../public/car/
```

## 필러(A·B·C·D)

옆모습 필러 구역은 원본 도면 없이 지금 그림 파일에서 만듭니다. 경계는 `pillar-zones.json`(차형별 a·b·c·d 다각형)에 있습니다.
필러와 겹치는 도어·펜더·쿼터는 모양만 필러만큼 빼고, 칸 상자(box)는 그대로 두어 예전 기록의 칸이 같은 자리를 가리킵니다.
바퀴(휠·타이어)와 겹치는 펜더·쿼터·실·적재함도 모양에서 바퀴를 빼고, 칸 가운데가 바퀴 위·부위 밖인 칸은 번호 자리(anchor)를 칸 안 판금 면으로 옮깁니다(칸 번호는 그대로).
다른 차형 그림을 다시 만들었으면 이것도 다시 돌립니다.

```
pip install shapely
python3 -I pillars.py ../../src/modules/repair/car-art-pillars.ts
```

## 탈부착 부품 오려 낸 모양

작업 패널의 탈부착 부품 그림과 떼어 낸 자리 빗금에 쓰는 정확한 모양(앞·뒷모습 범퍼·그릴·램프·트렁크·적재함 문·미러)입니다.
경계는 `cuts.json`(차형·면별 다각형, 그림 왼쪽 것만 — 오른쪽은 x→200-x)에 손으로 적었고 실루엣으로 자릅니다.
가니쉬·도어캐치·몰딩처럼 차 그림에 구역이 없는 작은 부품은 `src/app/repairs/part-art.tsx` 의 종류별 그림을 씁니다.

```
npx tsx scripts/car-art/dump-views.ts > /tmp/views.json
cd scripts/car-art && python3 -I cuts.py /tmp/views.json ../../src/modules/repair/car-art-cuts.ts
```

범퍼는 이 오려 낸 모양(그릴·램프 뺀 것)을 부위 구역·3×3 칸 상자로도 씁니다. 예전 구역(범퍼 윗선~땅, 차 폭 전체)은 칸 가운데가
바퀴·견인 고리 위에 찍혔습니다. `cuts.json` 의 범퍼를 고쳤으면 `car-art-cut-zones.ts` 를 비운(`= {}`) 뒤 다시 만듭니다.

```
npx tsx scripts/car-art/dump-views.ts > /tmp/views.json
cd scripts/car-art && python3 -I cut-zones.py /tmp/views.json ../../src/modules/repair/car-art-cut-zones.ts
```

## 쿠페(2도어)

원본: hyundai-coupe-2015.png(getoutlines.com Hyundai Coupe 2015, CC BY 4.0). 원본에 위 모습이 없어 위 모습은 세단 그림을 쓰고 뒷도어 칸을 앞도어에 합칩니다(body-map.ts coupeTop). 경계는 `coupe-zones.json`.

```
python3 -I coupe.py OUT ../../src/modules/repair/car-art-coupe.ts
cp OUT/coupe-*.svg ../../public/car/
python3 -I pillars.py ../../src/modules/repair/car-art-pillars.ts   # 쿠페 필러(A·B·C)도 pillar-zones.json 에 있음
```

## 안쪽 골격

라디에이터 서포트·주요 골격(성능·상태점검기록부)을 위에서 본 골격도입니다. 원본 도면 없이 `frame.py` 가 직접 그립니다.

```
python3 -I frame.py   # public/car/frame*.svg 와 src/modules/repair/car-art-frame.ts
```

## 3도어 해치백

원본: mini-cooper-s-2007-2008.gif(getoutlines.com 2007 Mini Cooper S Hatchback, R56 3도어, CC BY 4.0). 네 면(옆·위·앞·뒤) 모두 원본에서 만듭니다.
옆모습은 도어가 하나(뒷도어 없음)이고 해치백처럼 맨 뒤 위가 뒷문(trunk). 경계는 `hatch3-zones.json`, 필러(A·B·C)는 `pillar-zones.json` 의 hatch3.

```
python3 -I hatch3.py OUT ../../src/modules/repair/car-art-hatch3.ts
cp OUT/hatch3-*.svg ../../public/car/
python3 -I pillars.py ../../src/modules/repair/car-art-pillars.ts
```

## 유리·전조등·후미등 자리(차 색 칠하기)

차 그림을 차 색으로 칠할 때(설정 정책값 `repair.map_car_color`) 유리·라이트는 칠하지 않고, 부위 구역 사이 빈틈은 차 모양대로 메웁니다.
자리는 `glass-lamp.json`(선화 안 흰 구역 번호 또는 다각형)에 적혀 있고, 아래처럼 `src/modules/repair/car-art-mask.ts` 를 만듭니다.

```
node scripts/car-art/rast.cjs /tmp/car-png
python3 -I scripts/car-art/glass-lamp.py /tmp/car-png --label /tmp/car-lab    # 구역 번호 그림(고를 때)
python3 -I scripts/car-art/glass-lamp.py /tmp/car-png src/modules/repair/car-art-mask.ts
```

## 지프(각진 SUV)

원본: jeep-wrangler-unlimited-2019.png(옆, 해상도가 높음)·jeep-wrangler-2018.png(위·앞·뒤), 둘 다 getoutlines.com 4세대 JL 5도어, CC BY 4.0.
옆·위 원본이 달라 위 모습 길이를 옆모습 길이에 맞춥니다. 넓게 까맣게 칠한 곳(바퀴 집 안쪽·그릴 구멍)은 테두리만 남깁니다.
부위는 SUV 와 같고(앞·뒷도어, A~D필러), 위 모습엔 뒷유리·뒷범퍼가 없습니다(세워진 뒷문이라). 경계는 `jeep-zones.json`.

```
python3 -I jeep.py OUT ../../src/modules/repair/car-art-jeep.ts
cp OUT/jeep-*.svg ../../public/car/
python3 -I pillars.py ../../src/modules/repair/car-art-pillars.ts
node rast.cjs /tmp/car-png && python3 -I glass-lamp.py /tmp/car-png ../../src/modules/repair/car-art-mask.ts   # 유리·등·타이어(스페어 포함) 자리
```

## 미니밴(카니발)

원본: 대표가 올린 기아 카니발(KA4) 선화 한 장(위·앞·뒤·양옆, 1550×732, 2026-12-24). 저장소에는 넣지 않습니다.
원본 선이 1px 이라 자동으로 뽑으면 선이 빠지거나 울퉁불퉁해져, 원본을 확대해 선마다 좌표를 짚어 옮겼습니다(대표 2026-12-25 "원본으로 다시 선화하라").
선 자료는 `minivan-lines.txt`(쓰는 법은 파일 머리), 바퀴는 원본 두 바퀴를 재어 `minivan.py` 의 `wheel()` 이 그립니다. 선을 고칠 때는 자료의 점만 고치면 됩니다.
부위는 승합(van)과 같고(예전 승합 그림 기록 호환), 2열 슬라이딩 도어 = 뒷도어, 맨 뒤 세로 뒷문 = 트렁크·테일게이트. 경계는 `minivan-zones.json`.

```
python3 -I minivan.py OUT ../../src/modules/repair/car-art-minivan.ts
cp OUT/minivan-*.svg ../../public/car/
python3 -I pillars.py ../../src/modules/repair/car-art-pillars.ts
node rast.cjs /tmp/car-png && python3 -I glass-lamp.py /tmp/car-png ../../src/modules/repair/car-art-mask.ts
```

## 엑센트(해치백·세단)

원본: hyundai-accent-hb.png(5도어 해치백, 흰 차·옅은 회색 선), hyundai-accent-sd.png(4도어 세단, 빨간 차) — 대표가 올린 현대 엑센트 도면(2026-12-24). 저장소에는 넣지 않습니다.
흐린 저해상도 그림이라 선은 `smooth_lines.py` 로 매끈하게 뽑습니다(`pip install scikit-image skan`): 3배로 늘려 능선 필터(sato)·두 문턱으로 가는 선을 찾고, 칠한 면 경계를 더해 가까운 두 줄을 붙인 뒤 뼈대 → 줄 조각으로 나눠 짧은 가지를 버리고, 끊긴 끝을 같은 방향끼리 잇고, 줄마다 좌표를 고르게 해 같은 굵기로 다시 그립니다. 부위 경계·실루엣은 예전 선 그림으로 만들어 값이 바뀌지 않습니다.
부위는 해치백(hatch)·세단(sedan)과 같고(예전 그림 기록 호환), 경계는 `accent-zones.json`·`accent-sedan-zones.json`.
(`glass-lamp.json` 의 `{"raw": 다각형}` 은 선이 끊겨 구역이 합쳐진 유리를 직접 칠할 때 씁니다.)

```
python3 -I accent.py hb OUT ../../src/modules/repair/car-art-accent.ts
python3 -I accent.py sd OUT ../../src/modules/repair/car-art-accent-sedan.ts
cp OUT/accent-*.svg ../../public/car/
python3 -I pillars.py ../../src/modules/repair/car-art-pillars.ts
node rast.cjs /tmp/car-png && python3 -I glass-lamp.py /tmp/car-png ../../src/modules/repair/car-art-mask.ts
```

## 그랜저(GN7·HG)

원본: hyundai-grandeur-2023.png(GN7, 흰 차·회색 선), hyundai-azera-2012.png(HG, 수출명 아제라, 갈색 차) — 대표가 올린 현대 그랜저 도면(2026-12-25). 저장소에는 넣지 않습니다.
엑센트보다 선을 깔끔하게 뽑습니다(대표 "선이 깔끔하지 않네"): 2배로 키워 가는 선을 두 문턱으로 찾고, 겹선·점선은 메워 한 줄로, 끊긴 끝은 잇고,
차 둘레는 원본의 차 모양 테두리(가우스로 혹 없앰)로 그립니다.
마지막에 가운데 줄을 줄 조각(skan)으로 나눠 짧은 외톨이·잔가지를 버리고, 줄마다 좌표를 가우스(σ=원본 5px)로 고르게 편 뒤 같은 굵기로 다시 그립니다(대표 "아직도 선이 울퉁불퉁하네", `smooth_draw`). pip install skan
선을 다시 뽑으면 `glass-lamp.json` 구역 번호도 다시 맞춥니다. GN7 옆모습 바퀴는 흐린 휠 무늬 대신 원으로 새로 그립니다. HG 위 모습은 앞이 오른쪽이라 180° 돌립니다.
부위는 세단(sedan)과 같고, 경계는 `grandeur-zones.json`·`grandeur-hg-zones.json`, 필러(A·B·C)는 `pillar-zones.json` 의 grandeur·grandeur_hg.

```
python3 -I grandeur.py gn OUT ../../src/modules/repair/car-art-grandeur.ts
python3 -I grandeur.py hg OUT ../../src/modules/repair/car-art-grandeur-hg.ts
cp OUT/grandeur-*.svg ../../public/car/
```

## 싼타페 세대별·팰리세이드

대표가 올린 도면(2026-12-25)으로 SUV 와 같은 부위의 그림을 세대별로 만듭니다. 원본은 저장소에 넣지 않습니다(프로젝트 파일 santafe-body/).
`santafe.py` 가 선화·실루엣·부위 구역(`santafe-*-zones.json`, `palisade-zones.json`)과 함께 유리·후미등·바퀴 자리(`OUT/*-glass-lamp.json`)도 만듭니다. 그 항목을 `glass-lamp.json` 에 옮긴 뒤 아래를 차례로 돌립니다.

```
python3 -I santafe.py cm  OUT ../../src/modules/repair/car-art-santafe-cm.ts    # hyundai-santafe-2006.png
python3 -I santafe.py tm  OUT ../../src/modules/repair/car-art-santafe-tm.ts    # hyundai-santafe-2021.png
python3 -I santafe.py mx5 OUT ../../src/modules/repair/car-art-santafe-mx5.ts   # hyundai-santafe-2023.png
python3 -I santafe.py dm OUT ../../src/modules/repair/car-art-santafe-dm.ts     # hyundai-santafe-dm.png (유리·등 자리는 glass-lamp.json 에서 선화 칸으로 손으로 잡음)
python3 -I santafe.py pal OUT ../../src/modules/repair/car-art-palisade.ts      # hyundai-palisade-2019.png
cp OUT/santafe-*-*.svg OUT/palisade-*.svg ../../public/car/
python3 -I pillars.py ../../src/modules/repair/car-art-pillars.ts
node rast.cjs /tmp/car-png && python3 -I glass-lamp.py /tmp/car-png ../../src/modules/repair/car-art-mask.ts
```

## 아반떼(CN7·CN7 부분변경)

원본: hyundai-avante-cn7.png(2021, 빨간 차), hyundai-avante-cn7fl.png(2024 부분변경, 회색 차) — 대표가 올린 현대 아반떼 도면(2026-12-25). 저장소에는 넣지 않습니다.
선은 카니발처럼 확대한 원본에서 경계선마다 지나는 점을 짚어 둔 자료(`avante-cn7-lines.txt`·`avante-cn7fl-lines.txt`)를 매끈한 곡선으로 그립니다
(대표 "후드와 범퍼, 그릴 등 경계선을 제대로 그려라", "부위별 경계선들이 끊기면 안되지"). 앞·뒤·위 모습은 절반만 적고 대칭으로 뒤집습니다. 바퀴는 원본에서 잰 원과 휜 살.
부위는 세단(sedan)과 같고, 경계는 `avante-cn7-zones.json`·`avante-cn7fl-zones.json`, 필러(A·B·C)는 `pillar-zones.json` 의 avante_cn7·avante_cn7fl.
유리·전조등·후미등·바퀴 자리는 스크립트가 원본에서 찾아 OUT/avante-*-glass-lamp.json 으로 내고, 그 값을 glass-lamp.json 에 넣습니다.

```
python3 -I avante.py cn7 OUT ../../src/modules/repair/car-art-avante-cn7.ts
python3 -I avante.py cn7fl OUT ../../src/modules/repair/car-art-avante-cn7fl.ts
cp OUT/avante-*.svg ../../public/car/
python3 -I pillars.py ../../src/modules/repair/car-art-pillars.ts
node rast.cjs /tmp/car-png && python3 -I glass-lamp.py /tmp/car-png ../../src/modules/repair/car-art-mask.ts
```

## 경계선과 주름선

손으로 짚은 선 자료(`…-lines.txt`)에서 줄 앞에 `= ` 를 붙이면 그 선은 **주름선**(부품 경계가 아니라 판이 꺾인 곳)입니다. 대칭(`one `·`~ `)보다 먼저 씁니다(`= ~ 10,20 30,40`).

- 주름선은 경계선 굵기의 70%·진하기 45%로 그립니다(`traced_lines.py` 의 `FOLD_W`·`FOLD_OP`, 2026-12-25 싼타페 DM 시안으로 정함). 값만 바꾸고 다시 만들면 모든 차에 적용됩니다.
- 선으로 그리는 차(카니발·엑센트·아반떼)는 SVG 에 `data-fold` 선이 따로 들어가고, 채운 모양 차(그랜저)는 주름선 자리를 가리개(mask)로 가리고 가는 주름선을 옅게 다시 그립니다.
- 부위 칸·차 모양·유리·램프 자리는 주름선을 나누기 전과 똑같습니다. `rast.cjs` 가 주름선을 예전처럼 경계선과 같은 선으로 찍어 `glass-lamp.py` 가 같은 칸을 셉니다.
- 그릴·램프 테두리, 문·후드·범퍼 사이 틈은 경계선이므로 `= ` 를 붙이지 않습니다.

## 예전 차형(손으로 짚은 선: 세단·SUV …)

원본 hyundai-elantra-2017.png 를 build.py 가 면마다 자른 그림(sedan-*.png) 위에서 선을 손으로 짚은 자료가 `sedan-lines.txt` 입니다(쓰는 법은 `lines_art.py` 머리, `= ` 주름선). `python3 -I build.py OUT` 뒤에 `python3 -I sedan.py ../../public/car [차형]` 로 선 자료가 있는 차형(sedan-lines.txt·suv-lines.txt …) 그림을 다시 그립니다. 자리·크기(viewBox = 자른 그림 × 3)가 예전과 같아 부위 구역은 그대로이고, 유리 구역 번호·바퀴 자리는 `glass-lamp.json` 에 새 그림 기준으로 적었습니다. 화물은 원본이 작아 ×6(sedan.py SCALE). 쿠페(coupe.py)·픽업 등 따로 만든 차형도 선 자료가 생기면 sedan.py 가 그림(SVG)만 대신 그리고, 부위 구역 TS 는 예전 스크립트 것을 그대로 씁니다 — 예전 스크립트를 다시 돌려 SVG 를 덮어쓰지 마세요.

## 참고 그림을 보고 새로 그린 차형(traced_car.py: 레이·그랜저 IG·쏘나타 LF·캐스퍼·K7 YG·K7 프리미어·티볼리·투싼 NX4·K8·셀토스·트랙스·트랙스 크로스오버·쏘렌토 MQ4·모델 3·스포티지 NQ5·쏘나타 DN8·코나 SX2·코나 OS·G80 DH·K5 DL3·K5 JF·아이오닉 5·모닝 JA·스파크 M300·5시리즈 G30·아반떼 MD·SM6·G70·코란도 C300·GV70·베뉴·GV80)

모드마다 면 그림 `<이름>-side/top/front/rear.png`(저장소에는 넣지 않음)과 손으로 짚은 선 `<이름>-lines.txt`(좌표 = 면 그림 화소), 부위 경계 `<이름>-zones.json`.
레이(ray, 해치백과 같은 부위), 그랜저 IG(ig → grandeur-ig, 세단과 같은 부위), 쏘나타 LF(lf → sonata-lf, 세단과 같은 부위), 캐스퍼(casper, SUV와 같은 부위), K7 YG(k7 → k7-yg)·K7 프리미어(k7p → k7-premier, 세단과 같은 부위), 티볼리(tivoli, SUV와 같은 부위, 2020 그림을 전 연식에), 투싼 NX4(nx4 → tucson-nx4)·셀토스(seltos, 2023 부분변경 그림을 전 연식에)·트랙스 1세대(trax, 2017 부분변경 그림)·트랙스 크로스오버(trc → trax-crossover, SUV와 같은 부위), K8(k8, 세단과 같은 부위), 쏘렌토 MQ4(mq4 → sorento-mq4)·스포티지 NQ5(nq5 → sportage-nq5)·코나 SX2(sx2 → kona-sx2)·코나 OS(kos → kona-os, SUV와 같은 부위), 모델 3(md3 → model3)·쏘나타 DN8(dn8 → sonata-dn8, 디 엣지 그림을 전 연식에)·G80 DH(dh → g80-dh, 세단과 같은 부위), K5 DL3(dl3 → k5-dl3)·K5 JF(jf → k5-jf, 2016 부분변경 전 그림, 세단과 같은 부위), 아이오닉 5(iq5 → ioniq5, SUV와 같은 부위, 회색 휠 아치·사이드실 몰딩은 trim), 모닝 JA(ja → morning-ja, 2021 GT라인 그림)·스파크 M300(sp → spark-m300, 해치백과 같은 부위), 5시리즈 G30(g30 → bmw5-g30, 2017 그림)·아반떼 MD(md → avante-md, 2014 부분변경 그림)·SM6(sm6, 탈리스만 2019 그림)·G70(g70, 2021 부분변경 그림, 세단과 같은 부위), 코란도 C300(kr → korando-c300)·GV70(gv7 → gv70)·베뉴(vn → venue)·GV80(gv8 → gv80, 2024 부분변경 그림, SUV와 같은 부위). 옆모습 바퀴집(타이어와 휠 아치 사이)은 glass-lamp.py 가 찾아 mask "well"(짙은 회색)로 칠하고(옆모습에 "well": [구역 번호] 를 적으면 그 칸을 통째로, 빈 목록이면 바퀴집 칸 없음 — 클래딩이 타이어에 붙은 차; "arch": "trim"|"body" 는 휠 아치 몰딩 색 기준이고 `python3 -I band-check.py /tmp/car-png ../../src/modules/repair/car-art-mask.ts` 가 어긋난 칸을 찾음), tire-zones.py 가 그 자리를 앞펜더·뒤펜더 부위로 넣습니다. 칠하지 않은 검은 플라스틱(휠 아치·문 아래·범퍼 아래 클래딩)은 glass-lamp.json 의 "trim"(구역 번호, --label 로 고름)에 적으면 mask "trim"(짙은 회색)으로 칠합니다. 부위는 그대로이고 그림 색만 다릅니다(투싼 NX4·셀토스·트랙스·트랙스 크로스오버, 실제 차 사진 보고 고름).

```
python3 -I traced_car.py ray OUT ../../src/modules/repair/car-art-ray.ts && cp OUT/ray-*.svg ../../public/car/
python3 -I traced_car.py ig OUT ../../src/modules/repair/car-art-grandeur-ig.ts && cp OUT/grandeur-ig-*.svg ../../public/car/
python3 -I traced_car.py lf OUT ../../src/modules/repair/car-art-sonata-lf.ts && cp OUT/sonata-lf-*.svg ../../public/car/
python3 -I traced_car.py casper OUT ../../src/modules/repair/car-art-casper.ts && cp OUT/casper-*.svg ../../public/car/
python3 -I traced_car.py k7 OUT ../../src/modules/repair/car-art-k7-yg.ts && cp OUT/k7-yg-*.svg ../../public/car/
python3 -I traced_car.py k7p OUT ../../src/modules/repair/car-art-k7-premier.ts && cp OUT/k7-premier-*.svg ../../public/car/
python3 -I traced_car.py tivoli OUT ../../src/modules/repair/car-art-tivoli.ts && cp OUT/tivoli-*.svg ../../public/car/
python3 -I traced_car.py nx4 OUT ../../src/modules/repair/car-art-tucson-nx4.ts && cp OUT/tucson-nx4-*.svg ../../public/car/
python3 -I traced_car.py k8 OUT ../../src/modules/repair/car-art-k8.ts && cp OUT/k8-*.svg ../../public/car/
python3 -I traced_car.py seltos OUT ../../src/modules/repair/car-art-seltos.ts && cp OUT/seltos-*.svg ../../public/car/
python3 -I traced_car.py trax OUT ../../src/modules/repair/car-art-trax.ts && cp OUT/trax-*.svg ../../public/car/
python3 -I traced_car.py trc OUT ../../src/modules/repair/car-art-trax-crossover.ts && cp OUT/trax-crossover-*.svg ../../public/car/
python3 -I traced_car.py mq4 OUT ../../src/modules/repair/car-art-sorento-mq4.ts && cp OUT/sorento-mq4-*.svg ../../public/car/
python3 -I traced_car.py md3 OUT ../../src/modules/repair/car-art-model3.ts && cp OUT/model3-*.svg ../../public/car/
python3 -I traced_car.py nq5 OUT ../../src/modules/repair/car-art-sportage-nq5.ts && cp OUT/sportage-nq5-*.svg ../../public/car/
python3 -I traced_car.py dn8 OUT ../../src/modules/repair/car-art-sonata-dn8.ts && cp OUT/sonata-dn8-*.svg ../../public/car/
python3 -I traced_car.py sx2 OUT ../../src/modules/repair/car-art-kona-sx2.ts && cp OUT/kona-sx2-*.svg ../../public/car/
python3 -I traced_car.py kos OUT ../../src/modules/repair/car-art-kona-os.ts && cp OUT/kona-os-*.svg ../../public/car/
python3 -I traced_car.py dh OUT ../../src/modules/repair/car-art-g80-dh.ts && cp OUT/g80-dh-*.svg ../../public/car/
python3 -I traced_car.py dl3 OUT ../../src/modules/repair/car-art-k5-dl3.ts && cp OUT/k5-dl3-*.svg ../../public/car/
python3 -I traced_car.py jf OUT ../../src/modules/repair/car-art-k5-jf.ts && cp OUT/k5-jf-*.svg ../../public/car/
python3 -I traced_car.py iq5 OUT ../../src/modules/repair/car-art-ioniq5.ts && cp OUT/ioniq5-*.svg ../../public/car/
python3 -I traced_car.py ja OUT ../../src/modules/repair/car-art-morning-ja.ts && cp OUT/morning-ja-*.svg ../../public/car/
python3 -I traced_car.py sp OUT ../../src/modules/repair/car-art-spark-m300.ts && cp OUT/spark-m300-*.svg ../../public/car/
python3 -I traced_car.py g30 OUT ../../src/modules/repair/car-art-bmw5-g30.ts && cp OUT/bmw5-g30-*.svg ../../public/car/
python3 -I traced_car.py md OUT ../../src/modules/repair/car-art-avante-md.ts && cp OUT/avante-md-*.svg ../../public/car/
python3 -I traced_car.py sm6 OUT ../../src/modules/repair/car-art-sm6.ts && cp OUT/sm6-*.svg ../../public/car/
python3 -I traced_car.py g70 OUT ../../src/modules/repair/car-art-g70.ts && cp OUT/g70-*.svg ../../public/car/
python3 -I traced_car.py kr OUT ../../src/modules/repair/car-art-korando-c300.ts && cp OUT/korando-c300-*.svg ../../public/car/
python3 -I traced_car.py gv7 OUT ../../src/modules/repair/car-art-gv70.ts && cp OUT/gv70-*.svg ../../public/car/
python3 -I traced_car.py vn OUT ../../src/modules/repair/car-art-venue.ts && cp OUT/venue-*.svg ../../public/car/
python3 -I traced_car.py gv8 OUT ../../src/modules/repair/car-art-gv80.ts && cp OUT/gv80-*.svg ../../public/car/
python3 -I pillars.py ../../src/modules/repair/car-art-pillars.ts
node rast.cjs /tmp/car-png && python3 -I glass-lamp.py /tmp/car-png ../../src/modules/repair/car-art-mask.ts
```

## 타이어·빈틈 정리(tire-zones.py, 2026-12-25)
차형 TS 를 어느 스크립트로든 다시 만들면 맨 끝에 한 번 돌린다(모든 차형 공통):
```
node rast.cjs /tmp/car-png
cd ../../src/modules/repair
python3 -I ../../../scripts/car-art/tire-zones.py --png /tmp/car-png $(ls car-art-*.ts | grep -v -e mask -e frame -e pillars -e cut)
```
- 앞·뒷모습 타이어(car-art-mask.ts)를 범퍼 칸에서 빼 바퀴 칸으로.
- 차 모양(sil)을 선화 바깥선까지 넓히고, 앞·뒤·위 모습에서 어느 부위에도 안 든 빈틈을 가장 많이 맞닿은 부위에 붙인다(바퀴는 맨 나중, 앞·뒤는 범퍼 먼저).
- 예전 차형(세단·해치백·SUV·승합·화물·픽업)은 화면 범퍼가 CUT_ZONES 모양이다: CUT_ZONES 비움 → 위 명령 → `npx tsx scripts/car-art/dump-views.ts > /tmp/views.json` → `python3 -I cut-zones.py /tmp/views.json ../../src/modules/repair/car-art-cut-zones.ts` → car-art-data.ts·car-art-pickup.ts 에 위 명령 한 번 더 → pillars.py.
