"use client";
// 교환/판금 그림(대표 2026-12-14 "상품화 앱 이미지로 맞추는 것"): 상품화 앱 결과보고서와 같은 배치의 한 장.
// 가운데 위에서 본 모습(앞이 위), 왼쪽 운전석 옆모습·오른쪽 조수석 옆모습(앞이 위, 바퀴가 바깥), 위에 앞모습·아래에 뒷모습.
// 그림은 우리 차 도면(public/car, GetOutlines CC BY 4.0)을 돌려 놓은 것이다(상품화 앱 그림 파일은 쓰지 않음).
// 동그라미 15개 = 상품화 앱 15곳. 동그라미나 부위 판을 누르면 고른다.
import { useId } from "react";
import { cellPoint, viewDefsOf, type BodyType, type Shape, type ViewDef } from "@/modules/repair/body-map";
import { ACC_COLOR, ACC_PARTS, ACC_SIGN, type AccMark } from "@/modules/repair/accident-repairs";

const GAP = 26;
const EMPTY_FILL = "#e7f6ec";
const EMPTY_LINE = "#2fb36b";

/** 면 좌표 → 그림 좌표 */
type Tf = { svg: string; at: (x: number, y: number) => [number, number] };

export function AccCar({ marks, picked, onPick, body = "sedan", locked, diff }: { marks: AccMark[]; picked: string | null; onPick: (sp: string) => void; body?: BodyType; locked?: boolean; diff?: ReadonlySet<string> }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const defs = viewDefsOf(body);
  const d = (v: string) => defs.find((x) => x.view === v)!;
  const L = d("left"), R = d("right"), T = d("top"), F = d("front"), B = d("rear");
  // 위에서 본 모습을 시계 방향으로 돌림: 폭 = T.h, 높이 = T.w
  const s = T.h / F.w; // 앞·뒷모습을 위 모습 폭에 맞춤
  // 앞·뒷모습은 선화가 있는 곳만큼만 자리(면 상자 위아래 빈 곳을 뺌)
  const fy0 = F.art.y * s, fh = F.art.h * s, by0 = B.art.y * s, bh = B.art.h * s;
  const sideW = L.h * 0.9, sideH = L.w * 0.9;
  const colX = sideW + GAP;
  const topY = fh + GAP * 0.6;
  const W = colX * 2 + T.h;
  const H = topY + T.w + GAP * 0.6 + bh;
  const sideY = topY + (T.w - sideH) / 2;
  const k = 0.9;
  const tfs: Record<string, Tf> = {
    // 운전석: 시계 방향 90°(앞이 위, 지붕이 안쪽)
    left: { svg: `translate(${sideW},${sideY}) scale(${k}) rotate(90)`, at: (x, y) => [sideW - y * k, sideY + x * k] },
    // 조수석: 가로·세로 바꿈(원래 그림을 뒤집어 그리는 면이라 이렇게 하면 앞이 위, 지붕이 안쪽)
    right: { svg: `translate(${colX + T.h + GAP},${sideY}) scale(${k}) matrix(0,1,1,0,0,0)`, at: (x, y) => [colX + T.h + GAP + y * k, sideY + x * k] },
    top: { svg: `translate(${colX + T.h},${topY}) rotate(90)`, at: (x, y) => [colX + T.h - y, topY + x] },
    front: { svg: `translate(${colX},${-fy0}) scale(${s})`, at: (x, y) => [colX + x * s, y * s - fy0] },
    rear: { svg: `translate(${colX},${topY + T.w + GAP * 0.6 - by0}) scale(${s})`, at: (x, y) => [colX + x * s, topY + T.w + GAP * 0.6 - by0 + y * s] },
  };
  const viewOf: Record<string, ViewDef> = { left: L, right: R, top: T, front: F, rear: B };
  // 부위마다 어느 면에 동그라미를 둘지(상품화 앱과 같게: 범퍼는 앞·뒷모습, 본넷·루프·트렁크는 위, 나머지는 옆)
  const faceOf = (ours: string) => (ours === "f_bumper" ? "front" : ours === "r_bumper" ? "rear" : ours === "hood" || ours === "roof" || ours === "trunk" ? "top" : ours.startsWith("l_") ? "left" : "right");
  const mark = (sp: string) => marks.find((m) => m.part === sp)?.repair ?? null;
  const shapeOf = (v: ViewDef, part: string): Shape | undefined => v.shapes.find((x) => x.part === part);
  return (
    <svg viewBox={`-4 -4 ${W + 8} ${H + 8}`} className="car-map mx-auto block h-auto w-full max-w-[440px] select-none" role="img" aria-label="교환/판금 부위">
      <defs>
        <filter id={`${uid}-ink`} colorInterpolationFilters="sRGB">
          <feFlood className="cm-ink" />
          <feComposite in2="SourceAlpha" operator="in" />
        </filter>
      </defs>
      {(["left", "right", "top", "front", "rear"] as const).map((f) => {
        const v = viewOf[f];
        return (
          <g key={f} transform={tfs[f].svg}>
            {/* 누를 수 있는 판(15곳만), 고른 판은 파랗게 */}
            {ACC_PARTS.filter((p) => faceOf(p.ours) === f).map((p) => {
              const sh = shapeOf(v, p.ours);
              return sh ? <path key={p.sp} d={sh.d} className={`cm-part ${locked ? "" : "cm-pick"}`} fill={picked === p.sp ? "var(--accent-soft)" : "transparent"} stroke={picked === p.sp ? "var(--accent)" : "transparent"} strokeWidth={2} onClick={() => !locked && onPick(p.sp)} /> : null;
            })}
            <image href={v.art.img} x={v.art.x} y={v.art.y} width={v.art.w} height={v.art.h} preserveAspectRatio="none" className="cm-art" filter={`url(#${uid}-ink)`} aria-hidden="true" />
          </g>
        );
      })}
      {ACC_PARTS.map((p) => {
        const f = faceOf(p.ours);
        const sh = shapeOf(viewOf[f], p.ours);
        if (!sh) return null;
        const [cx, cy] = tfs[f].at(...cellPoint(sh, 4));
        const r = mark(p.sp);
        const off = diff?.has(p.sp);
        return (
          <g key={p.sp} transform={`translate(${cx},${cy})`} onClick={() => !locked && onPick(p.sp)} className={locked ? "" : "cursor-pointer"} role="button" aria-label={p.label}>
            <title>{p.label}</title>
            {/* 상품화 앱 값과 다른 부위: 주황 점선 테두리(대표 2026-12-14) */}
            {off && <circle r={23} fill="none" stroke="#f76b15" strokeWidth={3} strokeDasharray="5 4" />}
            <circle r={17} fill={r ? ACC_COLOR[r] : EMPTY_FILL} stroke={picked === p.sp ? "var(--accent)" : r ? "#fff" : EMPTY_LINE} strokeWidth={picked === p.sp ? 4 : 2} opacity={r ? 1 : 0.85} />
            {r && (
              <text textAnchor="middle" dominantBaseline="central" fontSize={18} fontWeight={800} fill="#fff">
                {ACC_SIGN[r]}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
