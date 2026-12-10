// 진단 줄을 차 그림에 올리는 공통 값(진단·견적 화면이 같이 쓴다). 상태·이벤트가 없어 서버·브라우저 어디서나 부른다.
import { TV_STATES } from "@/modules/dashboard/tv-rules";
import type { roDamage } from "@/db/schema";
import { cellsLabel, isView, shownView } from "@/modules/repair/body-map";
import { type BodyMark, damageSeverity, MARK_KINDS, partLabel, partName } from "@/modules/repair/rules";
import { baseMethod, methodChoices, methodColorOf, methodName } from "@/modules/repair/method-reg";
import { type MapFill, type MapPin, PinIcon } from "./car-map";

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
export const isPartPaint = (d: Pick<Damage, "method" | "paintScope">) => paintsBody(d.method) && d.paintScope === "part";
/** 진단 줄 → 그림 칠(수리 방법 색, 정도가 셀수록 진하게) */
export const damageFills = (list: Damage[], faint = false, flat = false): MapFill[] =>
  list.map((d) => ({ part: d.part, view: viewOf(d), cells: d.cells, color: faint ? "#8a949b" : methodColor(d.method), strength: faint ? 0.3 : flat ? 0.45 : 0.3 + damageSeverity(d) * 0.15 }));
/** 진단 줄 → 번호 기호(고른 칸 가운데, 칸이 없으면 부위 가운데) */
export const damagePins = (list: Damage[]): MapPin[] =>
  list.flatMap((d) => {
    const view = pinView(d);
    if (!view) return [];
    const cell = d.cells.length ? d.cells[Math.floor(d.cells.length / 2)] : 4;
    const part = isPartPaint(d);
    return [{ key: d.id, part: d.part, view, cell, color: methodColor(d.method), shape: part ? "diamond" : "circle", text: String(d.seq), title: `${d.seq}. ${partName(d.part, d.subPart)} · ${cellsLabel(view, d.cells)} · ${methodName(d.method)}${part ? " · 부분 도장" : ""}` }];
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

/** noSeverity: 정도를 감춘 인쇄(정책값 diagnosis.print_hide_detail)에서는 '진할수록 심함' 설명을 뺀다 */
export function MethodLegend({ noSeverity = false }: { noSeverity?: boolean } = {}) {
  return (
    <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
      {/* 켠 방법만(끈 방법은 범례에서 빠짐, 대표 2026-12-10) */}
      {methodChoices().map((m) => (
        <span key={m.key} className="inline-flex items-center gap-1">
          <span className="size-2.5 rounded-sm" style={{ background: m.color }} />
          {m.name}
        </span>
      ))}
      <span className="inline-flex items-center gap-1">
        · <PinIcon shape="diamond" color="var(--muted)" size={11} />
        마름모는 부분 도장(판 단가 절반), 동그라미는 한판 도장
      </span>
      {!noSeverity && <span>· 칸이 진할수록 손상 정도가 심함(경·중·심)</span>}
    </p>
  );
}


/** 견적 승인 묶음(진단 줄 id 로 묶임) → 승인 그림 구역. 진단 줄이 없는 묶음(직접 넣은 줄)은 그림에 없다 */
export const approvalZones = (groups: { key: string }[], list: Damage[]) =>
  groups.flatMap((g) => {
    const d = list.find((x) => x.id === g.key);
    return d ? [{ key: g.key, seq: d.seq, part: d.part, view: viewOf(d), cells: d.cells, label: partName(d.part, d.subPart) }] : [];
  });

/** 작업 진행 색(대기·작업 중·끝·안 고침). TV 현황판의 작업 대기·작업 중·출고 대기 색과 같다(색약에도 구분되는 색, 대표 결정 2026-11-18) */
export const PROGRESS = {
  wait: { label: "작업 전", color: TV_STATES.wait.color },
  doing: { label: "작업 중", color: TV_STATES.work.color },
  done: { label: "끝", color: TV_STATES.ready.color },
  skip: { label: "안 고침(승인 안 됨)", color: "#d1d5db" },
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
    return [{ key: d.id, part: d.part, view, cell, color: PROGRESS[p.state].color, text: String(d.seq), title: `${d.seq}. ${partName(d.part, d.subPart)} · ${methodName(d.method)} · ${PROGRESS[p.state].label}${now}` }];
  });

export function ProgressLegend({ list, prog, processName }: { list: Damage[]; prog: Map<string, Prog>; processName: (p: string) => string }) {
  return (
    <div className="mt-1 space-y-1 text-xs text-[var(--muted)]">
      <p className="flex flex-wrap gap-x-3 gap-y-1">
        {(Object.keys(PROGRESS) as (keyof typeof PROGRESS)[]).map((k) => (
          <span key={k} className="inline-flex items-center gap-1">
            <span className="size-2.5 rounded-sm" style={{ background: PROGRESS[k].color }} />
            {PROGRESS[k].label} {list.filter((d) => (prog.get(d.id)?.state ?? "wait") === k).length}
          </span>
        ))}
      </p>
      <ul className="flex flex-wrap gap-x-3 gap-y-0.5">
        {list.map((d) => {
          const p = prog.get(d.id) ?? { state: "wait" as const, process: null };
          return (
            <li key={d.id}>
              {d.seq}. {partName(d.part, d.subPart)} <span style={{ color: methodColor(d.method) }}>{methodName(d.method)}{isPartPaint(d) ? "(부분)" : ""}</span> — <span style={{ color: p.state === "skip" ? undefined : PROGRESS[p.state].color }}>{PROGRESS[p.state].label}</span>
              {p.state === "doing" && p.process ? `(${processName(p.process)})` : ""}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
