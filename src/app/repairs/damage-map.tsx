// 진단 줄을 차 그림에 올리는 공통 값(진단·견적 화면이 같이 쓴다). 상태·이벤트가 없어 서버·브라우저 어디서나 부른다.
import type { ReactNode } from "react";
import type { roDamage } from "@/db/schema";
import { cellsLabel, isView, shownView } from "@/modules/repair/body-map";
import { type BodyMark, damageSeverity, MARK_KINDS, partLabel, partName } from "@/modules/repair/rules";
import { baseMethod, type LookShape, lookNow, methodChoices, methodColorOf, methodName, workDefsNow } from "@/modules/repair/method-reg";
import { smallPartOf } from "@/modules/repair/estimate-rules";
import { decisionOf, mainWork, pieColors, type Work, worksOf, worksText } from "@/modules/repair/works";
import { methodSplit, type SubInfo } from "@/modules/repair/detach-subs";
import { WORD_NOTE } from "@/modules/repair/work-rules";
import { type MapFill, type MapPin, PinIcon, PinPie } from "./car-map";

type Damage = typeof roDamage.$inferSelect;

export const viewOf = (d: Damage) => (d.view && isView(d.view) ? d.view : null);
/** 번호 기호를 올릴 면(면 없는 기록은 그 부위가 처음 보이는 면) */
const pinView = (d: Damage) => shownView(d.part, d.view);
/** 수리 방법 색(설정 › 견적 기준 › 수리 방법) */
export const methodColor = (m: string) => methodColorOf(m);
/** 도장하는 방법(판금+도장·도장만·교환+도장)에서만 도장 범위(한판·부분)가 뜻이 있다 */
export const paintsBody = (m: string) => {
  const b = baseMethod(m);
  return b === "partial" || b === "paint" || b === "replace";
};
/** 부분 도장 줄인가(판 단가의 절반, 대표 2026-12-01). 그림에서는 마름모 기호로 한판과 가른다 */
export const isPartPaint = (d: Pick<Damage, "method" | "paintScope"> & { works?: string[] | null }) => (d.works?.length ? d.works.includes("spot") : paintsBody(d.method) && d.paintScope === "part");

// ── 작업 체크 조합(대표 2026-12-12): 수리 방법 = 작업(탈부착·판금·교환·도장·부분 도장)을 이어 붙인 것, 견적 줄이 기준
type WorkD = Pick<Damage, "method" | "paintScope" | "withDetach" | "subPart"> & { works?: string[] | null };
/** 진단 줄의 작업(저장된 작업 칸, 없으면 예전 수리 방법) */
export const damageWorks = (d: WorkD): Work[] => worksOf(d, !!smallPartOf(d.subPart));
/** 딱지 글: '판금·도장', 결정이면 결정 이름(외주 진단 후 결정·수리 안 함) */
export const damageText = (d: WorkD) => {
  const dec = decisionOf(d);
  return dec ? methodName(dec) : worksText(damageWorks(d), workDefsNow());
};
/** 번호마다 세부 부위에만 하는 작업(subsByDamage 줄임, 브라우저로 넘길 수 있게 보통 객체) */
export type PinSubs = Record<string, Pick<SubInfo, "subOnly" | "onSub">>;
export const pinSubsOf = (m: Map<string, Pick<SubInfo, "subOnly" | "onSub">> | null | undefined): PinSubs => Object.fromEntries([...(m ?? [])].map(([k, v]) => [k, { subOnly: v.subOnly, onSub: v.onSub }]));
/**
 * 그림 번호용 작업 나누기(대표 2026-12-21 '조수석 뒷도어 캐치/트림 탈부착'이 뒷도어 통째 탈부착처럼 보임):
 * main = 부위 통째 작업(번호 조각·넓은 칠), bit = 세부 부위에만 하는 작업(번호 옆 작은 점).
 * 부위 통째 작업이 하나도 없으면(세부 부위 줄만 있는 번호) 지금처럼 모두 번호에 칠한다
 */
export function pinWorks(d: WorkD, sub?: Pick<SubInfo, "subOnly"> | null): { main: Work[]; bit: Work[] } {
  const ws = damageWorks(d);
  if (!sub?.subOnly.length) return { main: ws, bit: [] };
  const main = ws.filter((w) => !sub.subOnly.includes(w));
  if (!main.length) return { main: ws, bit: [] };
  return { main, bit: ws.filter((w) => sub.subOnly.includes(w)) };
}
/** 넓은 칠 한 색: 가장 큰 작업 색(교환 > 판금 > 도장 > 부분 도장 > 탈부착), 결정이면 결정 색. 세부 부위에만 하는 작업은 빼고 */
export const damageColor = (d: WorkD, sub?: Pick<SubInfo, "subOnly"> | null) => {
  const dec = decisionOf(d);
  if (dec) return methodColorOf(dec);
  const w = mainWork(pinWorks(d, sub).main);
  return w ? (workDefsNow().find((x) => x.key === w)?.color ?? methodColorOf(d.method)) : methodColorOf(d.method);
};
/** 작업 조각 색(나눠 칠함). 결정이면 null. 세부 부위에만 하는 작업은 조각에서 빼고 damageDots 로 */
export const damagePie = (d: WorkD, sub?: Pick<SubInfo, "subOnly"> | null) => (decisionOf(d) ? null : pieColors(pinWorks(d, sub).main, workDefsNow()));
/** 세부 부위에만 하는 작업 색(번호 오른쪽 위 작은 점) */
export const damageDots = (d: WorkD, sub?: Pick<SubInfo, "subOnly"> | null) => (decisionOf(d) ? [] : pieColors(pinWorks(d, sub).bit, workDefsNow()));
/** 딱지: 작업마다 제 색 글자를 '·'로 잇는다 */
export function WorksText({ d, className = "", sub }: { d: WorkD; className?: string; /** 세부 부위 작업(subsByDamage): 있으면 수리 방법(견적) 규칙대로 '부위 작업·(세부 부위 작업)' */ sub?: (Pick<SubInfo, "subOnly" | "onSub"> & { perSub?: Work[][] }) | null }) {
  const dec = decisionOf(d);
  if (dec) return <span className={className} style={{ color: methodColorOf(dec) }}>{methodName(dec)}</span>;
  const defs = workDefsNow();
  const ws = damageWorks(d);
  if (!ws.length) return <span className={`${className} text-[var(--muted)]`}>작업 없음</span>;
  const { main, bit } = methodSplit(ws, sub);
  const dot = <span className="text-[var(--muted)]">·</span>;
  const words = (list: Work[]) =>
    list.map((w, i) => {
      const def = defs.find((x) => x.key === w);
      return (
        <span key={w}>
          {i > 0 && dot}
          <span style={{ color: def?.color }}>{def?.name ?? w}</span>
        </span>
      );
    });
  return (
    <span className={className}>
      {words(main)}
      {bit.length > 0 && (
        <>
          {main.length > 0 && dot}
          <span className="text-[var(--muted)]">(</span>
          {/* 세부 부위마다 하나, 부위 칸 차례대로(대표 2026-12-17 "세 개면 세 개로"). 한 세부 부위에 작업이 여럿이면 '+' */}
          {sub?.perSub?.length
            ? sub.perSub
                .map((x) => x.filter((w) => ws.includes(w)))
                .filter((x) => x.length)
                .map((x, i) => (
                  <span key={i}>
                    {i > 0 && dot}
                    {x.map((w, j) => {
                      const def = defs.find((y) => y.key === w);
                      return (
                        <span key={w}>
                          {j > 0 && <span className="text-[var(--muted)]">+</span>}
                          <span style={{ color: def?.color }}>{def?.name ?? w}</span>
                        </span>
                      );
                    })}
                  </span>
                ))
            : words(bit)}
          <span className="text-[var(--muted)]">)</span>
        </>
      )}
    </span>
  );
}
/** 여러 진단 줄의 작업 색을 모아 한 딱지에(작업자용 종이 '차체' 딱지, 대표 2026-12-15 "차체도 색을 넣어라") */
export const worksPie = (list: WorkD[]) => {
  const defs = workDefsNow();
  const all = new Set(list.flatMap((d) => (decisionOf(d) ? [] : damageWorks(d))));
  return pieColors(defs.map((w) => w.key).filter((k): k is Work => all.has(k as Work)), defs);
};
/** 차체 딱지(작업 색 세로 띠로 나눠 칠함). 색이 없으면 짙은 회색 */
export function BodyTag({ colors, height = 22 }: { colors: string[]; height?: number }) {
  const id = `bt-${colors.join("").replace(/#/g, "")}`;
  return (
    <svg width={Math.round((height * 44) / 28)} height={height} viewBox="-22 -14 44 28" aria-hidden className="shrink-0">
      <PinPie id={id} shape="pill" colors={colors.length ? colors : ["#374151"]} text="차체" />
    </svg>
  );
}
/** 차체 줄 번호(제 일 없이 탈거·장착만): 그 탈거·장착을 낳은 진단 번호, 색은 탈부착 색 한 가지(대표 2026-12-15 "차체 배지는 번호로") */
export const detachPie = () => pieColors(["detach"], workDefsNow());
export function DetachNo({ seq, size = 28 }: { seq: number | string; size?: number }) {
  const pie = detachPie();
  return (
    <svg width={size} height={size} viewBox="-14 -14 28 28" aria-hidden className="shrink-0">
      <PinPie id={`dd-${String(seq)}-${pie.join("").replace(/#/g, "")}`} shape={lookNow().shapes.full} colors={pie} text={String(seq)} />
    </svg>
  );
}
/** 목록 번호(그림 기호와 같은 모양) */
export function DamageNo({ d, seq, size = 28, sub }: { d: WorkD; seq: number | string; size?: number; /** 세부 부위에만 하는 작업(작은 점) */ sub?: Pick<SubInfo, "subOnly"> | null }) {
  const pie = damagePie(d, sub);
  const dots = damageDots(d, sub);
  const dec = decisionOf(d);
  return (
    <svg width={size} height={size} viewBox="-14 -14 28 28" aria-hidden className="shrink-0">
      {pie ? (
        <PinPie id={`dn-${String(seq)}-${pie.join("").replace(/#/g, "")}`} shape={isPartPaint(d) && !damageWorks(d).includes("paint") ? lookNow().shapes.part : lookNow().shapes.full} colors={pie} text={String(seq)} dots={dots} />
      ) : (
        <PinPie id={`dn-${String(seq)}-dec`} shape={lookNow().shapes.decision} colors={[dec ? methodColorOf(dec) : "#8a949b"]} text={String(seq)} />
      )}
    </svg>
  );
}
/** 진단 줄 → 그림 칠(수리 방법 색, 정도가 셀수록 진하게) */
export const damageFills = (list: Damage[], faint = false, flat = false, subs?: PinSubs): MapFill[] =>
  list.map((d) => ({ part: d.part, view: viewOf(d), cells: d.cells, color: faint ? "#8a949b" : damageColor(d, subs?.[d.id]), strength: faint ? 0.3 : flat ? 0.45 : 0.3 + damageSeverity(d) * 0.15 }));
/** 진단 줄 → 번호 기호(고른 칸 가운데, 칸이 없으면 부위 가운데) */
export const damagePins = (list: Damage[], subs?: PinSubs): MapPin[] =>
  list.flatMap((d) => {
    const view = pinView(d);
    if (!view) return [];
    const cell = d.cells.length ? d.cells[Math.floor(d.cells.length / 2)] : 4;
    const part = isPartPaint(d);
    const sub = subs?.[d.id];
    const pie = damagePie(d, sub);
    const { main, bit } = pinWorks(d, sub);
    const text = bit.length && !decisionOf(d) ? `${worksText(main, workDefsNow())}·(${worksText(bit, workDefsNow())})` : damageText(d);
    // 나눠 칠함(대표 2026-12-12): 작업 색 조각, 부분 도장은 마름모, 결정(외주·수리 안 함)은 네모. 세부 부위에만 하는 작업은 작은 점(2026-12-21)
    return [{ key: d.id, part: d.part, view, cell, color: damageColor(d, sub), pie: pie ?? [damageColor(d, sub)], dots: damageDots(d, sub), shape: !pie ? lookNow().shapes.decision : part ? lookNow().shapes.part : lookNow().shapes.full, text: String(d.seq), title: `${d.seq}. ${partName(d.part, d.subPart)} · ${cellsLabel(view, d.cells)} · ${text}` }];
  });

/** 입고 때 있던 흠(수리 대상 O 말고 D·S·C·R·W) → 회색 네모 글자. 수리 건 화면에서 차체 도면 패널을 빼면서
 *  진단·작업 그림에 겹쳐 보여 준다(대표 2026-12-06). 진단 번호(동그라미·마름모)와 섞이지 않게 네모로 그린다 */
export const PRIOR_COLOR = "#8a949b";
export const priorMarks = (marks: BodyMark[]) => marks.filter((m) => m.kind !== "O");
export const priorPins = (marks: BodyMark[]): MapPin[] =>
  marks.flatMap((m, i) =>
    m.kind === "O" ? [] : [{ key: `prior-${i}`, part: m.part, view: m.view, cell: m.cell, color: PRIOR_COLOR, shape: "square" as const, text: m.kind, title: `입고 때 있던 흠 · ${MARK_KINDS[m.kind].label} · ${partLabel(m.part)} · ${cellsLabel(m.view, [m.cell])} (수리 안 함)` }],
  );
export function PriorLegend({ marks }: { marks: BodyMark[] }) {
  const list = priorMarks(marks);
  if (!list.length) return null;
  const kinds = [...new Set(list.map((m) => m.kind))];
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--muted)]">
      <PinIcon shape="square" color={PRIOR_COLOR} size={11} />
      회색 네모 = 입고 때 있던 흠(수리 안 함, {list.length}곳):
      {kinds.map((k) => (
        <span key={k}>
          {k} {MARK_KINDS[k].label}
        </span>
      ))}
    </p>
  );
}

/** noSeverity: 정도를 감춘 인쇄(정책값 diagnosis.print_hide_detail)에서는 '진할수록 심함' 설명을 뺀다.
 *  모양은 작업자용 종이 범례와 같게(대표 2026-12-15 "범례를 쓰는 곳에 일괄 적용"): 작업 색 원 + (○한판 ◇부분) */
export function MethodLegend({ noSeverity = false }: { noSeverity?: boolean } = {}) {
  const works = workDefsNow().filter((w) => w.on && w.key !== "spot");
  const decisions = methodChoices().filter((m) => m.key === "outsource" || m.key === "none");
  return (
    <LegendRow
      muted
      items={[...works.map((w) => ({ key: w.key, name: w.name, color: w.color })), ...decisions.map((m) => ({ key: m.key, name: m.name, color: m.color }))]}
      tail={!noSeverity ? <span>· 칸이 진할수록 손상 정도가 심함(경·중·심)</span> : null}
    />
  );
}


/** 작업자용 종이(견적 항목별·작업별) 범례: 이 종이에 나온 작업 색만 솔리드 원으로(대표 2026-12-15 "범례 추가하라", "범례는 솔리드 색상만", "원으로") */
export function SheetLegend({ list }: { list: Damage[] }) {
  const used = new Set(list.flatMap((d) => (decisionOf(d) ? [] : damageWorks(d))));
  const works = workDefsNow().filter((w) => used.has(w.key) && w.key !== "spot");
  const decs = [...new Set(list.map((d) => decisionOf(d)).filter((x): x is NonNullable<typeof x> => !!x))];
  const items = [...works.map((w) => ({ key: w.key, name: w.name, color: w.color })), ...decs.map((k) => ({ key: k, name: methodName(k), color: methodColorOf(k) }))];
  if (!items.length) return null;
  return <LegendRow items={items} tail={<span>{WORD_NOTE}</span>} />;
}

/** 범례 색 표 하나(작업 색·진행 색). 모양은 설정 › 수리 방법 › 그림 색·모양 */
export function Swatch({ color, kind }: { color: string; kind: "work" | "progress" }) {
  return <span className={`inline-block size-3 shrink-0 ${lookNow().legend[kind] === "circle" ? "rounded-full" : ""}`} style={{ background: color }} />;
}
/** 색 없이 테두리만 그린 번호 모양(범례 '(○한판 ◇부분)') */
function ShapeLine({ shape, ink }: { shape: LookShape; ink: string }) {
  const r = 5.4;
  const el =
    shape === "circle" ? <circle r={r} /> : shape === "square" ? <rect x={-r} y={-r} width={r * 2} height={r * 2} rx={1} /> : shape === "diamond" ? <polygon points={`0,${-r * 1.15} ${r * 1.15},0 0,${r * 1.15} ${-r * 1.15},0`} /> : <polygon points={[0, 1, 2, 3, 4, 5].map((i) => `${(r * 1.05 * Math.cos((Math.PI / 3) * i)).toFixed(2)},${(r * 1.05 * Math.sin((Math.PI / 3) * i)).toFixed(2)}`).join(" ")} />;
  return (
    <svg width={13} height={13} viewBox="-7 -7 14 14" aria-hidden className="mr-0.5 shrink-0">
      <g fill="none" stroke={ink} strokeWidth={1.3}>
        {el}
      </g>
    </svg>
  );
}
/** 범례 한 줄(모든 작업 색 범례 공통): 솔리드 색 원 + 이름, 끝에 (○한판 ◇부분) 색 없이 테두리만
 *  (대표 2026-12-15 "범례는 솔리드 색상만", "원으로", "색 없이 원 한판 마름모 부분", "() 안에", "일괄 적용") */
function LegendRow({ items, muted = false, tail }: { items: { key: string; name: string; color: string }[]; muted?: boolean; tail?: ReactNode }) {
  const ink = muted ? "currentColor" : "#000";
  const sh = lookNow().shapes;
  return (
    <p className={`mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 leading-tight ${muted ? "text-xs text-[var(--muted)]" : "text-[12px] text-black"}`}>
      {items.map((w) => (
        <span key={w.key} className="inline-flex items-center gap-1">
          <Swatch color={w.color} kind="work" />
          {w.name}
        </span>
      ))}
      <span className="-ml-2 inline-flex items-center">
        (
        <ShapeLine shape={sh.full} ink={ink} />
        한판
        <span className="ml-1.5" />
        <ShapeLine shape={sh.part} ink={ink} />
        부분)
      </span>
      {tail}
    </p>
  );
}


/** 견적 승인 묶음(진단 줄 id 로 묶임) → 승인 그림 구역. 진단 줄이 없는 묶음(직접 넣은 줄)은 그림에 없다 */
export const approvalZones = (groups: { key: string }[], list: Damage[]) =>
  groups.flatMap((g) => {
    const d = list.find((x) => x.id === g.key);
    return d ? [{ key: g.key, seq: d.seq, part: d.part, view: viewOf(d), cells: d.cells, label: partName(d.part, d.subPart) }] : [];
  });

/** 작업 진행 색(대기·작업 중·끝·안 고침). 공정 칸 진행 색과 같은 값(설정 › 견적 기준 › 수리 방법 › 그림 색·모양, 대표 2026-12-15 "공정 칸의 진행 색을 따라간다") */
export const PROGRESS = {
  wait: { label: "작업 전", get color() { return lookNow().progress.wait; } },
  doing: { label: "작업 중", get color() { return lookNow().progress.doing; } },
  done: { label: "끝", get color() { return lookNow().progress.done; } },
  skip: { label: "안 고침(승인 안 됨)", get color() { return lookNow().progress.skip; } },
} as const;
type Prog = { state: keyof typeof PROGRESS; process: string | null };

export const progressFills = (list: Damage[], prog: Map<string, Prog>): MapFill[] =>
  list.map((d) => {
    const p = prog.get(d.id)?.state ?? "wait";
    return { part: d.part, view: viewOf(d), cells: d.cells, color: PROGRESS[p].color, strength: p === "skip" ? 0.25 : 0.6 };
  });
export const progressPins = (list: Damage[], prog: Map<string, Prog>, processName: (p: string) => string): MapPin[] =>
  list.flatMap((d) => {
    const view = pinView(d);
    if (!view) return [];
    const p = prog.get(d.id) ?? { state: "wait" as const, process: null };
    const cell = d.cells.length ? d.cells[Math.floor(d.cells.length / 2)] : 4;
    const now = p.state === "doing" && p.process ? ` · 지금 ${processName(p.process)}` : p.state === "wait" && p.process ? ` · 첫 공정 ${processName(p.process)}` : "";
    return [{ key: d.id, part: d.part, view, cell, color: PROGRESS[p.state].color, text: String(d.seq), title: `${d.seq}. ${partName(d.part, d.subPart)} · ${damageText(d)} · ${PROGRESS[p.state].label}${now}` }];
  });

export function ProgressLegend({ list, prog, processName }: { list: Damage[]; prog: Map<string, Prog>; processName: (p: string) => string }) {
  return (
    <div className="mt-1 space-y-1 text-xs text-[var(--muted)]">
      <p className="flex flex-wrap gap-x-3 gap-y-1">
        {(Object.keys(PROGRESS) as (keyof typeof PROGRESS)[]).map((k) => (
          <span key={k} className="inline-flex items-center gap-1">
            <Swatch color={PROGRESS[k].color} kind="progress" />
            {PROGRESS[k].label} {list.filter((d) => (prog.get(d.id)?.state ?? "wait") === k).length}
          </span>
        ))}
      </p>
      <ul className="flex flex-wrap gap-x-3 gap-y-0.5">
        {list.map((d) => {
          const p = prog.get(d.id) ?? { state: "wait" as const, process: null };
          return (
            <li key={d.id}>
              {d.seq}. {partName(d.part, d.subPart)} <WorksText d={d} /> — <span style={{ color: p.state === "skip" ? undefined : PROGRESS[p.state].color }}>{PROGRESS[p.state].label}</span>
              {p.state === "doing" && p.process ? `(${processName(p.process)})` : ""}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
