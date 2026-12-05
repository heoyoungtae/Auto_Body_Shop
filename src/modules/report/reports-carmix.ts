// 27. 차종·부위 분석(대표 2026-12-05 "차종에 따른 부위와 부품이 다른데 그에 대한 집계·통계·분석" → "진행하라").
// 기준: 이 기간에 정비명세서를 발급한 수리 건(매출 분석과 같은 기준, 취소 건 빼고).
// 차형은 차량정보 차형(비면 모델 이름으로 짐작, 설정 › 견적 기준·규칙의 차형 낱말), 국산/수입은 차량정보 → 견적서 순.
import { and, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { estimateLine, repairOrder, repairStatement, roDamage, vehicle, workOrder, workStep } from "@/db/schema";
import { BODY_TYPES, type BodyType, bodyOf, partLabel } from "@/modules/repair/body-map";
import { loadBasis } from "@/modules/repair/estimate-basis-store";
import { METHODS } from "@/modules/repair/rules";
import { type Builder, type RChart, type Row, avg, both, m, pct, round1, sum } from "./kit";

const ORIGIN: Record<string, string> = { dom: "국산", imp: "수입" };
/** 처리 방법 묶음(그림 색이 늘 같게 차례 고정) */
const METHOD_GROUPS: [string, string[]][] = [
  ["교환", ["replace"]],
  ["판금+도장", ["partial"]],
  ["도장만", ["paint"]],
  ["탈부착", ["detach"]],
  ["외주·안 함", ["outsource", "none"]],
];
const TOP_PARTS = 12;

type Case = { roId: string; roNo: string; body: BodyType; maker: string; model: string; origin: string; total: number; parts: number; labor: number; minutes: number; damages: { part: string; method: string }[]; partLines: { name: string; qty: number; won: number }[] };

export const carMixReport: Builder = async (c) => {
  const basis = await loadBasis(c.db);
  const load = async (p: { from: string; to: string }): Promise<Case[]> => {
    const rows = await c.db
      .select({ s: repairStatement, ro: repairOrder, v: vehicle })
      .from(repairStatement)
      .innerJoin(repairOrder, eq(repairOrder.id, repairStatement.repairOrderId))
      .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
      .where(and(gte(repairStatement.issuedOn, p.from), lte(repairStatement.issuedOn, p.to), ne(repairOrder.status, "cancelled")));
    if (!rows.length) return [];
    const roIds = [...new Set(rows.map((r) => r.ro.id))];
    const estIds = rows.map((r) => r.s.estimateId).filter((x): x is string => !!x);
    const [dmg, lines, steps] = await Promise.all([
      c.db.select({ ro: roDamage.repairOrderId, part: roDamage.part, method: roDamage.method }).from(roDamage).where(inArray(roDamage.repairOrderId, roIds)),
      estIds.length ? c.db.select({ est: estimateLine.estimateId, name: estimateLine.name, category: estimateLine.category, qty: estimateLine.qty, unit: estimateLine.unitWon, approved: estimateLine.approved }).from(estimateLine).where(inArray(estimateLine.estimateId, estIds)) : Promise.resolve([]),
      c.db.select({ ro: workOrder.repairOrderId, min: workStep.actualMinutes }).from(workStep).innerJoin(workOrder, eq(workOrder.id, workStep.workOrderId)).where(inArray(workOrder.repairOrderId, roIds)),
    ]);
    const byRo = new Map<string, Case>();
    for (const r of rows) {
      const prev = byRo.get(r.ro.id);
      if (prev) {
        prev.total += r.s.totalWon;
        prev.parts += r.s.partsWon;
        prev.labor += r.s.laborWon;
        continue;
      }
      const est = r.s.estimateId;
      byRo.set(r.ro.id, {
        roId: r.ro.id,
        roNo: r.ro.docNo,
        body: bodyOf(r.v, basis.bodyWords),
        maker: r.v.maker?.trim() || "제조사 모름",
        model: r.v.model?.trim() || "모델 모름",
        origin: ORIGIN[r.v.origin ?? ""] ?? "모름",
        total: r.s.totalWon,
        parts: r.s.partsWon,
        labor: r.s.laborWon,
        minutes: 0,
        damages: dmg.filter((d) => d.ro === r.ro.id),
        partLines: lines.filter((l) => l.est === est && l.category === "part" && l.approved !== false).map((l) => ({ name: l.name, qty: l.qty, won: l.qty * l.unit })),
      });
    }
    for (const s of steps) {
      const k = byRo.get(s.ro);
      if (k && s.min) k.minutes += s.min;
    }
    return [...byRo.values()];
  };
  const [a, b] = await both(c, load);

  const perCase = (xs: Case[]) => ({
    n: xs.length,
    total: avg(xs.map((x) => x.total)),
    parts: avg(xs.map((x) => x.parts)),
    hours: avg(xs.filter((x) => x.minutes > 0).map((x) => x.minutes / 60)),
    dmg: avg(xs.map((x) => x.damages.length)),
  });
  const topParts = (xs: Case[], n = 3) => {
    const cnt = new Map<string, number>();
    for (const x of xs) for (const d of x.damages) cnt.set(d.part, (cnt.get(d.part) ?? 0) + 1);
    return [...cnt.entries()]
      .sort((p, q) => q[1] - p[1])
      .slice(0, n)
      .map(([p, k]) => `${partLabel(p)} ${k}`)
      .join(" · ");
  };
  const group = <K extends string>(xs: Case[], key: (x: Case) => K) => {
    const g = new Map<K, Case[]>();
    for (const x of xs) g.set(key(x), [...(g.get(key(x)) ?? []), x]);
    return g;
  };

  // 차형별
  const bodies = [...group(a, (x) => x.body).entries()].sort((p, q) => q[1].length - p[1].length);
  const tBody: Row[] = bodies.map(([k, xs]) => {
    const s = perCase(xs);
    return { cells: [BODY_TYPES[k], s.n, round1(pct(s.n, a.length)), s.total, s.parts, round1(s.hours), round1(s.dmg), topParts(xs) || "—"] };
  });
  // 제조사·모델별
  const models = [...group(a, (x) => `${x.maker}\u0000${x.model}`).entries()].sort((p, q) => q[1].length - p[1].length);
  const tModel: Row[] = models.slice(0, 100).map(([k, xs]) => {
    const [mk, md] = k.split("\u0000");
    const s = perCase(xs);
    return { cells: [mk, md, BODY_TYPES[xs[0].body], xs[0].origin, s.n, s.total, round1(s.hours), topParts(xs) || "—"] };
  });
  // 국산·수입
  const origins = [...group(a, (x) => x.origin).entries()].sort((p, q) => q[1].length - p[1].length);
  const tOrigin: Row[] = origins.map(([k, xs]) => {
    const s = perCase(xs);
    return { cells: [k, s.n, round1(pct(s.n, a.length)), s.total, s.parts, round1(s.hours)] };
  });
  // 부위별 처리 방법
  const partCnt = new Map<string, Map<string, number>>();
  for (const x of a)
    for (const d of x.damages) {
      const g = METHOD_GROUPS.find(([, ms]) => ms.includes(d.method))?.[0] ?? "외주·안 함";
      const mm = partCnt.get(d.part) ?? new Map<string, number>();
      mm.set(g, (mm.get(g) ?? 0) + 1);
      partCnt.set(d.part, mm);
    }
  const partsSorted = [...partCnt.entries()].map(([p, mm]) => ({ p, mm, n: sum([...mm.values()], (v) => v) })).sort((x, y) => y.n - x.n);
  const tPart: Row[] = partsSorted.map(({ p, mm, n }) => ({ cells: [partLabel(p), n, ...METHOD_GROUPS.map(([g]) => mm.get(g) ?? 0), round1(pct(mm.get("교환") ?? 0, n))] }));
  // 많이 쓴 부품(이름 × 차형)
  const pu = new Map<string, { name: string; body: BodyType; qty: number; won: number; models: Set<string> }>();
  for (const x of a)
    for (const l of x.partLines) {
      const k = `${l.name}\u0000${x.body}`;
      const g = pu.get(k) ?? { name: l.name, body: x.body, qty: 0, won: 0, models: new Set<string>() };
      g.qty += l.qty;
      g.won += l.won;
      g.models.add(`${x.maker} ${x.model}`);
      pu.set(k, g);
    }
  const tUse: Row[] = [...pu.values()]
    .sort((x, y) => y.qty - x.qty || y.won - x.won)
    .slice(0, 200)
    .map((g) => ({ cells: [g.name, BODY_TYPES[g.body], g.qty, g.won, g.models.size, [...g.models].slice(0, 3).join(" · ")] }));

  // 그림
  const heatParts = partsSorted.slice(0, TOP_PARTS).map((x) => x.p);
  const heatBodies = bodies.map(([k]) => k);
  const charts: RChart[] = [
    {
      key: "bodies",
      title: "차형별 수리 건수",
      help: "rep.c.mixBodies",
      kind: "hbar",
      unit: "건",
      cats: bodies.map(([k]) => BODY_TYPES[k]),
      series: [{ label: "수리", values: bodies.map(([, xs]) => xs.length) }],
      tags: bodies.map(([, xs]) => `${xs.length}건 (${Math.round(pct(xs.length, a.length) ?? 0)}%)`),
      empty: "이 기간 정비명세서를 발급한 수리 건이 없습니다.",
    },
    {
      key: "bodyParts",
      title: "차형 × 부위 손상",
      help: "rep.c.mixHeat",
      kind: "heat",
      unit: "건",
      cats: heatBodies.map((k) => BODY_TYPES[k]),
      series: [],
      cols: heatParts.map((p) => partLabel(p)),
      grid: heatBodies.map((k) => heatParts.map((p) => sum(group(a, (x) => x.body).get(k) ?? [], (x) => x.damages.filter((d) => d.part === p).length))),
      empty: "이 기간 손상 부위 기록이 없습니다.",
      note: `많이 다친 부위 ${heatParts.length}곳, 진할수록 많음`,
    },
    {
      key: "methods",
      title: "부위별 처리 방법",
      help: "rep.c.mixMethods",
      kind: "stack",
      unit: "건",
      cats: partsSorted.slice(0, TOP_PARTS).map((x) => partLabel(x.p)),
      series: METHOD_GROUPS.map(([g]) => ({ label: g, values: partsSorted.slice(0, TOP_PARTS).map((x) => x.mm.get(g) ?? 0) })),
      empty: "이 기간 손상 부위 기록이 없습니다.",
    },
    {
      key: "hours",
      title: "차형별 건당 작업 시간·견적",
      help: "rep.c.mixHours",
      kind: "hbar",
      unit: "시간",
      cats: bodies.map(([k]) => BODY_TYPES[k]),
      series: [{ label: "건당 작업 시간", values: bodies.map(([, xs]) => round1(perCase(xs).hours)) }],
      tags: bodies.map(([, xs]) => {
        const s = perCase(xs);
        return `${s.hours == null ? "—" : `${round1(s.hours)}시간`} · ${s.total == null ? "—" : `${Math.round(s.total / 10000).toLocaleString("ko-KR")}만원`}`;
      }),
      empty: "이 기간 작업 시간 기록이 없습니다.",
      note: "막대 = 건당 작업 시간(공정 실제 시간 합), 끝 글자 = 건당 시간 · 건당 매출",
    },
  ];

  const pa = perCase(a);
  const pb = perCase(b);
  const imp = (xs: Case[]) => pct(xs.filter((x) => x.origin === "수입").length, xs.filter((x) => x.origin !== "모름").length);
  return {
    charts,
    kpis: [
      m("n", "수리 건수", "건", pa.n, pb.n, { note: "이 기간 정비명세서를 발급한 수리 건" }),
      m("total", "건당 매출", "원", pa.total, pb.total, { better: "up" }),
      m("hours", "건당 작업 시간", "시간", round1(pa.hours), round1(pb.hours), { better: "down", note: "공정 실제 시간 합(관제 따라 진행한 차는 관제 시간)" }),
      m("dmg", "건당 손상 부위", "건", round1(pa.dmg), round1(pb.dmg)),
      m("imp", "수입차 비율", "%", round1(imp(a)), round1(imp(b)), { note: "국산/수입을 아는 차 중" }),
    ],
    tables: [
      { key: "body", title: "차형별", help: "rep.t.mixBody", cols: [{ label: "차형" }, { label: "수리", unit: "건", num: true }, { label: "비율", unit: "%", num: true }, { label: "건당 매출", unit: "원", num: true }, { label: "건당 부품비", unit: "원", num: true }, { label: "건당 작업", unit: "시간", num: true }, { label: "건당 손상 부위", unit: "건", num: true }, { label: "많이 다친 부위" }], rows: tBody, empty: "이 기간 정비명세서를 발급한 수리 건이 없습니다.", total: false },
      { key: "origin", title: "국산·수입", help: "rep.t.mixOrigin", cols: [{ label: "구분" }, { label: "수리", unit: "건", num: true }, { label: "비율", unit: "%", num: true }, { label: "건당 매출", unit: "원", num: true }, { label: "건당 부품비", unit: "원", num: true }, { label: "건당 작업", unit: "시간", num: true }], rows: tOrigin, empty: "자료가 없습니다.", total: false },
      { key: "part", title: "부위별 처리 방법", help: "rep.t.mixPart", cols: [{ label: "부위" }, { label: "손상", unit: "건", num: true }, ...METHOD_GROUPS.map(([g]) => ({ label: g, unit: "건" as const, num: true })), { label: "교환 비율", unit: "%", num: true }], rows: tPart, empty: "이 기간 손상 부위 기록이 없습니다.", total: false },
      { key: "model", title: "제조사·모델별", help: "rep.t.mixModel", cols: [{ label: "제조사" }, { label: "모델" }, { label: "차형" }, { label: "국산/수입" }, { label: "수리", unit: "건", num: true }, { label: "건당 매출", unit: "원", num: true }, { label: "건당 작업", unit: "시간", num: true }, { label: "많이 다친 부위" }], rows: tModel, empty: "자료가 없습니다.", total: false, folded: true },
      { key: "use", title: "많이 쓴 부품(차형별)", help: "rep.t.mixUse", cols: [{ label: "부품" }, { label: "차형" }, { label: "수량", unit: "건", num: true }, { label: "부품비", unit: "원", num: true }, { label: "모델 수", unit: "건", num: true }, { label: "모델(앞 3개)" }], rows: tUse, empty: "승인한 견적 부품 줄이 없습니다.", total: false, folded: true },
    ],
    notes: [`처리 방법은 ${Object.values(METHODS).length}가지를 ${METHOD_GROUPS.map(([g]) => g).join("·")}로 묶었습니다. 차형은 차량정보 차형, 비었으면 모델 이름으로 짐작합니다(설정 › 견적 기준 › 구분·차형 낱말).`],
  };
};
