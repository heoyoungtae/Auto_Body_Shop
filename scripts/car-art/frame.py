# 안쪽 골격 그림(위에서 본 골격도) 만들기: 부위 구역(ts)과 선화(svg)를 같이 만든다
import json, os
ROOT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..')
W,H=470,200
def rect(x0,x1,y0,y1): return f"M{x0} {y0} H{x1} V{y1} H{x0} Z",[x0,y0,x1-x0,y1-y0]
P=[]
def add(part,d_box,short):
    d,box=d_box; P.append((part,d,box,short))
add("front_panel",rect(14,26,28,172),"")
add("radiator_support",rect(26,40,40,160),"")
add("cross_member",rect(40,54,52,148),"")
add("r_f_member",rect(54,150,56,72),"앞 사이드 멤버")
add("l_f_member",rect(54,150,128,144),"앞 사이드 멤버")
add("r_f_wheelhouse",rect(64,128,10,46),"앞 휠하우스")
add("l_f_wheelhouse",rect(64,128,154,190),"앞 휠하우스")
add("r_inside",("M54 46 H128 V10 H150 V56 H54 Z",[54,10,96,46]),"")
add("l_inside",("M54 144 H150 V190 H128 V154 H54 Z",[54,144,96,46]),"")
add("dash_panel",rect(150,166,20,180),"")
add("floor_panel",rect(166,318,20,180),"플로어 패널")
add("package_tray",rect(318,334,30,170),"")
add("r_r_wheelhouse",rect(342,402,10,46),"뒤 휠하우스")
add("l_r_wheelhouse",rect(342,402,154,190),"뒤 휠하우스")
add("r_r_member",rect(334,446,56,72),"뒤 사이드 멤버")
add("l_r_member",rect(334,446,128,144),"뒤 사이드 멤버")
add("trunk_floor",rect(334,446,72,128),"트렁크 플로어")
add("rear_panel",rect(446,458,28,172),"")
sil="M48 6 H422 Q462 6 462 46 V154 Q462 194 422 194 H48 Q8 194 8 154 V46 Q8 6 48 6 Z"
# svg 선화: 차형 묶음마다 없는 부위는 선·이름을 빼고 그린다
#  frame-sedan.svg(세단·쿠페: 전부), frame.svg(패키지 트레이 없음), frame-cargo.svg(화물·픽업: 패키지 트레이·트렁크 플로어 없음)
VERT = [("front_panel",20,"프론트 패널"),("radiator_support",33,"라디에이터 서포트"),("cross_member",47,"크로스 멤버"),("dash_panel",158,"대시 패널"),("package_tray",326,"패키지 트레이"),("rear_panel",452,"리어 패널")]
def art(skip):
    out=[f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">',
         f'<path d="{sil}" fill="none" stroke="#000" stroke-width="1.2" stroke-dasharray="5 4"/>']
    for part,d,box,short in P:
        if part in skip: continue
        out.append(f'<path d="{d}" fill="none" stroke="#000" stroke-width="1.1"/>')
        if short:
            x=box[0]+box[2]/2; y=box[1]+box[3]/2+3.5
            out.append(f'<text x="{x}" y="{y}" font-family="sans-serif" font-size="9" text-anchor="middle">{short}</text>')
    for part,x,lab in VERT:
        if part in skip: continue
        out.append(f'<text x="{x}" y="100" font-family="sans-serif" font-size="8" text-anchor="middle" dominant-baseline="central" transform="rotate(-90 {x} 100)">{lab}</text>')
    for y in (28,172):
        out.append(f'<text x="139" y="{y}" font-family="sans-serif" font-size="7" text-anchor="middle" dominant-baseline="central" transform="rotate(-90 139 {y})">인사이드</text>')
    out.append('<text x="102" y="103" font-family="sans-serif" font-size="9" text-anchor="middle" fill="#000" opacity="0.6">엔진룸</text>')
    out.append('</svg>')
    return "\n".join(out)
for name,skip in (("frame-sedan",()),("frame",("package_tray",)),("frame-cargo",("package_tray","trunk_floor"))):
    open(os.path.join(ROOT,f'public/car/{name}.svg'),'w').write(art(skip))
ts=['// 안쪽 골격 그림(위에서 본 골격도, 대표 2026-12-10 "가능한 한 모든 부위를 예상해 만들어 두라").',
    '// 법정 성능·상태점검기록부의 라디에이터 서포트(외판 1랭크)와 주요 골격(A·B·C랭크)을 겉 그림에서 보이지 않으므로 따로 그린다.',
    '// 모든 차형이 같은 그림을 쓰고, 없는 부위(패키지 트레이: 세단·쿠페만, 트렁크 플로어: 화물·픽업 없음)는 차형에서 뺀다(선화도 따로).',
    '// scripts/car-art/frame.py 로 만든다(선화 public/car/frame.svg 와 같이).',
    'import type { Shape } from "./body-map";','',
    f'export const FRAME_SIL = "{sil}";',
    '/** 차형 묶음별 선화: 세단·쿠페(전부) / 그 밖(패키지 트레이 없음) / 화물·픽업(트렁크 플로어도 없음) */',
    'export const frameArt = (kind: "sedan" | "other" | "cargo") => ({ img: kind === "sedan" ? "/car/frame-sedan.svg" : kind === "cargo" ? "/car/frame-cargo.svg" : "/car/frame.svg", x: 0, y: 0, w: 470, h: 200 });',
    'export const FRAME_SHAPES: Shape[] = [']
for part,d,box,short in P:
    ts.append(f'  {{ part: "{part}", d: "{d}", box: {json.dumps(box)} }},')
ts.append('];')
open(os.path.join(ROOT,'src/modules/repair/car-art-frame.ts'),'w').write("\n".join(ts)+"\n")
