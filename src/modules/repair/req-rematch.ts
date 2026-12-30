// 견적 승인 뒤 상품화 요청이 바뀔 때(대표 2026-12-15 "승인된 견적에서 진행하는 경우에는 요N+, 요N-로 추가 취소가 되진 상관없이 처음처럼 견적항목에 맞추면 된다").
// - 견적(금액·줄 번호·공정 칸)은 그대로 둔다. 바뀌는 것은 진단 줄(부위)이 맡은 요청 번호(req_nos)뿐이다.
// - 더해진 요청(요N+): 결과보고서에 바로 보이게 하고(skip 풀기), 같은 부위·작업의 견적 줄이 있는 진단 줄에 요청 번호를 붙인다.
//   후보가 둘 이상이면 정해 둔 차례(작업까지 맞는 줄 → 요청이 안 붙은 줄 → 부위 차례)로 하나 고른다. 맞는 줄이 없으면 요청만 둔다(결과보고서엔 보임).
// - 빠진 요청(요N−): 결과보고서에서 내리고 진단 줄의 요청 번호에서 뺀다. 다시 생기면 되살린다.
// - 사람이 할 일은 없다(대표 2026-12-15 "자동으로 마무리"). 무엇을 했는지 기록하고 공장장에게 알림만 한 번.
// - 그다음 그 차 관제를 바로 읽어 공정 칸을 맞춘다(시작·끝낸 칸의 시간·사람은 건드리지 않음).
// 켜고 끄기는 설정 › 테크베이 › 번호 잇기 '요청 바뀜 저절로 다시 맞추기'.
import { and, asc, desc, eq, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimate, estimateLine, portalOrder, repairOrder, roDamage, vehicle } from "@/db/schema";
import { writeAudit } from "@/modules/platform/audit";
import { notifyRole } from "@/modules/platform/notify";
import { parseLine, type CheckedLine } from "@/modules/partner/techbay-items";
import { loadRules, loadWords } from "@/modules/partner/techbay-check";
import { bodyOf, partLabel } from "./body-map";
import { circled } from "./damage-text";
import { loadBasis } from "./estimate-basis-store";
import { linkOpts } from "./item-link-store";
import { reqTag } from "./item-link";

export type RematchLine = CheckedLine & {
  /** 입고 뒤 상품화 앱에 새로 생긴 요청(요N+), 그때 */
  late?: string;
  /** 상품화 앱에서 빠진 요청(요N−), 그때 */
  gone?: string;
  /** 다시 맞춘 결과: 붙인 진단 줄 id(없으면 null = 맞는 줄 없음) */
  matched?: string | null;
};
export type DamageCand = { id: string; seq: number; part: string; subPart: string | null; reqNos: number[]; lines: { name: string }[] };
type Item = { part: string; sub?: string };

const REPLACE = /교체|교환/;
const PAINT = /도장|도색/;
const SHEET = /판금/;
const workHit = (method: string | null, names: string[]) =>
  method === "replace" ? names.some((n) => REPLACE.test(n)) : method === "paint" ? names.some((n) => PAINT.test(n)) : method === "partial" ? names.some((n) => SHEET.test(n) || PAINT.test(n)) : false;

/**
 * 요청 하나에 붙일 진단 줄 고르기(순수 함수). 후보 = 같은 부위 진단 줄, 또는 견적 줄 이름에 그 부위·세부 부위 이름이 든 진단 줄.
 * 점수: 세부 부위(가니쉬 등)가 진단 줄·견적 줄에 있음 2, 요청 작업(교환·도장·판금)이 견적 줄에 있음 1. 가장 높은 것 가운데
 * 요청이 아직 안 붙은 줄 → 부위 차례(seq)가 앞선 줄
 */
export function pickDamage(items: readonly Item[], method: string | null, ds: readonly DamageCand[]): { id: string | null; tied: number } {
  if (!items.length) return { id: null, tied: 0 };
  const scored = ds
    .map((d) => {
      const names = d.lines.map((l) => l.name);
      let hit = false;
      let score = 0;
      for (const it of items) {
        const label = partLabel(it.part);
        const samePart = d.part === it.part;
        const subHit = !!it.sub && ((d.subPart ?? "").includes(it.sub) || names.some((n) => n.includes(it.sub as string)));
        const nameHit = names.some((n) => !!label && n.includes(label));
        if (samePart || subHit || nameHit) hit = true;
        if (subHit) score = Math.max(score, 2);
      }
      if (!hit) return null;
      if (workHit(method, names)) score += 1;
      return { d, score };
    })
    .filter((x): x is { d: DamageCand; score: number } => !!x && x.d.lines.length > 0);
  if (!scored.length) return { id: null, tied: 0 };
  const top = Math.max(...scored.map((x) => x.score));
  const best = scored.filter((x) => x.score === top).map((x) => x.d);
  best.sort((a, b) => Number(a.reqNos.length > 0) - Number(b.reqNos.length > 0) || a.seq - b.seq);
  return { id: best[0].id, tied: best.length };
}

/**
 * 요청 줄 다시 정리(순수 함수): 입고 뒤 새로 생긴 요청(added 목록에 있는 것)은 결과보고서에 보이게, 상품화 앱에서 빠진 것은 gone.
 * liveIds = 지금 상품화 앱 항목 번호(hash_id)들(비면 빠짐을 판단하지 않음)
 */
export function markLines(lines: readonly RematchLine[], added: readonly { content: string; hashId?: string }[], liveIds: readonly string[], now: string): { lines: RematchLine[]; plus: number[]; minus: number[]; back: number[] } {
  const plus: number[] = [];
  const minus: number[] = [];
  const back: number[] = [];
  const isAdded = (l: RematchLine) => added.some((a) => (a.hashId && l.ext ? a.hashId === l.ext : a.content.trim() === l.text.trim()));
  const live = new Set(liveIds);
  const out = lines.map((l) => {
    let x: RematchLine = { ...l };
    // 입고 뒤 새 요청: 예전에는 기타 요구(skip)로만 두었다 → 결과보고서에 보이게(사람이 이미 정리한 줄은 그대로)
    if (!x.late && isAdded(x)) {
      x = { ...x, late: now, ...(x.skip && !x.kept && !x.addedAt ? { skip: false } : {}) };
      plus.push(x.no);
    }
    if (live.size && x.ext) {
      if (!live.has(x.ext) && !x.gone) {
        x = { ...x, gone: now };
        minus.push(x.no);
      } else if (live.has(x.ext) && x.gone) {
        const { gone: _g, ...rest } = x;
        x = rest;
        back.push(x.no);
      }
    }
    return x;
  });
  return { lines: out, plus, minus, back };
}

/** 이 수리 건의 진단 줄과 (가장 최근, 무효 아닌) 견적의 줄 */
async function damagesWithLines(db: Db, roId: string): Promise<DamageCand[]> {
  const ds = await db.select({ id: roDamage.id, seq: roDamage.seq, part: roDamage.part, subPart: roDamage.subPart, reqNos: roDamage.reqNos }).from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));
  const [est] = await db.select({ id: estimate.id }).from(estimate).where(and(eq(estimate.repairOrderId, roId), ne(estimate.status, "void"))).orderBy(desc(estimate.rev)).limit(1);
  const lines = est ? await db.select({ damageId: estimateLine.damageId, name: estimateLine.name }).from(estimateLine).where(eq(estimateLine.estimateId, est.id)) : [];
  return ds.map((d) => ({ ...d, reqNos: d.reqNos ?? [], lines: lines.filter((l) => l.damageId === d.id).map((l) => ({ name: l.name })) }));
}

/**
 * 수리 건 하나의 요청을 다시 맞춘다. 상품화 앱을 읽은 뒤(바뀐 것을 알았을 때·결과보고서 열 때·관제로 보내기 전·상품화 완료 때) 부른다.
 * 바뀐 것이 없으면 아무것도 쓰지 않는다. 돌려주는 값: 무엇을 했나(없으면 null)
 */
export async function rematchRequests(db: Db, roId: string, now = new Date(), f?: typeof fetch): Promise<{ plus: number[]; minus: number[]; matched: Record<number, string | null> } | null> {
  if (!(await linkOpts(db)).rematch) return null;
  const [ro] = await db.select({ id: repairOrder.id, docNo: repairOrder.docNo, consultationId: repairOrder.consultationId, status: repairOrder.status, vehicleId: repairOrder.vehicleId }).from(repairOrder).where(eq(repairOrder.id, roId));
  if (!ro || ro.status === "cancelled" || ro.status === "delivered") return null;
  const [po] = await db.select().from(portalOrder).where(and(eq(portalOrder.consultationId, ro.consultationId), eq(portalOrder.platform, "techbay")));
  const ck = po?.checked as { at: string; by: string; lines: RematchLine[] } | null;
  if (!po || !ck?.lines?.length) return null;
  const payload = (po.payload ?? {}) as { added?: { content: string; hashId?: string }[]; live?: { report?: { items?: { hashId?: string }[] } } };
  const liveIds = (payload.live?.report?.items ?? []).map((i) => i.hashId).filter((x): x is string => !!x);
  const at = now.toISOString();
  const mk = markLines(ck.lines, payload.added ?? [], liveIds, at);
  let lines = mk.lines;
  const ds = await damagesWithLines(db, roId);
  const covered = new Set(ds.flatMap((d) => d.reqNos));
  const matched: Record<number, string | null> = {};
  // 빠진 요청은 진단 줄의 요청 번호에서 뺀다
  for (const no of mk.minus)
    for (const d of ds.filter((x) => x.reqNos.includes(no))) {
      d.reqNos = d.reqNos.filter((n) => n !== no);
      await db.update(roDamage).set({ reqNos: d.reqNos, updatedAt: now }).where(eq(roDamage.id, d.id));
    }
  // 새 요청 가운데 아직 어느 진단 줄도 맡지 않은 것만 붙인다(이미 붙인 것·사람이 정리한 것은 그대로)
  const todo = lines.filter((l) => l.late && !l.gone && !l.skip && l.matched === undefined && !covered.has(l.no));
  if (todo.length) {
    const [v] = await db.select({ bodyType: vehicle.bodyType, modelBody: vehicle.modelBody, model: vehicle.model, maker: vehicle.maker }).from(vehicle).where(eq(vehicle.id, ro.vehicleId));
    const body = bodyOf(v, (await loadBasis(db)).bodyWords);
    const [words, rules] = await Promise.all([loadWords(db), loadRules(db)]);
    for (const l of todo) {
      const p = parseLine(l.no, l.type, l.text, { read: l.read || l.text, words, rules, body });
      const pick = pickDamage(p.items, p.method, ds);
      matched[l.no] = pick.id;
      if (pick.id) {
        const d = ds.find((x) => x.id === pick.id);
        if (d && !d.reqNos.includes(l.no)) {
          d.reqNos = [...d.reqNos, l.no].sort((a, b) => a - b);
          await db.update(roDamage).set({ reqNos: d.reqNos, updatedAt: now }).where(eq(roDamage.id, d.id));
        }
      }
      // 맞는 줄이 없으면 요청만 둔다: 결과보고서엔 보이고, '테크베이 요청 확인 필요'에는 안 나오게 닫는다(사람 할 일 아님)
      lines = lines.map((x) => (x.no === l.no ? { ...x, matched: pick.id, ...(pick.id ? {} : { kept: true }) } : x));
    }
  }
  if (!mk.plus.length && !mk.minus.length && !mk.back.length && !todo.length) return null;
  await db.update(portalOrder).set({ checked: { ...ck, lines } }).where(eq(portalOrder.id, po.id));
  const seqOf = new Map(ds.map((d) => [d.id, d.seq]));
  const parts: string[] = [];
  for (const no of Object.keys(matched).map(Number)) parts.push(matched[no] ? `${reqTag([no])}+ → ${circled(seqOf.get(matched[no] as string) ?? 0)} 줄에 붙임` : `${reqTag([no])}+ 맞는 견적 줄 없음(결과보고서에만)`);
  for (const no of mk.minus) parts.push(`${reqTag([no])}− 결과보고서에서 내림`);
  for (const no of mk.back) parts.push(`${reqTag([no])} 다시 생김`);
  await writeAudit(db, { actorId: null, action: "portal.rematch", entityType: "repair_order", entityId: ro.docNo, after: { plus: mk.plus, minus: mk.minus, back: mk.back, matched } });
  if (parts.length) await notifyRole(db, "plant_manager", `${ro.docNo} 상품화 요청이 바뀌어 견적 줄에 다시 맞췄습니다: ${parts.join(", ")}`.slice(0, 300), `tb-rematch-${ro.id}-${at.slice(0, 16)}`, `/repairs/${ro.id}`);
  // 그 차 관제를 바로 읽어 공정 칸·요청 짝을 맞춘다. 관제 상세·우리 칸이 그대로여도 요청 줄이 바뀌었으니 꼭 맞춘다
  // (대표 2026-12-30 106더4982: 지문이 같아 30분 건너뛰어 '관제 요청 항목이 우리 요청과 짝이 없습니다'가 남음)
  const { rscSyncRo } = await import("@/modules/partner/rsc-follow");
  await rscSyncRo(db, roId, now, f, true).catch(() => null);
  return { plus: mk.plus, minus: mk.minus, matched };
}

/**
 * 지난 차 가운데 입고 뒤 상품화 요청이 더해진 차(읽기만, 대표 2026-12-15 "지난 차 몇 대인지").
 * 상품화 상태 읽기가 남긴 '입고 뒤 새 요청'(payload.added)이 있는 주문을 센다
 */
export async function lateRequestStats(db: Db): Promise<{ cars: number; requests: number; recent: { plate: string | null; n: number; at: string }[] }> {
  const rows = await db.select({ plate: portalOrder.plateNo, payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.platform, "techbay"));
  const hit = rows
    .map((r) => ({ plate: r.plate, added: ((r.payload ?? {}) as { added?: { at?: string }[] }).added ?? [] }))
    .filter((r) => r.added.length > 0)
    .map((r) => ({ plate: r.plate, n: r.added.length, at: r.added.map((a) => a.at ?? "").sort().at(-1) ?? "" }))
    .sort((a, b) => b.at.localeCompare(a.at));
  return { cars: hit.length, requests: hit.reduce((s, r) => s + r.n, 0), recent: hit.slice(0, 5) };
}
