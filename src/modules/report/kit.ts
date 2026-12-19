// 보고서 한 장의 모양(숫자 줄·표·추이)과 보고서 만들 때 같이 쓰는 도구. 화면·엑셀(CSV)·인쇄가 같은 모양을 쓴다.
import type { Db } from "@/db/client";
import type { Role } from "@/modules/auth/roles";
import type { PanelHelpKey } from "@/modules/help/panels";
import type { Period } from "./period";
import type { Metric, Unit } from "./service";

export type Actor = { id: string; roles: Role[] };
export type Ctx = { db: Db; actor: Actor; p: Period; q: Period; now: Date; today: string; /** 보고서별 추가 조건(계정별 원장의 계정 등) */ opt?: Record<string, string | undefined> };

export type Cell = string | number | null;
export type Col = { label: string; unit?: Unit; /** 숫자 칸(오른쪽 맞춤·합계) */ num?: boolean };
export type Row = { cells: Cell[]; href?: string; tone?: "danger" | "warn" | "ok" };
export type RTable = {
  key: string;
  title: string;
  help: PanelHelpKey;
  cols: Col[];
  rows: Row[];
  /** 합계 줄(없으면 숫자 칸을 더해 만든다. false 면 합계 줄 없음) */
  total?: Cell[] | false;
  /** 줄이 없을 때 */
  empty?: string;
  /** 표 아래 한 줄 설명 */
  note?: string;
  /** 지금 기준(기간과 무관) */
  now?: boolean;
  /** 처음에 접어 둔다(줄이 많은 상세 표, 대표 2026-12-05). 제목·줄 수만 보이고 누르면 펼침 */
  folded?: boolean;
};
/** 추이: 날짜별 값을 기간 칸에 모은다 */
export type TrendDef = { key: string; label: string; unit: Unit; load: (db: Db, from: string, to: string) => Promise<{ on: string; w?: number }[]> };
/** 분석 그림(대표 2026-12-05). 서버에서 SVG로 그려 화면·인쇄·PDF에 그대로, 한글 내보내기는 그림 + 값 표.
 * hbar: 가로 막대(계열 여러 개면 묶음), stack: 가로 쌓은 막대, bar: 세로 막대, heat: 칸 그림(rows × cols) */
export type ChartTone = "ok" | "warn" | "danger" | "neutral";
export type RChart = {
  key: string;
  title: string;
  help: PanelHelpKey;
  kind: "hbar" | "stack" | "bar" | "heat" | "scatter";
  unit: Unit;
  /** 범주(가로 막대의 줄, 세로 막대의 칸, 칸 그림의 줄) */
  cats: string[];
  /** 계열(색은 계열 차례대로 고정, 칸 그림은 계열 하나 = 줄 하나 대신 grid) */
  series: { label: string; values: (number | null)[] }[];
  /** 칸 그림의 열 이름과 값(줄 = cats) */
  cols?: string[];
  grid?: number[][];
  /** 계열 하나일 때 범주별 상태 색(판정 등, 글자 표시와 함께) */
  tones?: (ChartTone | null)[];
  /** 막대 끝 글자(없으면 값) */
  tags?: (string | null)[];
  /** 기준선 */
  marks?: { at: number; label: string }[];
  /** 축 최댓값(없으면 값 최댓값) */
  max?: number;
  empty?: string;
  note?: string;
  /** 세로 막대: 칸마다 선으로 잇는 값(분포 위 정규분포 기대 건수 등, 대표 2026-12-17) */
  curve?: number[];
  /** 세로 막대: 칸 자리(0 = 첫 칸 왼쪽, cats.length = 끝 칸 오른쪽)에 세로 점선(평균·중앙값·±2σ·표준 등) */
  vmarks?: { at: number; label: string }[];
  /** 세로 막대: 값 자리에 가로 점선(해낼 수 있는 시간 등) */
  hline?: { at: number; label: string };
  /** 점 그림(scatter): 가로 x(xUnit), 세로 y(unit) */
  points?: { x: number; y: number; tip?: string }[];
  xUnit?: Unit;
  /** 점 그림 추세선 y = a + b·x */
  line?: { a: number; b: number };
};
/** 보고서별 보기 기준(주소 b=, 기간을 바꿔도 이어 감). 예: 차종·부위 분석의 출고 건/입고 건 */
export type ReportViews = {
  label: string;
  help: PanelHelpKey;
  value: string;
  options: { value: string; label: string }[];
  note?: string;
  /** 보기 아래 거르기 줄(주소 key 값, '' = 전체). 다른 보기·기간으로 가도 이어 간다 */
  filters?: { key: (typeof REPORT_FILTER_KEYS)[number]; label: string; value: string; options: { value: string; label: string }[] }[];
};
/** 보고서 거르기 주소 이름(작업시간 분석: sh = 근무 구분, t = 대상) */
export const REPORT_FILTER_KEYS = ["sh", "t"] as const;
export type ReportBody = { kpis: Metric[]; tables: RTable[]; charts?: RChart[]; views?: ReportViews; trends?: TrendDef[]; notes?: string[] };
export type Builder = (c: Ctx) => Promise<ReportBody>;

export const tsRange = (p: { from: string; to: string }) => ({
  start: new Date(`${p.from}T00:00:00+09:00`),
  end: new Date(`${p.to}T23:59:59.999+09:00`),
});
export const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);
export const pct = (n: number, d: number) => (d ? (n / d) * 100 : null);
export const avg = (xs: number[]) => (xs.length ? sum(xs, (x) => x) / xs.length : null);
export const round1 = (n: number | null) => (n == null ? null : Math.round(n * 10) / 10);

/** 이번 기간·비교 기간을 같이 계산 */
export async function both<T>(c: Ctx, f: (p: { from: string; to: string }) => Promise<T>): Promise<[T, T]> {
  return Promise.all([f(c.p), f(c.q)]);
}

/** 숫자 줄 하나 */
export function m(key: string, label: string, unit: Unit, value: number | null, prev: number | null, o: Partial<Metric> = {}): Metric {
  return { key, label, unit, value, prev, ...o };
}

/** 키별로 모아 세기(건수·합계) */
export function groupBy<T>(xs: T[], key: (x: T) => string, w: (x: T) => number = () => 1) {
  const out = new Map<string, number>();
  for (const x of xs) out.set(key(x), (out.get(key(x)) ?? 0) + w(x));
  return out;
}

/** 합계 줄: 숫자 칸만 더한다 */
export function totalRow(t: RTable): Cell[] | null {
  if (t.total === false || !t.rows.length) return null;
  if (t.total) return t.total;
  if (!t.cols.some((c) => c.num)) return null;
  return t.cols.map((c, i) => (i === 0 ? "합계" : c.num && c.unit !== "%" && c.unit !== "일" && c.unit !== "점" && c.unit !== "회" ? sum(t.rows, (r) => (typeof r.cells[i] === "number" ? (r.cells[i] as number) : 0)) : null));
}

const DAY = 864e5;
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
