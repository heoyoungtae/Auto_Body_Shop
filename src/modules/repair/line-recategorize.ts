// 견적 줄 항목 구분 다시 분류(대표 2026-12-03): 구분이 8가지로 늘면서(도색·판금·복원·범퍼 오버홀·탈부착·부분도색·부품·기타)
// 그 전에 만든 견적 줄이 잘못 나뉘어 있다(부분도색이 도색 칸에, 재조립이 기타 칸에 등).
// - 이미 발급·승인·출고한 견적이라도 구분만 고친다. 금액·이름·승인 여부는 그대로.
// - 고치면 같은 견적으로 발급한 정비명세서 내역(snapshot.lines)의 구분도 같이 고쳐, 거래명세서 항목별 금액에 바로 반영된다.
// - 감사 로그(estimate.recategorize)에 줄마다 이전·이후 구분을 남긴다.
// - 부품 줄은 부품 코드·등록 품목이 붙어 있어 구분을 바꾸지 않고, 공임 줄을 부품으로 바꾸지도 않는다(거래명세서에서는 부품·기타가 한 칸).
// - '규칙대로 맞추기'는 견적을 만들 때(buildLines)와 같은 규칙으로 제안만 하고, 저장은 미리 보기에서 확인한 뒤.
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimate, estimateLine, repairStatement, roDamage } from "@/db/schema";
import { rolesFor } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { bumperDetachOn, type CatWords, DEFAULT_CAT_WORDS, type EstimateCalc, isBumperDetachLine, nameHas } from "./estimate-basis";
import { loadBasis } from "./estimate-basis-store";
import { isLineCategory, LINE_CATEGORIES, normCategory, smallPartOf, type LineCategory } from "./estimate-rules";

export class RecategorizeError extends UserError {}
type Actor = { id: string; roles: Role[] };

/** 구분을 고칠 수 있는 사람: 견적 쓰는 사람(상담원·공장장·대표)과 월 마감하는 사람(회계·대표) */
const FIXERS: Role[] = [...new Set([...rolesFor("estimate.write"), ...rolesFor("money.close_month")])];
export const canRecategorize = (actor: { roles: Role[] }) => actor.roles.some((r) => FIXERS.includes(r));

type RuleLine = { category: string; laborCode: string | null; name: string };
type RuleDamage = { part: string; subPart?: string | null; method: string; paintScope?: string | null } | null | undefined;

/**
 * 규칙으로 본 구분. 견적을 만들 때(buildLines)와 같은 기준이고, 코드가 없는(손으로 적은) 줄은 이름으로 본다.
 * 알 수 없으면 지금 구분을 그대로 둔다. 부품 줄은 늘 부품.
 */
export function ruleCategory(l: RuleLine, d?: RuleDamage, calc?: EstimateCalc, words: CatWords = DEFAULT_CAT_WORDS, bumperDetach = false): LineCategory {
  const now = normCategory(l.category);
  if (now === "part") return "part";
  const code = l.laborCode ?? "";
  const name = (l.name ?? "").replace(/\s+/g, "");
  const small = !!smallPartOf(d?.subPart, calc);
  const bumperOvh = !!d && /bumper$/.test(d.part) && d.method === "partial" && d.paintScope !== "part" && !small;
  const partScope = d?.paintScope === "part";

  if (/^(OUT-|CAL$|TOW$|WASH$)/.test(code)) return "etc";
  if (/^(RST-|SHT-wheel|PNT-wheel)/.test(code) || nameHas(name, words.restore)) return "restore";
  if (code.startsWith("OVH-") || nameHas(name, words.bumper)) return "bumper";
  if (bumperOvh && /^(SHT|PNT|MAT|INR|RI|RR)-bumper/.test(code)) return "bumper";
  // 설정 '범퍼 탈부착도 범퍼 오버홀로'(대표 2026-12-08, 처음엔 꺼짐): 교환 때 탈부착은 그대로
  if (bumperDetach && isBumperDetachLine({ ...l, category: now }, words.detach)) return "bumper";
  if (/^(SPOT|TOUCH|PNT-molding|PNT-spoiler)/.test(code)) return "spot";
  if (/^(PNT|MAT|INR)-/.test(code) && (partScope || small)) return "spot";
  if (nameHas(name, words.spot)) return "spot";
  if (/^(RI|RR)-/.test(code) || nameHas(name, words.detach)) return "detach";
  if (code.startsWith("SHT-") || nameHas(name, words.sheet)) return "sheet";
  if (/^(PNT|MAT|INR)-/.test(code) || nameHas(name, words.paint)) return "paint";
  if (nameHas(name, words.etc)) return "etc";
  return now;
}

export type RecatLine = {
  id: string;
  seq: number;
  name: string;
  /** 공급가액(수량 × 단가 + 공임) */
  won: number;
  approved: boolean | null;
  category: LineCategory;
  suggested: LineCategory;
  /** 제안이 규칙이 아니라 배운 답(직원이 같은 줄을 매번 이렇게 고침, 대표 2026-12-07)이면 그 근거 */
  learned?: { n: number; hit: number; fixed: boolean };
  /** 부품 줄은 구분을 바꾸지 않음 */
  locked: boolean;
};
export type RecatEstimate = { id: string; docNo: string; repairOrderId: string; status: string; lines: RecatLine[]; statementNos: string[] };

/** 견적별 줄과 규칙 제안(미리 보기) */
export async function recategorizeView(db: Db, estimateIds: string[]): Promise<RecatEstimate[]> {
  const ids = [...new Set(estimateIds.filter(Boolean))];
  if (!ids.length) return [];
  const ests = await db.select({ id: estimate.id, docNo: estimate.docNo, repairOrderId: estimate.repairOrderId, status: estimate.status, rateCustomerId: estimate.rateCustomerId }).from(estimate).where(inArray(estimate.id, ids));
  const lines = await db.select().from(estimateLine).where(inArray(estimateLine.estimateId, ids)).orderBy(asc(estimateLine.seq));
  const dmgIds = [...new Set(lines.map((l) => l.damageId).filter((x): x is string => !!x))];
  const dmg = dmgIds.length ? await db.select({ id: roDamage.id, part: roDamage.part, subPart: roDamage.subPart, method: roDamage.method, paintScope: roDamage.paintScope }).from(roDamage).where(inArray(roDamage.id, dmgIds)) : [];
  const dById = new Map(dmg.map((d) => [d.id, d]));
  const sts = await db.select({ estimateId: repairStatement.estimateId, docNo: repairStatement.docNo }).from(repairStatement).where(inArray(repairStatement.estimateId, ids));
  const order = new Map(ids.map((id, i) => [id, i]));
  const { calc, catWords, bumperDetach } = await loadBasis(db);
  // 배운 구분(규칙과 다를 때만). 고리를 피하려 동적으로 불러온다
  const L = await import("@/modules/learn/classify-learn-store");
  const lc = await L.loadLearn(db);
  return ests
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    .map(({ rateCustomerId, ...e }) => ({
      ...e,
      statementNos: sts.filter((s) => s.estimateId === e.id).map((s) => s.docNo),
      lines: lines
        .filter((l) => l.estimateId === e.id)
        .map((l) => {
          const category = normCategory(l.category);
          const bo = bumperDetachOn(bumperDetach, rateCustomerId);
          const rule = ruleCategory(l, l.damageId ? dById.get(l.damageId) : null, calc, catWords, bo);
          // 배울 때와 같게: 지금 구분과 상관없이 코드·이름·진단으로 본 규칙 구분
          const pure = ruleCategory({ ...l, category: "etc" }, l.damageId ? dById.get(l.damageId) : null, calc, catWords, bo);
          const lr = L.learnedCategory(lc, l, pure, (k) => L.pickFrom(lc, "cat", k));
          return {
            id: l.id,
            seq: l.seq,
            name: l.name,
            won: l.qty * l.unitWon + l.laborWon,
            approved: l.approved,
            category,
            suggested: lr?.cat ?? rule,
            ...(lr ? { learned: { n: lr.n, hit: lr.hit, fixed: lr.fixed } } : {}),
            locked: category === "part",
          };
        }),
    }));
}

/** 정비명세서 내역 줄 ↔ 승인한 견적 줄 맞추기. 발급 때 승인 줄을 순서대로 넣었으므로 순서·이름이 같으면 순서로, 아니면 이름으로 */
export function matchSnapshotLines(snap: { name?: string }[], approved: { id: string; name: string }[]): (string | null)[] {
  if (snap.length === approved.length && snap.every((s, i) => s?.name === approved[i].name)) return approved.map((a) => a.id);
  const used = new Set<string>();
  return snap.map((s) => {
    const hit = approved.find((a) => !used.has(a.id) && a.name === s?.name);
    if (!hit) return null;
    used.add(hit.id);
    return hit.id;
  });
}

/**
 * 구분 고치기(여러 견적·여러 줄 한꺼번에). 바뀐 줄 수를 돌려준다.
 * 금액은 건드리지 않고, 정비명세서 내역 구분도 같이 고친다.
 */
export async function recategorizeLines(db: Db, actor: Actor, changes: { lineId: string; category: string }[]): Promise<number> {
  if (!canRecategorize(actor)) throw new RecategorizeError("항목 구분은 상담원·공장장·회계 담당·대표가 고칩니다");
  const want = new Map<string, LineCategory>();
  for (const c of changes) {
    if (!c.lineId) continue;
    if (!isLineCategory(c.category)) throw new RecategorizeError("항목 구분을 골라 주세요");
    want.set(c.lineId, c.category);
  }
  if (!want.size) return 0;
  const rows = await db.select().from(estimateLine).where(inArray(estimateLine.id, [...want.keys()]));
  const todo = rows.filter((l) => l.category !== want.get(l.id));
  for (const l of todo) {
    const to = want.get(l.id)!;
    if (l.category === "part" && to !== "part") throw new RecategorizeError(`${l.name}: 부품 줄은 구분을 바꾸지 않습니다(부품 코드·등록 품목이 붙어 있음)`);
    if (l.category !== "part" && to === "part") throw new RecategorizeError(`${l.name}: 공임 줄을 부품으로 바꿀 수 없습니다. 부품은 견적에서 등록 품목으로 넣습니다`);
  }
  if (!todo.length) return 0;
  const estIds = [...new Set(todo.map((l) => l.estimateId))];
  const ests = await db.select({ id: estimate.id, docNo: estimate.docNo }).from(estimate).where(inArray(estimate.id, estIds));
  const changedSt: string[] = [];
  await db.transaction(async (tx) => {
    for (const l of todo) await tx.update(estimateLine).set({ category: want.get(l.id)! }).where(eq(estimateLine.id, l.id));
    for (const e of ests) {
      const mine = todo.filter((l) => l.estimateId === e.id);
      // 같은 견적으로 발급한 정비명세서 내역(거래명세서 항목별 금액이 여기서 나온다)
      const approved = await tx.select({ id: estimateLine.id, name: estimateLine.name, category: estimateLine.category }).from(estimateLine).where(and(eq(estimateLine.estimateId, e.id), eq(estimateLine.approved, true))).orderBy(asc(estimateLine.seq));
      const catById = new Map(approved.map((a) => [a.id, a.category]));
      const sts = await tx.select({ id: repairStatement.id, docNo: repairStatement.docNo, snapshot: repairStatement.snapshot }).from(repairStatement).where(eq(repairStatement.estimateId, e.id));
      const stNos: string[] = [];
      for (const s of sts) {
        const snap = (s.snapshot ?? {}) as { lines?: { name?: string; category?: string }[] };
        if (!Array.isArray(snap.lines)) continue;
        const match = matchSnapshotLines(snap.lines, approved);
        let changed = false;
        const lines = snap.lines.map((x, i) => {
          const id = match[i];
          const cat = id ? catById.get(id) : undefined;
          if (!cat || cat === x?.category) return x;
          changed = true;
          return { ...x, category: cat };
        });
        if (!changed) continue;
        await tx.update(repairStatement).set({ snapshot: { ...snap, lines } }).where(eq(repairStatement.id, s.id));
        stNos.push(s.docNo);
        changedSt.push(s.id);
      }
      await writeAudit(tx, {
        actorId: actor.id,
        action: "estimate.recategorize",
        entityType: "estimate",
        entityId: e.docNo,
        before: { lines: mine.map((l) => ({ name: l.name, category: l.category })) },
        after: { lines: mine.map((l) => ({ name: l.name, category: want.get(l.id)! })), statements: stNos },
      });
    }
  });
  // 확정된 거래명세서의 항목별 금액이 바뀌면 고침본(-1)으로 남긴다(대표 2026-12-04 확정 결정)
  if (changedSt.length) {
    const docIds = (await db.select({ d: repairStatement.tradeDocId }).from(repairStatement).where(inArray(repairStatement.id, changedSt))).map((r) => r.d).filter((x): x is string => !!x);
    const { reviseTradeDocs } = await import("@/modules/money/trade-doc-confirm");
    await reviseTradeDocs(db, actor.id, docIds, "항목 구분 고침(금액 합계는 그대로)");
  }
  return todo.length;
}

/** 정비명세서 id들 → 견적 id들(거래명세서 화면에서 고를 때) */
export async function estimatesOfStatements(db: Db, statementIds: string[]): Promise<string[]> {
  const ids = [...new Set(statementIds.filter(Boolean))];
  if (!ids.length) return [];
  const rows = await db.select({ id: repairStatement.id, estimateId: repairStatement.estimateId }).from(repairStatement).where(inArray(repairStatement.id, ids));
  const byId = new Map(rows.map((r) => [r.id, r.estimateId]));
  return ids.map((id) => byId.get(id)).filter((x): x is string => !!x);
}

export const categoryOptions = (locked: boolean) =>
  (Object.keys(LINE_CATEGORIES) as LineCategory[]).filter((k) => (locked ? k === "part" : k !== "part")).map((k) => ({ value: k, label: LINE_CATEGORIES[k] }));
