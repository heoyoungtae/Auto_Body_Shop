// 수리 건 '작업' 패널: 차 그림(차체) + 탈부착 따로 + 파츠별 진행표(대표 2026-12-07, 계산은 modules/repair/work-map.ts).
// 서버에서 그린다(차 그림만 브라우저 쪽 CarMap).
import type { roDamage } from "@/db/schema";
import {
  type CarLook,
  pathBox,
  viewDefsOf,
  viewsOf,
  type View,
} from "@/modules/repair/body-map";
import type { BodyMark } from "@/modules/repair/rules";
import { PART_TASKS } from "@/modules/repair/parts-task";
import { processLabel } from "@/modules/repair/work-rules";
import { sinceText, type WmInspect, type WmRow } from "@/modules/repair/work-map";
import { seoulDateTime } from "@/modules/platform/time";
import { CarMap, WheelHole, type MapFill, type MapPin } from "./car-map";
import { ART_MASK } from "@/modules/repair/car-art-mask";
import { SmallPartArt, smallArtKind } from "./part-art";
import {
  BodyTag,
  DamageNo,
  DetachNo,
  detachPie,
  damageColor,
  damageFills,
  damagePins,
  type PinSubs,
  PriorLegend,
  priorPins,
  progressFills,
  progressPins,
  PROGRESS,
  SheetLegend,
  Swatch,
  worksPie,
} from "./damage-map";

type Damage = typeof roDamage.$inferSelect;
type St = WmRow["state"];
const BODY_COLOR = "#374151";
/** 작은 부품이 붙는 자리(부위 상자 안 비율 x,y,w,h)와 보이는 면. 차종마다 조금 다르지만 대략 자리 */
const SIDE_VIEWS: View[] = ["left", "right"];
const SPOT: Record<
  string,
  { box: [number, number, number, number]; views: View[] | "all" }
> = {
  catch: { box: [0.5, 0.02, 0.42, 0.26], views: SIDE_VIEWS },
  garnish: { box: [0.08, 0.74, 0.84, 0.18], views: "all" },
  molding: { box: [0.08, 0.74, 0.84, 0.18], views: "all" },
  emblem: { box: [0.4, 0.35, 0.2, 0.25], views: "all" },
  spoiler: { box: [0.05, 0, 0.9, 0.18], views: "all" },
  other: { box: [0.32, 0.32, 0.36, 0.36], views: "all" },
};
const TASK_SHORT: Record<string, string> = {
  detach: "탈거",
  parts: "부품",
  sheet: "판금",
  putty: "샌딩",
  paint: "조색/도장",
  assemble: "장착",
};

const PinIcon = () => (
  <svg
    viewBox="0 0 16 16"
    className="inline size-3.5 shrink-0 align-[-2px] text-[var(--muted)]"
    aria-hidden
  >
    <path
      d="M8 15s5-4.6 5-8.5A5 5 0 0 0 3 6.5C3 10.4 8 15 8 15z"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
    />
    <circle cx={8} cy={6.5} r={1.8} fill="currentColor" />
  </svg>
);
const ManIcon = () => (
  <svg
    viewBox="0 0 16 16"
    className="inline size-3.5 shrink-0 align-[-2px] text-[var(--muted)]"
    aria-hidden
  >
    <circle
      cx={8}
      cy={5}
      r={2.8}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
    />
    <path
      d="M2.5 15c.6-3.3 2.8-5 5.5-5s4.9 1.7 5.5 5"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
    />
  </svg>
);
const OffIcon = () => (
  <svg
    viewBox="-7 -7 14 14"
    className="inline size-3.5 shrink-0 align-[-2px]"
    aria-hidden
  >
    <circle r={6.2} fill="none" stroke="currentColor" strokeWidth={1.1} />
    <path
      d="M-2.6,1.8 L2.2,-3 M-0.6,-3 L2.2,-3 L2.2,-0.2"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.3}
      strokeLinecap="round"
    />
  </svg>
);

/** 작업자용 작업별 종이의 번호 원: 견적 항목별 종이와 같은 모양(작업 색 나눠 칠함·부분 도장 마름모, 대표 2026-12-15 "스타일을 동일하게").
 *  그 파츠 줄의 첫 진단 줄로 그린다. 진단 줄을 못 찾으면 보통 번호 원 */
export function SheetNum({ r, damages, size = 24, subs }: { r: WmRow; damages: Damage[]; size?: number; /** 세부 부위에만 하는 작업(작은 점) */ subs?: PinSubs }) {
  // 차체 줄도 번호로(대표 2026-12-15 "차체도 번호로"): 그 줄의 진단 번호 원을 모두.
  // 제 일 없이 탈거·장착만이면 그 탈거·장착을 낳은 진단 번호(탈부착 색). 그것도 없을 때만 차체 딱지
  if (r.body) {
    const ds = damages.filter((x) => r.damageIds.includes(x.id)).sort((a, b) => a.seq - b.seq);
    if (!ds.length) {
      const via = damages.filter((x) => r.viaIds?.includes(x.id)).sort((a, b) => a.seq - b.seq);
      if (!via.length) return <BodyTag colors={[]} height={size} />;
      return (
        <span className="inline-flex flex-wrap justify-center gap-0.5">
          {via.map((x) => (
            <DetachNo key={x.id} seq={x.seq} size={size} />
          ))}
        </span>
      );
    }
    return (
      <span className="inline-flex flex-wrap justify-center gap-0.5">
        {ds.map((x) => (
          <DamageNo key={x.id} d={x} seq={x.seq} size={size} sub={subs?.[x.id]} />
        ))}
      </span>
    );
  }
  const d = r.body ? null : damages.find((x) => r.damageIds.includes(x.id) && x.seq === r.seq) ?? damages.find((x) => r.damageIds.includes(x.id));
  if (!d || r.seq == null) return <Num r={r} />;
  return <DamageNo d={d} seq={r.seq} size={size} sub={subs?.[d.id]} />;
}

export function Num({ r, size = "size-5" }: { r: WmRow; size?: string }) {
  if (r.body)
    return (
      <span
        className="inline-flex h-5 shrink-0 items-center justify-center rounded-full px-1.5 text-[10px] font-bold text-white"
        style={{ background: BODY_COLOR }}
      >
        차체
      </span>
    );
  return (
    <span
      className={`inline-flex ${size} shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white`}
      style={{ background: PROGRESS[r.state].color }}
    >
      {r.seq ?? "·"}
    </span>
  );
}

const nowText = (r: WmRow, at: Date) =>
  r.state === "done"
    ? "끝"
    : r.now
      ? r.now.doing
        ? `${processLabel(r.now.process)} 중${r.now.since ? ` · ${sinceText(r.now.since, at)}` : ""}`
        : `${processLabel(r.now.process)} 기다림`
      : "";

/** 작업 칸 네모 하나: 끝 ✓, 작업 중 작업자 성, 기다림 빈 네모, 없는 작업 회색. 진행만은 옅게, 견적에 없는 탈거·장착은 점선 */
function TaskBox({
  r,
  p,
  small = false,
}: {
  r: WmRow;
  p: string;
  small?: boolean;
}) {
  const t = r.tasks[p as keyof WmRow["tasks"]];
  // 표(PC): 칸 폭에 맞춰 줄어든다(좁으면 짧게, 넓은 화면만 조금 넓게 — 대표 2026-12-07 '공정 네모 줄여 다른 열 확보')
  // 빈 네모와 글자 든 네모 높이 맞춤: 모두 inline-flex + 세로 가운데(대표 2026-12-07 '정렬이 안 되어 있네')
  const sz = `align-middle ${small ? "h-[17px] w-[19px] text-[10px]" : "h-5 w-8 xl:w-10 text-xs"}`;
  if (!t)
    return (
      <span
        className={`inline-flex rounded ${sz} bg-[var(--line)]`}
        title={`${TASK_SHORT[p]}: 해당 없음`}
      />
    );
  const tip = `${TASK_SHORT[p]}: ${t.state === "done" ? "끝" : t.state === "doing" ? "작업 중" : "작업 전"}${t.who ? ` · ${t.who}` : ""}${t.mark === "follow" ? " · 자동(다른 파츠 칸으로 채움)" : t.mark === "extra" ? " · 견적에 탈부착 없음(관제만)" : ""}`;
  const letter =
    t.state === "done"
      ? "✓"
      : t.state === "doing"
        ? (t.who?.slice(0, 1) ?? "")
        : "";
  if (t.mark === "extra")
    return (
      <span
        className={`inline-flex items-center justify-center rounded border-[1.5px] border-dashed font-semibold ${sz}`}
        style={{
          borderColor:
            t.state === "doing" ? PROGRESS.doing.color : PROGRESS.wait.color,
          color: PROGRESS.wait.color,
        }}
        title={tip}
      >
        {t.state === "done" ? "✓" : ""}
      </span>
    );
  const bg =
    t.state === "done"
      ? PROGRESS.done.color
      : t.state === "doing"
        ? PROGRESS.doing.color
        : undefined;
  return (
    <span
      className={`inline-flex items-center justify-center rounded font-semibold text-white ${sz} ${t.state === "wait" ? "border-[1.5px]" : ""}`}
      style={{
        background: bg,
        borderColor: t.state === "wait" ? PROGRESS.wait.color : undefined,
        opacity: t.mark === "follow" ? 0.55 : 1,
      }}
      title={tip}
    >
      {letter}
    </span>
  );
}

/** 탈부착 파츠 그림: 차 그림에서 그 부위만 오려 낸다. 앞·뒤 부품은 앞·뒷모습, 옆 부품은 그쪽 옆모습 */
function PartCut({
  part,
  car,
  color,
  id,
}: {
  part: string;
  car?: CarLook;
  color: string;
  id: string;
}) {
  const body = car?.body ?? "sedan";
  const views = viewsOf(part, body);
  const defs = viewDefsOf(body);
  // 오려 낸 정확한 모양(앞·뒷모습 범퍼·그릴·램프·트렁크)이 있는 면 먼저
  const cutView = views.find((vw) =>
    defs
      .find((d) => d.view === vw)
      ?.shapes.some((x) => x.part === part && x.cut),
  );
  const pref: View[] = /^f_|headlamp|grille|hood/.test(part)
    ? ["front", "top"]
    : /^r_bumper|taillamp|trunk/.test(part)
      ? ["rear", "top"]
      : [];
  const view = cutView ?? pref.find((v) => views.includes(v)) ?? views[0];
  const v = defs.find((d) => d.view === view);
  const s = v?.shapes.find((x) => x.part === part);
  if (!v || !s) return null;
  const d = s.cut ?? s.d;
  // 오려 낸 모양이 없으면 부위 구역이 바퀴까지 덮는다 → 바퀴는 빼고 그린다
  const hole = !s.cut && view !== "frame" && !!ART_MASK[v.art.img];
  const [bx, by, bw, bh] = s.cut ? pathBox(s.cut) : s.box;
  const pad = 3;
  const w = bw + pad * 2;
  const h = bh + pad * 2;
  const W = Math.min(176, Math.round((64 * w) / h));
  return (
    <svg
      viewBox={`${bx - pad} ${by - pad} ${w} ${h}`}
      width={W}
      height={Math.round((W * h) / w)}
      className="car-map block max-w-full"
      aria-hidden
    >
      <defs>
        <filter id={`${id}-ink`} colorInterpolationFilters="sRGB">
          <feFlood className="cm-ink" />
          <feComposite in2="SourceAlpha" operator="in" />
        </filter>
        <clipPath id={`${id}-sil`}>
          <path d={v.silhouette} />
        </clipPath>
        <clipPath id={`${id}-p`}>
          <path d={d} />
        </clipPath>
        {hole && <WheelHole id={`${id}-wh`} art={v.art} />}
      </defs>
      <g
        transform={
          v.flip ? `translate(${2 * bx + bw},0) scale(-1,1)` : undefined
        }
      >
        <g clipPath={s.clip === false ? undefined : `url(#${id}-sil)`}>
          <g clipPath={`url(#${id}-p)`} mask={hole ? `url(#${id}-wh)` : undefined}>
            <path d={d} fill="var(--car-body)" />
            <path d={d} fill={color} opacity={0.38} />
            <image
              href={v.art.img}
              x={v.art.x}
              y={v.art.y}
              width={v.art.w}
              height={v.art.h}
              preserveAspectRatio="none"
              className="cm-art"
              filter={`url(#${id}-ink)`}
            />
          </g>
        </g>
        {s.cut && (
          <path
            d={d}
            fill="none"
            stroke="var(--car-ink)"
            strokeWidth={0.9}
            strokeLinejoin="round"
            opacity={0.7}
          />
        )}
      </g>
    </svg>
  );
}

export function WorkMapPanel({
  rows,
  damageState,
  damages,
  marks,
  car,
  inspect,
  now = new Date(),
  sheet = false,
  subs,
}: {
  /** 작업자용 종이: 번호마다 세부 부위에만 하는 작업(작은 점, 대표 2026-12-21) */
  subs?: PinSubs;
  inspect?: WmInspect;
  /** 작업자용 작업별 인쇄(대표 2026-12-12 "그림이미지 스타일을 작업 스타일로"): 그림·탈부착만, 떼는 파츠는 진행과 상관없이
   *  떼어 낼 자리로 빗금+차체, 탈부착 칸에는 자리·작업자 대신 견적 항목 번호. 종이 폭이라 탈부착은 늘 그림 오른쪽 */
  sheet?: boolean;
  rows: WmRow[];
  damageState: Map<string, St>;
  damages: Damage[];
  marks: BodyMark[];
  car?: CarLook;
  now?: Date;
}) {
  const detach = rows.filter((r) => r.detach);
  const isOff = (r: WmRow) => (sheet ? true : r.off);
  const bodyRow = rows.find((r) => r.body) ?? null;
  // 부위째 떼어 낸 것(범퍼 등)만 차 그림에서 뺀다. 작은 부품(도어캐치 등)을 뗀 부위는 판금·도장이 차체 일이라 번호·진행 색 그대로
  // 부위째 떼는 파츠(뒷범퍼 등)의 부위. 그 부위에 붙은 작은 부품(뒷범퍼 가니쉬 등)은 범퍼와 함께 떨어진 것이라
  // 차 그림에 따로 번호·빗금·'차체'를 찍지 않는다(대표 2026-12-09 "차체는 왜 두개씩")
  const wholeParts = new Set(detach.filter((r) => r.mapPart).map((r) => r.mapPart!));
  const offParts = new Set(detach.filter((r) => isOff(r) && r.mapPart).map((r) => r.mapPart!));
  const inDetach = new Set(
    detach
      .filter((r) => r.mapPart || (r.spotPart && wholeParts.has(r.spotPart)))
      .flatMap((r) => r.damageIds),
  );
  // 차 그림: 탈부착 없는 진단 줄은 번호·진행 색, 떼어 낸 자리는 빗금 + '차체'
  const onCar = damages.filter((d) => !inDetach.has(d.id));
  const prog = new Map(
    damages.map((d) => [
      d.id,
      {
        state: (damageState.get(d.id) ?? "skip") as keyof typeof PROGRESS,
        process: null,
      },
    ]),
  );
  const hatchFills: MapFill[] = detach
    .filter((r) => isOff(r) && r.mapPart)
    .map((r) => ({
      part: r.mapPart!,
      view: null,
      cells: [],
      color: "",
      hatch: true,
    }));
  const restFills: MapFill[] = detach
    .filter((r) => !isOff(r) && r.mapPart && r.state !== "wait")
    .map((r) => ({
      part: r.mapPart!,
      view: null,
      cells: [],
      color: PROGRESS[r.state].color,
      strength: 0.5,
    }));
  const bodyPins: MapPin[] = detach
    .filter((r) => isOff(r) && r.mapPart)
    .flatMap((r) =>
      viewsOf(r.mapPart!, car?.body).map((view) => ({
        key: `body-${r.key}-${view}`,
        part: r.mapPart!,
        view,
        cell: 4,
        color: BODY_COLOR,
        shape: "pill" as const,
        text: "차체",
        title: `차체 · ${r.name} 떼어 낸 자리`,
      })),
    );
  // 작은 부품 뗀 자리: 붙어 있던 부위 안 작은 네모에 빗금 + '차체'
  const spots = detach
    .filter((r) => isOff(r) && !r.mapPart && r.spotPart && !offParts.has(r.spotPart))
    .flatMap((r) => {
      const sp = SPOT[smallArtKind(r.smallKind, r.rscPart) ?? ""] ?? SPOT.other;
      return viewsOf(r.spotPart!, car?.body)
        .filter((view) => sp.views === "all" || sp.views.includes(view))
        .map((view) => ({ r, view, sp }));
    });
  const spotFills: MapFill[] = spots.map(({ r, view, sp }) => ({
    part: r.spotPart!,
    view,
    cells: [],
    color: "",
    hatch: true,
    spot: sp.box,
  }));
  const spotPins: MapPin[] = spots.map(({ r, view, sp }) => ({
    key: `spot-${r.key}-${view}`,
    part: r.spotPart!,
    view,
    cell: 4,
    at: [
      sp.box[0] + sp.box[2] / 2,
      sp.box[1] + sp.box[3] > 0.6
        ? sp.box[1] - 0.12
        : sp.box[1] + sp.box[3] + 0.14,
    ],
    color: BODY_COLOR,
    shape: "pill" as const,
    text: "차체",
    title: `차체 · ${r.name} 떼어 낸 자리`,
  }));
  // 작업자용 종이: 번호 원·칠은 견적 항목별 종이와 같은 작업 색(대표 2026-12-15 "스타일을 동일하게")
  const firstDamage = (r: WmRow) => damages.find((d) => r.damageIds.includes(d.id));
  const cutColor = (r: WmRow) => {
    const d = sheet ? firstDamage(r) : undefined;
    return d ? damageColor(d, subs?.[d.id]) : PROGRESS[r.state].color;
  };
  // 차체 딱지도 차체 줄 작업 색으로(대표 2026-12-15 "차체도 색을 넣어라")
  const bodyOwn = sheet && bodyRow ? damages.filter((d) => bodyRow.damageIds.includes(d.id)).sort((a, b) => a.seq - b.seq) : [];
  // 제 일 없이 탈거·장착만이면 그 탈거·장착을 낳은 진단 번호를 탈부착 색으로(대표 2026-12-15 "차체 배지는 번호로")
  const bodyDs = bodyOwn.length || !sheet || !bodyRow ? bodyOwn : damages.filter((d) => bodyRow.viaIds?.includes(d.id)).sort((a, b) => a.seq - b.seq);
  const bodyPie = bodyOwn.length ? worksPie(bodyOwn) : bodyDs.length ? detachPie() : [];
  // 떼어 낸 자리(차체)에도 차체 줄 번호를 쓴다(대표 2026-12-15 "이미지 위의 차체에 그 번호를 쓴다"). 하나면 다른 번호와 같은 원, 여럿이면 '2·3' 긴 딱지
  const bodyNo = bodyDs.map((d) => d.seq).join("·");
  const fills = [
    ...(sheet ? damageFills(onCar, false, false, subs) : progressFills(onCar, prog)),
    ...restFills,
    ...hatchFills,
    ...spotFills,
  ];
  // 같은 그림 같은 부위에는 '차체' 딱지 하나만
  const seenBody = new Set<string>();
  const bodyOnce = [...bodyPins, ...spotPins]
    .filter((p) => {
      const k = `${p.part}|${p.view}`;
      if (seenBody.has(k)) return false;
      seenBody.add(k);
      return true;
    })
    .map((p) =>
      bodyDs.length
        ? { ...p, pie: bodyPie, text: bodyNo, shape: bodyDs.length > 1 ? ("pill" as const) : ("circle" as const), title: `${bodyNo} 차체 · ${p.title.replace(/^차체 · /, "")}` }
        : p,
    );
  const pins = [
    ...(sheet ? damagePins(onCar, subs) : progressPins(onCar, prog, processLabel)),
    ...bodyOnce,
    ...priorPins(marks),
  ];
  const hasExtra = rows.some((r) =>
    Object.values(r.tasks).some((t) => t?.mark === "extra"),
  );
  const hasFollow = rows.some((r) =>
    Object.values(r.tasks).some((t) => t?.mark === "follow"),
  );
  const sw = (c: string) => <Swatch color={c} kind="progress" />;

  return (
    <div className={sheet ? "space-y-1" : "mt-3 space-y-2"}>
      {!sheet && (bodyRow || detach.length > 0) && (
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm">
          {bodyRow && (
            <>
              <PinIcon /> <b>차체</b> {bodyRow.place ?? "자리 모름"}
            </>
          )}
          {bodyRow && detach.length > 0 && (
            <span className="mx-1 text-[var(--line-strong)]">|</span>
          )}
          {detach.length > 0 && (
            <>
              <OffIcon /> <b>탈부착 {detach.length}</b> —
              {detach.map((r, i) => (
                <span key={r.key}>
                  {r.name}{" "}
                  <span className="text-[var(--muted)]">
                    {r.place ?? "자리 모름"}
                  </span>
                  {i < detach.length - 1 ? "," : ""}
                </span>
              ))}
            </>
          )}
        </p>
      )}
      <div className={sheet ? "flex flex-row gap-2" : "flex flex-col gap-3 lg:flex-row"}>
        <div className="min-w-0 flex-1">
          <CarMap
            label={sheet ? "작업 부위" : "차체·부위별 작업 진행"}
            plain={sheet}
            fills={fills}
            pins={pins}
            car={car}
          />
        </div>
        {detach.length > 0 && (
          <aside
            className={
              sheet
                ? "w-[40mm] shrink-0 border-l border-dashed border-black pl-2"
                : "border-t border-dashed border-[var(--line-strong)] pt-2 lg:w-52 lg:shrink-0 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-3"
            }
            aria-label="탈부착"
          >
            <p className="mb-1.5 flex items-center gap-1 text-sm font-semibold">
              <OffIcon /> 탈부착
            </p>
            <ul className={sheet ? "flex flex-col gap-1.5" : "flex flex-col gap-3 max-lg:sm:flex-row max-lg:sm:flex-wrap"}>
              {detach.map((r) => (
                <li
                  key={r.key}
                  className={sheet ? "flex flex-col items-start gap-0.5 break-inside-avoid" : "flex items-center gap-2.5 lg:flex-col lg:items-start lg:gap-1"}
                >
                  {/* 번호는 그림 왼쪽 옆에 둔다. 그림 위에 얹으면 사이드실처럼 납작한 부품은
                      번호가 그림 아래 글자까지 덮는다(대표 12-07 캡처) */}
                  <div className="flex shrink-0 items-center gap-1.5">
                    {sheet ? <SheetNum r={r} damages={damages} subs={subs} /> : <Num r={r} />}
                    <div className="min-w-0">
                      {r.mapPart ? (
                        <PartCut
                          part={r.mapPart}
                          car={car}
                          color={cutColor(r)}
                          id={`cut-${r.key.replace(/[^a-zA-Z0-9가-힣]/g, "")}`}
                        />
                      ) : smallArtKind(r.smallKind, r.rscPart) ? (
                        <SmallPartArt
                          kind={smallArtKind(r.smallKind, r.rscPart)!}
                          color={cutColor(r)}
                          width={120}
                        />
                      ) : (
                        <span className="block rounded border border-dashed border-[var(--line-strong)] px-3 py-2 text-xs text-[var(--muted)]">
                          그림 없음
                        </span>
                      )}
                    </div>
                  </div>
                  {sheet ? (
                    <p className="text-[12px] leading-tight font-bold">{r.name}</p>
                  ) : (
                  <div className="text-[13px] leading-snug">
                    <b>{r.name}</b>{" "}
                    <span
                      style={{
                        color: r.state === "doing" ? "#b45309" : "var(--muted)",
                      }}
                    >
                      {nowText(r, now)}
                    </span>
                    <br />
                    <PinIcon /> {r.place ?? "자리 모름"} <ManIcon />{" "}
                    {r.who ?? "—"}
                  </div>
                  )}
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>
      {sheet && <SheetLegend list={damages} />}
      {!sheet && (
      <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
        {(["wait", "doing", "done"] as const).map((k) => (
          <span key={k} className="inline-flex items-center gap-1">
            {sw(PROGRESS[k].color)}
            {PROGRESS[k].label}
          </span>
        ))}
        {hatchFills.length > 0 && (
          <span className="inline-flex items-center gap-1">
            <span
              className="inline-block size-2.5 rounded-sm border border-dashed border-[var(--muted)]"
              style={{
                background:
                  "repeating-linear-gradient(45deg, transparent 0 2px, var(--muted) 2px 3px)",
              }}
            />
            차체
          </span>
        )}
        {detach.length > 0 && (
          <span className="inline-flex items-center gap-1">
            <OffIcon />
            탈부착
          </span>
        )}
        {!sheet && (
        <span className="inline-flex items-center gap-1">
          {sw("var(--line)")}해당 없음
        </span>
        )}
        {!sheet && hasExtra && (
          <span className="inline-flex items-center gap-1">
            <span className="inline-block size-2.5 rounded-sm border border-dashed border-[var(--muted)]" />
            견적에 탈부착 없음(관제만)
          </span>
        )}
        {!sheet && hasFollow && (
          <span className="inline-flex items-center gap-1">
            <span style={{ opacity: 0.55 }} className="inline-flex">
              {sw(PROGRESS.doing.color)}
            </span>
            자동
          </span>
        )}
      </p>
      )}
      <PriorLegend marks={marks} />
      {!sheet && (
      <>
      {/* PC: 표 */}
      {/* 칸 폭은 내용대로(대표 2026-12-07 '간격 고르게'): 파츠 칸만 남는 폭을 차지하고 나머지는 붙여서 같은 간격 */}
      <table className="hidden w-full border-collapse text-[13px] sm:table">
        <thead>
          <tr className="border-b border-[var(--line)] text-xs text-[var(--muted)]">
            <th />
            <th className="w-full py-1 pr-2 text-left font-medium">파츠</th>
            {PART_TASKS.map((p) => (
              <th
                key={p}
                className="px-[2px] py-1 text-[11px] font-medium tracking-tighter whitespace-nowrap"
                title={p === "paint" ? "조색/도장" : TASK_SHORT[p]}
              >
                {p === "paint" ? "도장" : TASK_SHORT[p]}
              </th>
            ))}
            <th className="px-2 py-1 text-left font-medium whitespace-nowrap">
              지금
            </th>
            <th className="px-2 py-1 text-left font-medium whitespace-nowrap">
              <PinIcon /> 자리
            </th>
            <th className="py-1 pl-2 text-left font-medium whitespace-nowrap">
              <ManIcon /> 작업자
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-[var(--line)]">
              <td className="py-1 pr-1.5 text-center whitespace-nowrap">
                <Num r={r} />
              </td>
              <td className="max-w-0 py-1 pr-2">
                <span className="block truncate whitespace-nowrap">
                  <b>{r.name}</b>
                  {r.detach && (
                    <span className="ml-1 inline-flex items-center gap-0.5 rounded-full border border-dashed border-[var(--line-strong)] px-1.5 text-[11px] text-[var(--muted)]">
                      <OffIcon />
                      탈부착
                    </span>
                  )}
                </span>
                <span
                  className="block truncate text-[11px] text-[var(--muted)]"
                  title={r.sub}
                >
                  {r.sub ||
                    (r.body && detach.length ? "탈부착 떼어 낸 몸통" : "")}
                </span>
              </td>
              {PART_TASKS.map((p) => (
                <td key={p} className="px-[2px] py-1 text-center">
                  <TaskBox r={r} p={p} />
                </td>
              ))}
              <td
                className="px-2 py-1 font-semibold whitespace-nowrap"
                title={nowText(r, now)}
                style={{
                  color: r.state === "doing" ? "#b45309" : "var(--muted)",
                }}
              >
                {nowText(r, now)}
              </td>
              <td
                className="max-w-32 truncate px-2 py-1 whitespace-nowrap"
                title={r.place ?? undefined}
              >
                {r.place ?? "—"}
              </td>
              <td
                className="max-w-24 truncate py-1 pl-2 whitespace-nowrap"
                title={r.who ?? undefined}
              >
                {r.who ?? "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {/* 휴대폰: 줄마다 두 줄, 오른쪽 작업 6칸은 같은 자리 */}
      <ul className="text-[13px] sm:hidden">
        <li className="flex justify-end">
          <span className="grid grid-cols-[repeat(6,19px)] gap-[3px] text-center text-[9.5px] tracking-tighter text-[var(--muted)]">
            {PART_TASKS.map((p) => (
              <span key={p}>{p === "paint" ? "도장" : TASK_SHORT[p]}</span>
            ))}
          </span>
        </li>
        {rows.map((r) => (
          <li key={r.key} className="border-b border-[var(--line)] py-1.5">
            <div className="flex items-start gap-1.5">
              <Num r={r} />
              <b className="min-w-0 flex-1 truncate">
                {r.name}
                {r.detach && (
                  <span className="ml-1 text-[11px] font-normal text-[var(--muted)]">
                    <OffIcon /> 탈부착
                  </span>
                )}
              </b>
              <span className="grid shrink-0 grid-cols-[repeat(6,19px)] gap-[3px]">
                {PART_TASKS.map((p) => (
                  <TaskBox key={p} r={r} p={p} small />
                ))}
              </span>
            </div>
            <div className="pl-6 text-xs text-[var(--muted)]">
              <span
                className="font-semibold"
                style={{ color: r.state === "doing" ? "#b45309" : undefined }}
              >
                {nowText(r, now)}
              </span>{" "}
              <PinIcon />
              {r.place ?? "—"} <ManIcon />
              {r.who ?? "—"}
            </div>
          </li>
        ))}
      </ul>
      {inspect && <InspectLine v={inspect} />}
      </>
      )}
    </div>
  );
}

/** 표 아래 최종 검사 한 줄(차 한 대에 회차마다 한 번 — 파츠 줄마다가 아님, 대표 2026-12-09) */
function InspectLine({ v }: { v: WmInspect }) {
  const text =
    v.kind === "before"
      ? "검사 전"
      : v.kind === "skipped"
        ? "검사 건너뜀(간소화)"
        : `${v.who ?? "—"}${v.at ? ` · ${seoulDateTime(v.at)}` : ""}${v.round > 1 ? ` · ${v.round}회차` : ""} · ${v.kind === "pass" ? "합격" : v.kind === "fail" ? "불합격" : "검사 중"}`;
  const color = v.kind === "pass" ? PROGRESS.done.color : v.kind === "fail" ? "#dc2626" : v.kind === "doing" ? "#b45309" : "var(--muted)";
  return (
    <p className="mt-1.5 flex items-center gap-1 text-xs text-[var(--muted)]">
      <ManIcon /> 최종 검사:{" "}
      <b className="font-semibold" style={{ color }}>
        {text}
      </b>
    </p>
  );
}
