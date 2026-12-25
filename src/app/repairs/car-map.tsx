"use client";
// 차량 전개도 그림(차형별 다섯 면: 세단·해치백·3도어·SUV·승합·화물 등). 부위를 누르면 그 부위·면·3×3 칸을 알려 준다.
// 표시(pins: 동그라미 기호)와 칠(fills: 칸을 부드럽게 칠함)을 받아 그린다. 입고 도면·진단·견적이 같이 쓴다.
// 그리는 순서: 부위 구역(옅은 바탕) → 칠 → 실제 차 선화(public/car/*.svg, 누르기는 통과) → 칸 선 → 기호.
import { useId, useState } from "react";
import {
  ATTACH_LABEL,
  type BodyType,
  type CarLook,
  cellAt,
  cellPoint,
  cellRect,
  MAP_H,
  MAP_H_FRAME,
  MAP_W,
  partLabel,
  viewDefsOf,
  VIEW_HINT,
  VIEW_LABEL,
  type Shape,
  type View,
  type ViewDef,
} from "@/modules/repair/body-map";
import { ART_MASK } from "@/modules/repair/car-art-mask";
import { inkOf, tireOf } from "@/modules/repair/car-paint";
import { placePins } from "@/modules/repair/pin-place";
import { lookNow } from "@/modules/repair/method-reg";

/** 표시 모양: 색을 못 구분해도 손상 종류를 알 수 있게(상담 그림, 대표 결정 2026-11-19) */
export type PinShape = "circle" | "square" | "diamond" | "hexagon" | "rounded" | "pill";
export type MapPin = { key: string; part: string; view: View; cell: number; color: string; text: string; title: string; shape?: PinShape; onClick?: () => void; /** 칸 대신 부위 상자 안 자리(비율 x,y) — 작은 부품 뗀 자리 */ at?: [number, number]; /** 작업 조각 색(수리 방법 나눠 칠함, 대표 2026-12-12): 주면 바탕 대신 조각으로 칠하고 숫자는 가운데 원에 */ pie?: string[]; /** 세부 부위에만 하는 작업 색(도어 캐치/트림 탈부착 등): 번호 오른쪽 위 작은 점(대표 2026-12-21) */ dots?: string[] };

/** 그림 위 번호 원 크기 배율(대표 2026-12-15 "차량 이미지 위 원은 좀 더 커도, 전체적으로") — 모든 차 그림에 함께 */
const PIN_SCALE = 1.5;
/** 나눠 칠한 번호 바탕 반지름: 조각이 셋 이상이면 원을 조금 키운다(대표 2026-12-12 "색이 안보이면 원을 조금 키워도") */
const pieR = (shape: PinShape, n: number) => (shape === "pill" ? 10.5 : n >= 3 ? 12 : 10.5);
/** 그림 위에서 표시가 차지하는 반너비·반높이(배율·테두리 포함) — 서로 겹치지 않게 자리 잡을 때 */
const pinHalf = (p: MapPin) => {
  const shape = p.shape ?? "circle";
  const r = p.pie ? pieR(shape, p.pie.length) + 1.8 : 9;
  const k = { circle: 1, square: 0.9, rounded: 0.92, diamond: 1.18, hexagon: 1.05, pill: 1 }[shape];
  const edge = p.pie ? 0 : 1;
  return { hw: (r * (shape === "pill" ? 1.85 : k) + edge) * PIN_SCALE, hh: (r * k + edge) * PIN_SCALE };
};

/** 표시 바탕(가운데가 0,0, 반지름 r) */
export function PinBack({ shape = "circle", r = 9, color, className }: { shape?: PinShape; r?: number; color: string; className?: string }) {
  if (shape === "square") return <rect x={-r * 0.9} y={-r * 0.9} width={r * 1.8} height={r * 1.8} fill={color} className={className} />;
  // 글자 둘(예: '차체')이 들어가는 길쭉한 표시(작업 그림, 대표 2026-12-07)
  if (shape === "pill") return <rect x={-r * 1.85} y={-r} width={r * 3.7} height={r * 2} rx={r} fill={color} className={className} />;
  if (shape === "rounded") return <rect x={-r * 0.92} y={-r * 0.92} width={r * 1.84} height={r * 1.84} rx={r * 0.5} fill={color} className={className} />;
  if (shape === "diamond") return <polygon points={`0,${-r * 1.18} ${r * 1.18},0 0,${r * 1.18} ${-r * 1.18},0`} fill={color} className={className} />;
  if (shape === "hexagon") {
    const pts = [0, 1, 2, 3, 4, 5].map((i) => `${(r * 1.05 * Math.cos((Math.PI / 3) * i)).toFixed(2)},${(r * 1.05 * Math.sin((Math.PI / 3) * i)).toFixed(2)}`).join(" ");
    return <polygon points={pts} fill={color} className={className} />;
  }
  return <circle r={r} fill={color} className={className} />;
}
/** 작업 나눠 칠한 번호(대표 2026-12-12 "나눠 칠함"): 바탕색 따라 테두리(글자색), 작업 색 조각, 가운데 원에 숫자 */
export function PinPie({ id, shape = "circle", colors, text, r: rr, dots = [] }: { id: string; shape?: PinShape; colors: string[]; text?: string; r?: number; /** 세부 부위에만 하는 작업 색: 오른쪽 위 작은 점(대표 2026-12-21 "부위를 탈부착하는 것처럼 보인다") */ dots?: string[] }) {
  const n = Math.max(1, colors.length);
  const r = rr ?? pieR(shape, n);
  const R = r * 1.3;
  const wedge = (i: number) => {
    const a0 = (i / n) * 2 * Math.PI - Math.PI / 2;
    const a1 = ((i + 1) / n) * 2 * Math.PI - Math.PI / 2;
    const p = (a: number) => `${(R * Math.cos(a)).toFixed(2)},${(R * Math.sin(a)).toFixed(2)}`;
    return `M0,0 L${p(a0)} A${R},${R} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p(a1)} Z`;
  };
  return (
    <g>
      <PinBack shape={shape} r={r + 1.8} color="var(--fg)" />
      <PinBack shape={shape} r={r + 0.6} color="var(--surface, #fff)" />
      <clipPath id={id}>
        <PinBack shape={shape} r={r} color="#000" />
      </clipPath>
      {/* 길쭉한 딱지(차체)는 부채꼴 대신 세로 띠로 나눠 칠한다(대표 2026-12-15 "차체도 색을 넣어라") */}
      <g clipPath={`url(#${id})`}>{n === 1 ? <PinBack shape={shape} r={r} color={colors[0]} /> : shape === "pill" ? colors.map((c, i) => <rect key={i} x={-r * 1.85 + (i * r * 3.7) / n} y={-r} width={(r * 3.7) / n + 0.3} height={r * 2} fill={c} />) : colors.map((c, i) => <path key={i} d={wedge(i)} fill={c} />)}</g>
      <PinBack shape={shape} r={r * 0.62} color="var(--surface, #fff)" />
      {text != null && (
        <text y={3.4} textAnchor="middle" fontSize={9.5} fontWeight={800} fill="var(--fg)" pointerEvents="none">
          {text}
        </text>
      )}
      {dots.map((c, i) => {
        // 오른쪽 위(-45°)부터 시계 방향으로 비켜 놓는다
        const a = ((-45 + i * 40) * Math.PI) / 180;
        const d = r + 1.2;
        return (
          <g key={i} transform={`translate(${(d * Math.cos(a)).toFixed(2)},${(d * Math.sin(a)).toFixed(2)})`}>
            <circle r={r * 0.42 + 1.2} fill="var(--fg)" />
            <circle r={r * 0.42} fill={c} />
          </g>
        );
      })}
    </g>
  );
}
/** 범례·단추용 작은 모양 */
export function PinIcon({ shape, color, size = 14 }: { shape?: PinShape; color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="-11 -11 22 22" aria-hidden className="shrink-0">
      <PinBack shape={shape} color={color} />
    </svg>
  );
}
/** view 를 주면 그 면의 칸만, 안 주면 부위가 나오는 모든 면을 옅게 칠한다. cells 가 비면 부위 전체 */
/** 떼어 낸 부위(범퍼 등) 자리에서 바퀴(타이어·휠)를 빼는 덮개. 오려 낸 모양(cut)이 없는 차형은 부위 구역이 바퀴까지 덮어
 *  앞범퍼를 떼면 바퀴까지 떨어진 것처럼 보였다(대표 2026-12-25 "앞범퍼인데 바퀴까지 떨어졌네"). 선화의 타이어·휠 모양(ART_MASK)을 검게 뺀다. */
export function WheelHole({ id, art }: { id: string; art: { img: string; x: number; y: number; w: number; h: number } }) {
  const m = ART_MASK[art.img];
  if (!m) return null;
  return (
    <mask id={id} maskUnits="userSpaceOnUse" x={-2000} y={-2000} width={6000} height={6000}>
      <rect x={-2000} y={-2000} width={6000} height={6000} fill="white" />
      <svg x={art.x} y={art.y} width={art.w} height={art.h} viewBox={`0 0 ${m.w} ${m.h}`} preserveAspectRatio="none" overflow="visible">
        <path d={m.tire} fill="black" />
        <path d={m.rim} fill="black" />
      </svg>
    </mask>
  );
}

export type MapFill = { part: string; view?: View | null; cells: number[]; color: string; strength?: number; /** 빗금: 파츠를 떼어 낸 자리(차체). 선화 위에 덮어 그 부품 선을 가린다(작업 그림, 대표 2026-12-07) */ hatch?: boolean; /** 빗금을 부위 전체가 아니라 상자 안 작은 자리(비율 x,y,w,h)에만 — 도어캐치 등 작은 부품 뗀 자리 */ spot?: [number, number, number, number] };

const FACES: ("all" | View)[] = ["all", "front", "left", "top", "right", "rear", "frame"];
const FACE_LABEL = { all: "전체", front: "앞", left: "운전석", top: "위", right: "조수석", rear: "뒤", frame: "골격" } as const;

/** 면 안 좌표 → 전체 그림 좌표(오른쪽 옆은 좌우가 뒤집혀 있다) */
const toMap = (v: ViewDef, x: number, y: number) => ({ x: v.x + (v.flip ? v.w - x : x), y: v.y + y });

/** 한 면만 볼 때 보이는 범위 [x, y, 너비, 높이] */
const faceBox = (v: ViewDef) => [v.x - 14, v.y - 30, v.w + 28, v.h + 40];

/** 출처 글을 적지 않는 차형(대표가 올린 도면) */
const NO_CREDIT = new Set<string>(["minivan", "accent", "accent_sedan", "grandeur", "grandeur_hg", "grandeur_ig", "sonata_lf", "k7_yg", "k7_premier", "casper", "tivoli", "trax_crossover", "trax", "seltos", "k8", "tucson_nx4", "avante_cn7", "avante_cn7fl", "santafe_cm", "santafe_tm", "santafe_mx5", "santafe_dm", "palisade", "ray"]);

export function CarMap({
  pins = [],
  fills = [],
  selected,
  highlight = [],
  onPick,
  canPick,
  label = "차량 전개도",
  className = "",
  car,
  plain = false,
  face: faceIn,
  onFace,
}: {
  pins?: MapPin[];
  fills?: MapFill[];
  /** 고르는 중인 부위·면·칸: 테두리와 칸 선을 보여 준다 */
  selected?: { part: string; view: View | null; cells: number[] } | null;
  /** 밖(견적 줄 등)에서 가리킨 부위 */
  highlight?: string[];
  onPick?: (part: string, view: View, cell: number) => void;
  /** 지금 고른 기호로 찍을 수 있는 부위인가(아니면 흐리게·못 누름. 예: 휠 긁힘은 바퀴만) */
  canPick?: (part: string) => boolean;
  label?: string;
  className?: string;
  /** 차형·부착물(vehicle → carOf). 없으면 세단 */
  car?: CarLook;
  /** 인쇄용: 면 단추를 숨긴다 */
  plain?: boolean;
  /** 보는 면을 밖에서 정할 때(견적 줄에 손대면 그 면으로). 없으면 그림이 스스로 기억한다 */
  face?: "all" | View;
  onFace?: (f: "all" | View) => void;
}) {
  const body: BodyType = car?.body ?? "sedan";
  const attach = car?.attach ?? [];
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const ALL_DEFS = viewDefsOf(body);
  const [ownFace, setOwnFace] = useState<"all" | View>("all");
  const face = faceIn ?? ownFace;
  const setFace = (f: "all" | View) => (onFace ? onFace(f) : setOwnFace(f));
  // 다섯 그림 중 표시(번호·칠·빗금·고른 부위)가 하나도 없는 그림은 통째로 흐리게(대표 2026-12-07, 모든 차 그림). 표시가 아예 없으면 모두 그대로
  const marked = (v: ViewDef) =>
    pins.some((p) => p.view === v.view && v.shapes.some((s) => s.part === p.part)) ||
    fills.some((f) => (!f.view || f.view === v.view) && v.shapes.some((s) => s.part === f.part)) ||
    (!!selected && (!selected.view || selected.view === v.view) && v.shapes.some((s) => s.part === selected.part)) ||
    highlight.some((h) => v.shapes.some((s) => s.part === h));
  // 안쪽 골격(대표 2026-12-10)은 '골격' 면을 고르거나 골격 부위에 표시가 있을 때만 그린다(겉 그림만 볼 때 공간을 쓰지 않게)
  const frameDef = ALL_DEFS.find((d) => d.view === "frame");
  const showFrame = face === "frame" || (face === "all" && !!frameDef && marked(frameDef));
  const VIEW_DEFS = showFrame ? ALL_DEFS : ALL_DEFS.filter((d) => d.view !== "frame");
  const vb = face === "all" ? `0 0 ${MAP_W} ${showFrame ? MAP_H_FRAME : MAP_H}` : (() => { const v = ALL_DEFS.find((d) => d.view === face)!; return faceBox(v).join(" "); })();
  const anyMarked = VIEW_DEFS.some(marked);
  const pick = (e: React.MouseEvent<SVGPathElement> | React.KeyboardEvent<SVGPathElement>, v: ViewDef, s: Shape) => {
    if (!onPick || (canPick && !canPick(s.part))) return;
    let cell = 4;
    if ("clientX" in e && e.clientX) {
      const ctm = e.currentTarget.getScreenCTM();
      if (ctm) {
        const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
        cell = cellAt(s.box, p.x, p.y);
      }
    }
    onPick(s.part, v.view, cell);
  };

  return (
    <div className={`min-w-0 ${className}`}>
      <div className="mb-1.5 flex flex-wrap gap-1" role="group" aria-label="볼 면">
        {!plain && FACES.map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={face === f}
            onClick={() => setFace(f)}
            className={`min-h-8 rounded-full border px-3 text-xs ${face === f ? "border-[var(--fg)] bg-[var(--fg)] text-[var(--bg)]" : "border-[var(--line-strong)] hover:bg-[var(--surface-2)]"}`}
          >
            {FACE_LABEL[f]}
          </button>
        ))}
        {attach.length > 0 && (
          <span className="ml-auto flex flex-wrap items-center gap-1 text-xs text-[var(--muted)]" title="차에 붙은 것(차량 정보의 옵션). 그림에는 따로 그리지 않는다">
            부착:
            {attach.map((a) => (
              <span key={a} className="rounded-full border border-[var(--line-strong)] px-2 py-0.5 text-[var(--fg)]">
                {ATTACH_LABEL[a] ?? a}
              </span>
            ))}
          </span>
        )}
      </div>
      {/* 차 색 칠하기(대표 2026-12-16): 색 값이 있으면 차체=차 색, 선화=차 색 계열. 켜고 끄기는 설정 repair.map_car_color(<html data-car-paint>), 인쇄 쪽(.print-light)은 설정 repair.map_car_color_print(<html data-car-paint-print>)가 꺼져 있으면 흰 바탕 */}
      <svg
        viewBox={vb}
        className="car-map block h-auto w-full select-none"
        role="img"
        aria-label={label}
        data-paint={car?.color ? "" : undefined}
        style={{ "--car-hi": `${lookNow().hi}%`, ...(car?.color ? { "--paint-body": car.color, "--paint-ink": inkOf(car.color, lookNow().ink), "--paint-tire": tireOf(car.color) } : {}) } as React.CSSProperties}
      >
        <defs>
          {/* 선화 색 바꾸기: 아이폰 사파리는 SVG 요소에 CSS filter(invert 등)를 적용하지 않아 어두운 화면에서 검은 선이 사라졌다.
              SVG 필터(flood + SourceAlpha)는 모든 브라우저에서 되므로 선 색을 --car-ink 로 칠한다. */}
          <filter id={`${uid}-ink`} colorInterpolationFilters="sRGB">
            <feFlood className="cm-ink" />
            <feComposite in2="SourceAlpha" operator="in" />
          </filter>
          {/* 차 색 칠할 때 선화 색: 필터는 defs 안이라 면(g)에 준 --car-ink 를 못 받는다 → 칠하는 차는 따로(대표 2026-12-16 어두운 화면에서 흰 차 선이 안 보임) */}
          {car?.color && (
            <filter id={`${uid}-pink`} colorInterpolationFilters="sRGB">
              <feFlood className="cm-ink cm-ink-paint" />
              <feComposite in2="SourceAlpha" operator="in" />
            </filter>
          )}
          <pattern id={`${uid}-hatch`} width={5} height={5} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width={5} height={5} className="cm-hatch-bg" />
            <line x1={0} y1={0} x2={0} y2={5} className="cm-hatch-line" />
          </pattern>
          {VIEW_DEFS.map((v) => (v.view === "frame" ? null : <WheelHole key={`w-${v.view}`} id={`${uid}-wh-${v.view}`} art={v.art} />))}
          {VIEW_DEFS.map((v) => (
            <clipPath key={v.view} id={`${uid}-sil-${v.view}`}>
              <path d={v.silhouette} />
            </clipPath>
          ))}
          {/* 차 색을 칠할 때 부위 구역을 실제 차 모양 안으로만(거친 실루엣이 짐칸 위 허공·바퀴 아래로 나와 칠해졌다) */}
          {car?.color &&
            VIEW_DEFS.map((v) => {
              const m = v.view === "frame" ? null : ART_MASK[v.art.img];
              return m ? (
                <clipPath key={`b-${v.view}`} id={`${uid}-body-${v.view}`}>
                  <path d={m.body} transform={`translate(${v.art.x},${v.art.y}) scale(${v.art.w / m.w},${v.art.h / m.h})`} />
                </clipPath>
              ) : null;
            })}
          {VIEW_DEFS.flatMap((v) =>
            v.shapes.map((s) => (
              <clipPath key={`${v.view}-${s.part}`} id={`${uid}-p-${v.view}-${s.part}`}>
                <path d={s.d} />
              </clipPath>
            )),
          )}
        </defs>

        {VIEW_DEFS.map((v) => {
          const side = v.view === "left" || v.view === "right";
          const end = v.view === "front" || v.view === "rear";
          const tf = `translate(${v.x},${v.y})${v.flip ? ` translate(${v.w},0) scale(-1,1)` : ""}`;
          // 차 색 칠할 때 앞·옆·뒷모습은 거친 네모 구역(라이트·그릴·유리 look) 대신 정확한 덮개(ART_MASK)를 쓴다 → 구역은 차체 색(검은 차에 흰 네모가 떴다)
          const painted = !!car?.color && v.view !== "frame" && !!ART_MASK[v.art.img];
          const shapeEl = (s: Shape) => {
            const isSel = selected?.part === s.part && (!selected.view || selected.view === v.view);
            const isHi = highlight.includes(s.part);
            const wheel = s.part.endsWith("wheel");
            const off = !!onPick && !!canPick && !canPick(s.part);
            return (
              <path
                key={s.part}
                d={s.d}
                data-part={s.part}
                className={`cm-part ${wheel ? "cm-wheel" : ""} ${s.look ? `cm-${s.look}` : ""} ${onPick && !off ? "cm-pick" : ""} ${off ? "cm-off" : ""} ${isSel ? "cm-sel" : ""} ${isHi ? "cm-hi" : ""}`}
                fill={wheel ? (painted ? "transparent" : "var(--car-tire)") : s.clip === false ? "transparent" : s.look && !painted ? `var(--car-${s.look})` : "var(--car-body)"}
                tabIndex={onPick && !off ? 0 : undefined}
                role={onPick ? "button" : undefined}
                aria-disabled={off || undefined}
                aria-label={onPick ? `${partLabel(s.part)} (${VIEW_LABEL[v.view]})${off ? " — 지금 고른 손상은 찍을 수 없음" : ""}` : undefined}
                onClick={(e) => pick(e, v, s)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    pick(e, v, s);
                  }
                }}
              >
                <title>{partLabel(s.part)}</title>
              </path>
            );
          };
          const clipped = v.shapes.filter((s) => s.clip !== false);
          const free = v.shapes.filter((s) => s.clip === false);
          const myFills = fills.filter((f) => !f.hatch && v.shapes.some((s) => s.part === f.part));
          const myHatch = fills.filter((f) => f.hatch && (!f.view || f.view === v.view) && v.shapes.some((s) => s.part === f.part));
          const sel = selected && selected.view === v.view ? v.shapes.find((s) => s.part === selected.part) : null;
          const idle = anyMarked && !marked(v);
          const mask = v.view === "frame" ? null : ART_MASK[v.art.img];
          return (
            <g key={v.view} opacity={idle ? 0.32 : undefined} className={v.view === "frame" ? undefined : "cm-paint"}>
              <text x={v.x} y={v.y - 12} className="cm-label">
                {VIEW_LABEL[v.view]} <tspan className="cm-hint">· {VIEW_HINT[v.view]}</tspan>
              </text>
              <g transform={tf}>
                {/* 칠할 때만: 부위 구역 사이 빈틈(트렁크 위 등)도 차 색으로 */}
                {mask && (
                  <svg x={v.art.x} y={v.art.y} width={v.art.w} height={v.art.h} viewBox={`0 0 ${mask.w} ${mask.h}`} preserveAspectRatio="none" className="cm-under" pointerEvents="none" aria-hidden="true">
                    <path d={mask.body} fill="var(--car-body)" />
                  </svg>
                )}
                <g clipPath={car?.color && mask ? `url(#${uid}-body-${v.view})` : undefined}>
                  <g clipPath={`url(#${uid}-sil-${v.view})`}>{clipped.map(shapeEl)}</g>
                  {free.map(shapeEl)}
                </g>
                {/* 칠할 때만: 유리·전조등·후미등은 차 색을 빼고 원래 옅은 색(scripts/car-art/glass-lamp.py) */}
                {mask && (
                  <svg x={v.art.x} y={v.art.y} width={v.art.w} height={v.art.h} viewBox={`0 0 ${mask.w} ${mask.h}`} preserveAspectRatio="none" className="cm-mask" pointerEvents="none" aria-hidden="true">
                    {/* 바퀴: 선화의 타이어·휠 원에 맞춘 모양(부위 구역의 바퀴 원은 대략이라 칠할 때는 안 씀, 대표 2026-12-16 "아직도 타이어?") */}
                    {/* 바퀴집(타이어와 휠 아치 사이 = 펜더 안쪽 라이너): 타이어와 다른 짙은 회색(대표 2026-12-25) */}
                    {mask.well && <path d={mask.well} fill="var(--car-well)" />}
                    <path d={mask.tire} fill="var(--car-tire)" />
                    <path d={mask.rim} fill="var(--car-rim)" />
                    <path d={mask.glass} fill="var(--car-glass)" />
                    <path d={mask.lamp} fill="var(--car-lamp)" />
                    <path d={mask.tail} fill="var(--car-tail)" />
                    {/* 칠하지 않은 검은 플라스틱(휠 아치·문 아래·범퍼 아래 클래딩, 대표 2026-12-25 실제 차 사진) */}
                    {mask.trim && <path d={mask.trim} fill="var(--car-trim)" />}
                  </svg>
                )}
                {/* 칠: 칸을 둥글게, 정도가 셀수록 진하게 */}
                <g pointerEvents="none">
                  {myFills.map((f, i) => {
                    const s = v.shapes.find((x) => x.part === f.part)!;
                    const cells = f.cells.length && f.view === v.view ? f.cells : null;
                    const op = (f.strength ?? 0.5) * (f.view && f.view !== v.view ? 0.4 : 1);
                    const inner = cells ? (
                      cells.map((c) => {
                        const r = cellRect(s.box, c);
                        return <rect key={c} x={r.x + 0.8} y={r.y + 0.8} width={r.w - 1.6} height={r.h - 1.6} rx={Math.min(6, r.w / 4, r.h / 4)} fill={f.color} opacity={op} />;
                      })
                    ) : (
                      <path d={s.d} fill={f.color} opacity={op * 0.55} />
                    );
                    const g = <g clipPath={`url(#${uid}-p-${v.view}-${s.part})`}>{inner}</g>;
                    return s.clip === false ? <g key={i}>{g}</g> : <g key={i} clipPath={`url(#${uid}-sil-${v.view})`}>{g}</g>;
                  })}
                </g>
                {/* 실제 차 선화: 누르기는 아래 부위로 통과 */}
                <image href={v.art.img} x={v.art.x} y={v.art.y} width={v.art.w} height={v.art.h} preserveAspectRatio="none" className="cm-art" filter={`url(#${uid}-${car?.color && v.view !== "frame" ? "pink" : "ink"})`} aria-hidden="true" />
                {/* 떼어 낸 자리(차체): 선화 위에 빗금·점선 */}
                {myHatch.map((f, i) => {
                  const s = v.shapes.find((x) => x.part === f.part)!;
                  // 작은 부품 뗀 자리는 상자 안 작은 네모, 오려 낸 부품 모양이 있으면 그 모양 그대로(범퍼 등), 없으면 부위 구역
                  const sp = f.spot;
                  const g = sp ? (
                    <g>
                      <rect x={s.box[0] + s.box[2] * sp[0]} y={s.box[1] + s.box[3] * sp[1]} width={s.box[2] * sp[2]} height={s.box[3] * sp[3]} rx={2} fill={`url(#${uid}-hatch)`} />
                      <rect x={s.box[0] + s.box[2] * sp[0]} y={s.box[1] + s.box[3] * sp[1]} width={s.box[2] * sp[2]} height={s.box[3] * sp[3]} rx={2} className="cm-hatch-edge" />
                    </g>
                  ) : s.cut ? (
                    <g>
                      <path d={s.cut} fill={`url(#${uid}-hatch)`} />
                      <path d={s.cut} className="cm-hatch-edge" />
                    </g>
                  ) : (
                    <g clipPath={`url(#${uid}-p-${v.view}-${s.part})`}>
                      <g mask={v.view !== "frame" && ART_MASK[v.art.img] ? `url(#${uid}-wh-${v.view})` : undefined}>
                        <path d={s.d} fill={`url(#${uid}-hatch)`} />
                        <path d={s.d} className="cm-hatch-edge" />
                      </g>
                    </g>
                  );
                  return (
                    <g key={`h${i}`} pointerEvents="none">
                      {s.clip === false ? g : <g clipPath={`url(#${uid}-sil-${v.view})`}>{g}</g>}
                    </g>
                  );
                })}
                {/* 고르는 중인 부위의 3×3 칸 선 */}
                {sel && (
                  <g pointerEvents="none" clipPath={sel.clip === false ? undefined : `url(#${uid}-sil-${v.view})`}>
                  <g clipPath={`url(#${uid}-p-${v.view}-${sel.part})`}>
                    {[1, 2].map((i) => (
                      <g key={i}>
                        <line x1={sel.box[0] + (sel.box[2] * i) / 3} y1={sel.box[1]} x2={sel.box[0] + (sel.box[2] * i) / 3} y2={sel.box[1] + sel.box[3]} className="cm-grid" />
                        <line x1={sel.box[0]} y1={sel.box[1] + (sel.box[3] * i) / 3} x2={sel.box[0] + sel.box[2]} y2={sel.box[1] + (sel.box[3] * i) / 3} className="cm-grid" />
                      </g>
                    ))}
                    {selected!.cells.map((c) => {
                      const r = cellRect(sel.box, c);
                      return <rect key={c} x={r.x + 1} y={r.y + 1} width={r.w - 2} height={r.h - 2} rx={4} className="cm-cell-sel" />;
                    })}
                  </g>
                  </g>
                )}
              </g>
            </g>
          );
        })}

        {/* 기호(전체 그림 좌표로 그려 글자가 뒤집히지 않게) */}
        {(() => {
          const spots = pins.flatMap((p) => {
            const v = VIEW_DEFS.find((d) => d.view === p.view);
            const s = v?.shapes.find((x) => x.part === p.part);
            if (!v || !s) return [];
            // 필러처럼 가는 부위는 칸 대신 정해 둔 자리(도어 선 위, 대표 2026-12-03)에, 바퀴 위 칸은 칸 안 판금 면(2026-12-04)에 올린다.
            const [px, py] = p.at ? [s.box[0] + s.box[2] * p.at[0], s.box[1] + s.box[3] * p.at[1]] : cellPoint(s, p.cell);
            const [x, y, w, h] = faceBox(v);
            return [{ p, ...toMap(v, px, py), ...pinHalf(p), area: [x, y, x + w, y + h] as [number, number, number, number] }];
          });
          // 기호가 서로 겹치면 크기만큼 비켜 놓는다(대표 2026-12-23)
          const at = placePins(spots);
          return spots.map(({ p }, i) => {
            return (
              <g
                key={p.key}
                transform={`translate(${at[i].x},${at[i].y}) scale(${PIN_SCALE})`}
                className={p.onClick ? "cursor-pointer" : ""}
                onClick={(e) => {
                  e.stopPropagation();
                  p.onClick?.();
                }}
              >
                {p.pie ? (
                  <PinPie id={`${uid}-pie-${p.key}`} shape={p.shape} colors={p.pie} text={p.text} dots={p.dots} />
                ) : (
                  <>
                    <PinBack shape={p.shape} color={p.color} className="cm-pin" />
                    <text y={3.6} textAnchor="middle" fontSize={10} fontWeight={700} fill="#fff" pointerEvents="none">
                      {p.text}
                    </text>
                  </>
                )}
                <title>{p.title}</title>
              </g>
            );
          });
        })()}
      </svg>
      {/* 대표가 올린 도면으로 만든 그림(미니밴·엑센트·그랜저·아반떼·싼타페·팰리세이드)은 출처 글을 적지 않는다(대표 2026-12-25 "도면 출처 뺄 것") */}
      {!NO_CREDIT.has(body) && (
        <p className="mt-0.5 text-right text-[10px] leading-tight text-[var(--muted)]">
          도면{" "}
          <a href="https://getoutlines.com" target="_blank" rel="noopener noreferrer" className="underline">
            GetOutlines
          </a>{" "}
          ·{" "}
          <a href="https://creativecommons.org/licenses/by/4.0/deed.ko" target="_blank" rel="noopener noreferrer" className="underline">
            CC BY 4.0
          </a>{" "}
          · 선화로 바꿈·엠블럼 지움
        </p>
      )}
    </div>
  );
}
