// 26. 작업 효율 평가(대표 2026-12-05, 2026-12-18 28 작업시간 분석 기준으로): 우리 공정 칸(근태 기준 시간)으로 작업자별 품질·속도·작업량·기록 성실도·다능공 → 배점 합 → 판정.
// 계산은 staff/work-eval.ts, 기준은 설정 › 인사 기준 › 작업 효율 평가. 목적·방법·기준·조건·판정 설명은 ? 도움말(대표 2026-12-05).
import { seoulDateTime } from "@/modules/platform/time";
import { CRITERIA, evaluatePeriod } from "@/modules/staff/work-eval";
import { type Builder, type ChartTone, type RChart, type Row, avg, both, m, round1, tsRange } from "./kit";
import { recentPeriods, shortLabel } from "./period";
import { BODY_TYPES, type BodyType } from "@/modules/repair/body-map";

const TONE = { A: "ok", B: undefined, C: "warn", D: "danger", "자료 부족": undefined } as const;

export const workEvalReport: Builder = async (c) => {
  const [a, b] = await both(c, async (p) => {
    const { start, end } = tsRange(p);
    return evaluatePeriod(c.db, start, end);
  });
  const o = a.opts;
  const scored = (x: typeof a) => x.rows.filter((r) => r.total != null);
  const tScore: Row[] = a.rows.map((r) => ({
    cells: [r.worker, r.grade, r.total, ...CRITERIA.map((k) => r.scores[k.k]), r.valid, r.excluded],
    tone: TONE[r.grade],
  }));
  const tBasis: Row[] = a.rows.map((r) => ({
    cells: [r.worker, r.done, r.valid, r.batch, r.redo, round1(r.redoRate), r.speedIndex == null ? null : round1(r.speedIndex), r.speedN, round1(r.volume), r.kinds.join("·") || "—"],
  }));
  const tExcl: Row[] = a.excl
    .sort((x, y) => y.task.end.getTime() - x.task.end.getTime())
    .slice(0, 300)
    .map((e) => ({ cells: [e.task.plate, e.task.partName, e.task.task, e.task.worker ?? "—", seoulDateTime(e.task.end), e.why], href: e.task.roId ? `/repairs/${e.task.roId}` : undefined }));
  const tBase: Row[] = a.base.table
    .sort((x, y) => x.task.localeCompare(y.task, "ko") || x.part.localeCompare(y.part, "ko") || (x.body ?? "").localeCompare(y.body ?? ""))
    .map((x) => ({ cells: [x.body ? (BODY_TYPES[x.body as BodyType] ?? x.body) : "모든 차형", x.part, x.task, x.n, round1(x.median)] }));
  const allDone = (x: typeof a) => x.rows.reduce((s, r) => s + r.done, 0);
  const allExcl = (x: typeof a) => x.rows.reduce((s, r) => s + r.excluded, 0);
  // 분석 그림(대표 2026-12-05): 총점(판정 색·기준선), 5기준 묶음, 기간별 평균 총점
  const sc = scored(a);
  const CHART_TONE: Record<string, ChartTone | null> = { A: "ok", B: null, C: "warn", D: "danger" };
  const ps = recentPeriods(c.p, 6);
  const trend = await Promise.all(
    ps.map(async (p) => {
      const { start, end } = tsRange(p);
      const x = p.from === c.p.from && p.to === c.p.to ? a : await evaluatePeriod(c.db, start, end, o);
      return round1(avg(x.rows.filter((r) => r.total != null).map((r) => r.total!)));
    }),
  );
  const charts: RChart[] = [
    {
      key: "total",
      title: "작업자별 총점",
      help: "rep.c.evalTotal",
      kind: "hbar",
      unit: "점",
      cats: sc.map((r) => r.worker),
      series: [{ label: "총점", values: sc.map((r) => r.total) }],
      tones: sc.map((r) => CHART_TONE[r.grade] ?? null),
      tags: sc.map((r) => `${round1(r.total)}점 ${r.grade}`),
      marks: [
        { at: o.grades.A, label: `A ${o.grades.A}` },
        { at: o.grades.B, label: `B ${o.grades.B}` },
        { at: o.grades.C, label: `C ${o.grades.C}` },
      ],
      max: 100,
      empty: "판정이 나온 작업자가 없습니다(자료 부족만 있으면 그리지 않음).",
    },
    {
      key: "criteria",
      title: "작업자별 기준 점수",
      help: "rep.c.evalCriteria",
      kind: "hbar",
      unit: "점",
      cats: sc.map((r) => r.worker),
      series: CRITERIA.map((k) => ({ label: k.label, values: sc.map((r) => (r.scores[k.k] == null ? null : round1(r.scores[k.k]))) })),
      max: 100,
      empty: "판정이 나온 작업자가 없습니다.",
      note: "각 기준 100점 만점(배점을 곱하기 전)",
    },
    {
      key: "trend",
      title: "기간별 평균 총점",
      help: "rep.c.evalTrend",
      kind: "bar",
      unit: "점",
      cats: ps.map(shortLabel),
      series: [{ label: "평균 총점", values: trend }],
      max: 100,
      empty: "앞 기간들에도 판정이 나온 작업자가 없습니다.",
      note: "맨 오른쪽이 이번 기간",
    },
  ];

  return {
    charts,
    kpis: [
      m("people", "평가한 작업자", "건", scored(a).length, scored(b).length, { note: "판정이 나온 사람(자료 부족 빼고)" }),
      m("short", "자료 부족", "건", a.rows.length - scored(a).length, b.rows.length - scored(b).length, { note: `유효 작업 ${o.minTasks}건 미만` }),
      m("avg", "평균 총점", "점", round1(avg(scored(a).map((r) => r.total!))), round1(avg(scored(b).map((r) => r.total!))), { better: "up" }),
      m("excl", "뺀 기록 비율", "%", allDone(a) ? round1((allExcl(a) / allDone(a)) * 100) : null, allDone(b) ? round1((allExcl(b) / allDone(b)) * 100) : null, { better: "down", note: "이상 기록으로 빼고 센 비율(높으면 기록 습관부터)" }),
    ],
    tables: [
      {
        key: "score",
        title: "평가표",
        help: "rep.t.evalScore",
        cols: [{ label: "작업자" }, { label: "판정" }, { label: "총점", unit: "점", num: true }, ...CRITERIA.map((k) => ({ label: `${k.label}(${o.weights[k.k]})`, unit: "점" as const, num: true })), { label: "유효 작업", unit: "건", num: true }, { label: "뺀 기록", unit: "건", num: true }],
        rows: tScore,
        empty: "이 기간 끝난 공정 칸이 없습니다.",
        total: false,
      },
      {
        key: "basis",
        title: "점수 근거",
        help: "rep.t.evalBasis",
        cols: [{ label: "작업자" }, { label: "완료", unit: "건", num: true }, { label: "유효", unit: "건", num: true }, { label: "몰아 누르기", unit: "건", num: true }, { label: "다시 한 작업", unit: "건", num: true }, { label: "다시 한 비율", unit: "%", num: true }, { label: "속도 지수", unit: "점", num: true }, { label: "속도 근거", unit: "건", num: true }, { label: "가중 작업량", unit: "점", num: true }, { label: "할 줄 아는 작업" }],
        rows: tBasis,
        total: false,
        folded: true,
      },
      { key: "excl", title: "뺀 기록", help: "rep.t.evalExcl", cols: [{ label: "차량번호" }, { label: "파츠" }, { label: "작업" }, { label: "작업자" }, { label: "완료 시각" }, { label: "뺀 까닭" }], rows: tExcl, empty: "뺀 기록이 없습니다.", total: false, folded: true },
      { key: "base", title: "기준 시간(차형·파츠·작업 중앙값)", help: "rep.t.evalBase", cols: [{ label: "차형" }, { label: "파츠" }, { label: "작업" }, { label: "표본", unit: "건", num: true }, { label: "중앙값(분)", num: true }], rows: tBase, empty: "기준 시간을 낼 만큼 기록이 아직 없습니다.", total: false, folded: true },
    ],
    notes: [`기준은 설정 › 인사 기준 › 작업 효율 평가(배점 ${CRITERIA.map((k) => `${k.label} ${o.weights[k.k]}`).join("·")}).`],
  };
};
