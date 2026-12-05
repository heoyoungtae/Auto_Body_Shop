// 26. 작업 효율 평가(대표 2026-12-05): 관제 작업 기록으로 작업자별 품질·속도·작업량·기록 성실도·다능공 → 배점 합 → 판정.
// 계산은 staff/work-eval.ts, 기준은 설정 › 인사 기준 › 작업 효율 평가. 목적·방법·기준·조건·판정 설명은 ? 도움말(대표 2026-12-05).
import { seoulDateTime } from "@/modules/platform/time";
import { CRITERIA, evaluatePeriod } from "@/modules/staff/work-eval";
import { type Builder, type Row, avg, both, m, round1, tsRange } from "./kit";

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
    .filter((x) => x.n >= o.baselineMin)
    .sort((x, y) => x.task.localeCompare(y.task, "ko") || x.part.localeCompare(y.part, "ko"))
    .map((x) => ({ cells: [x.part, x.task, x.n, round1(x.median)] }));
  const allDone = (x: typeof a) => x.rows.reduce((s, r) => s + r.done, 0);
  const allExcl = (x: typeof a) => x.rows.reduce((s, r) => s + r.excluded, 0);
  return {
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
        empty: "이 기간 관제 작업 기록이 없습니다.",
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
      { key: "base", title: "기준 시간(파츠·작업 중앙값)", help: "rep.t.evalBase", cols: [{ label: "파츠" }, { label: "작업" }, { label: "표본", unit: "건", num: true }, { label: "중앙값(분)", num: true }], rows: tBase, empty: "기준 시간을 낼 만큼 기록이 아직 없습니다.", total: false, folded: true },
    ],
    notes: [`기준은 설정 › 인사 기준 › 작업 효율 평가(배점 ${CRITERIA.map((k) => `${k.label} ${o.weights[k.k]}`).join("·")}).`],
  };
};
