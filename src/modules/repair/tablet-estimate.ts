// 작업장 태블릿 차량번호 → 견적 항목 창(대표 2026-12-10): 차 그림은 우리 앱 견적과 같게, 공정·지금 작업은 빼고 견적 관련만, 금액은 보이지 않는다.
// 지금 견적 = 가장 최근 작업 지시서의 견적(없으면 가장 최근 견적). 머리에 색상 코드·이름·코트·광·색 종류
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimate, estimateLine, repairOrder, roDamage, vehicle, vehicleColor, workOrder } from "@/db/schema";
import { paintText } from "@/modules/customer/paint-info";
import { UserError } from "@/modules/platform/errors";
import { carOf, type CarLook } from "./body-map";
import { subsByDamage, type SubInfo } from "./detach-subs";
import { techbayOrderOfRo } from "./item-link-store";
import { lineNo } from "./item-link";
import { loadGrade } from "./sheet-grade";
import { sheetWonOf, type SheetGrade } from "./sheet-grade-rules";
import { workOfLine } from "./works";

/** 부품 코드 짧은 이름(법정 구분 A·B·C·D·F) */
const PART_SHORT: Record<string, string> = { A: "신품", B: "재제조", C: "중고", D: "인증대체", F: "수입" };
type LineRow = { name: string; category: string; laborCode: string | null; partCode: string | null };

/** 도장 재료비 줄은 작업이 아니라 금액 줄이라 작업자 화면에서 뺀다(시안 8번) */
const isMaterial = (l: LineRow) => (l.laborCode ?? "").startsWith("MAT-") || /재료비/.test(l.name);

/** 부위 안 번호가 없는 줄만 쓰는 차례(시안 8번): 부품 → 판금 → 탈부착 → 도장 → 그 밖. 번호가 있으면 견적서 번호 차례 */
function rankOf(l: LineRow) {
  const code = l.laborCode ?? "";
  if (l.category === "part") return 0;
  if (code.startsWith("SHT-") || l.category === "sheet" || l.category === "restore") return 1;
  if (code.startsWith("RI-") || code.startsWith("RR-") || l.category === "detach") return 2;
  if (code.startsWith("PNT-") || code.startsWith("SPOT-") || l.category === "paint" || l.category === "spot") return 3;
  return 4;
}

/** 작업자가 읽는 줄 글(시안 8번): 부품 = '○○ 교환 · 부품 코드 A(신품)', 도장 = '○○ 도장(한판·부분, 견적 줄대로)', 판금 = '○○ 판금(경·중·심)' */
export function workText(l: LineRow, d: { paintScope?: string | null; sheetGrade?: string | null } | undefined, grade: SheetGrade): string {
  const name = l.name.trim();
  const code = (l.laborCode ?? "").split(":")[0];
  if (l.category === "part") {
    const c = l.partCode && PART_SHORT[l.partCode] ? ` · 부품 코드 ${l.partCode}(${PART_SHORT[l.partCode]})` : "";
    return `${/교환/.test(name) ? name : `${name} 교환`}${c}`;
  }
  if (l.category === "detach" || code.startsWith("RI-") || code.startsWith("RR-")) return name.replace(/\s*\(교환\)$/, "");
  if (/\(.*\)$/.test(name)) return name;
  // 한판·부분은 견적 줄(공임 코드·구분)로 읽는다. 진단의 도장 범위는 처음 값이라 직원이 줄을 한판으로 고쳐도 남아 있을 수 있다(대표 2026-12-24 143조1223)
  const w = workOfLine(l);
  if (w === "spot") return /부분/.test(name) ? name : `${name}(부분)`;
  if (w === "paint" && (code.startsWith("PNT-") || code.startsWith("SPOT-") || /도장|도색/.test(name))) return `${name}(한판)`;
  if (code.startsWith("SHT-")) {
    // 견적 금액과 같은 단계(비면 처음 단계)
    return `${name}(${sheetWonOf(grade, { sheetGrade: d?.sheetGrade ?? null }).tier.name})`;
  }
  return name;
}

type Damage = typeof roDamage.$inferSelect;
export type TabletEstimate = {
  plate: string;
  model: string | null;
  car: CarLook;
  colorCode: string | null;
  paint: string;
  docNo: string | null;
  damages: Damage[];
  lines: { no: string; name: string; damageId: string | null }[];
  /** 번호별 세부 부위 작업(수리 방법(견적) 규칙 '부위 작업·(세부 부위 작업)', 대표 2026-12-17). 세부 부위 줄이 없는 번호는 없음 */
  subs: Record<string, Pick<SubInfo, "subOnly" | "onSub" | "perSub">>;
  reqs: { no: number; text: string }[];
};

export async function tabletEstimate(db: Db, roId: string): Promise<TabletEstimate> {
  const [r] = await db
    .select({ plate: vehicle.plateNo, model: vehicle.model, maker: vehicle.maker, bodyType: vehicle.bodyType, modelBody: vehicle.modelBody, options: vehicle.options, colorCode: vehicleColor.code, colorName: vehicleColor.name, colorHex: vehicleColor.hex, coat: vehicleColor.coat, gloss: vehicleColor.gloss, colorKind: vehicleColor.kind })
    .from(repairOrder)
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).leftJoin(vehicleColor, eq(vehicleColor.id, vehicle.colorId))
    .where(eq(repairOrder.id, roId));
  if (!r) throw new UserError("수리 건을 찾지 못했습니다");
  const [wo] = await db.select({ estimateId: workOrder.estimateId }).from(workOrder).where(eq(workOrder.repairOrderId, roId)).orderBy(desc(workOrder.createdAt)).limit(1);
  const [est] = wo
    ? await db.select({ id: estimate.id, docNo: estimate.docNo }).from(estimate).where(eq(estimate.id, wo.estimateId))
    : await db.select({ id: estimate.id, docNo: estimate.docNo }).from(estimate).where(eq(estimate.repairOrderId, roId)).orderBy(desc(estimate.createdAt)).limit(1);
  const lines = est ? await db.select({ seq: estimateLine.seq, subNo: estimateLine.subNo, name: estimateLine.name, damageId: estimateLine.damageId, approved: estimateLine.approved, category: estimateLine.category, laborCode: estimateLine.laborCode, partCode: estimateLine.partCode }).from(estimateLine).where(eq(estimateLine.estimateId, est.id)).orderBy(asc(estimateLine.seq)) : [];
  const used = [...new Set(lines.map((l) => l.damageId).filter((x): x is string => !!x))];
  const damages = used.length ? await db.select().from(roDamage).where(and(eq(roDamage.repairOrderId, roId), inArray(roDamage.id, used))).orderBy(asc(roDamage.seq)) : [];
  const seqOf = new Map(damages.map((d) => [d.id, d.seq]));
  const dmgOf = new Map(damages.map((d) => [d.id, d]));
  const grade = await loadGrade(db);
  const o = await techbayOrderOfRo(db, roId);
  const reqs = ((o?.checked as { lines?: { no: number; text: string; skip?: boolean }[] } | null)?.lines ?? []).filter((x) => !x.skip).map((x) => ({ no: x.no, text: x.text }));
  return {
    plate: r.plate,
    model: r.model,
    car: carOf(r),
    colorCode: r.colorCode,
    paint: paintText(r),
    docNo: est?.docNo ?? null,
    damages: damages.map((d) => ({ ...d, sheetWon: null })), // 금액 없음
    lines: lines
      .filter((l) => l.approved !== false && !isMaterial(l))
      .map((l, i) => ({ l, i }))
      // 견적서 차례 그대로(대표 2026-12-11 "견적항목의 순서를 견적서의 순서대로"): 부위 번호 → 부위 안 번호(①-1, ①-2…). 번호 없는 줄은 예전 차례
      .sort((a, b) => (a.l.damageId === b.l.damageId ? (a.l.subNo ?? 999) - (b.l.subNo ?? 999) || rankOf(a.l) - rankOf(b.l) || a.i - b.i : a.i - b.i))
      .map(({ l }) => l)
      .map((l) => ({ no: lineNo(l.damageId ? seqOf.get(l.damageId) : null, l.subNo), name: workText(l, l.damageId ? dmgOf.get(l.damageId) : undefined, grade), damageId: l.damageId })),
    subs: Object.fromEntries(
      [...subsByDamage(damages, lines.filter((l) => l.approved !== false), [r.model])].map(([id, x]) => [id, { subOnly: x.subOnly, onSub: x.onSub, perSub: x.perSub }]),
    ),
    reqs,
  };
}
