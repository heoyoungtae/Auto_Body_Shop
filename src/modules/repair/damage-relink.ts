// 번호 잇기만 바로잡기(대표 2026-12-25 69나5372 "견적 항목을 바꾸는 것이 아니라 번호잇기를 수정하는 것이니 승인 없이"):
// 견적·작업 단계에서 진단 줄의 '부위'와 '맡은 요청'만 진단을 다시 열지 않고 고친다. 견적 줄·금액·승인은 그대로라 재승인이 없다.
// - 손상 종류·수리 방법 등 진단 내용은 지금처럼 '진단 다시 열기'로만 고친다.
// - 부위를 바꿔 그 번호의 견적 줄이 다른 파츠로 넘어가면(예: 차체 → 앞범퍼) 공정 칸이 달라지므로 막고 '진단 다시 열기'로 안내한다.
// - 견적 줄이 하나도 없는 번호는 지울 수 있다(요청을 다른 번호로 옮기고 남은 빈 번호).
// - 진행표·결과보고서 사진 묶음·교환/판금 표시·학습 자료는 진단 줄을 매번 읽어 저절로 따라가고, 관제 칸의 줄은 곧바로 다시 맞춘다.
import { and, eq, inArray, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimate, estimateLine, repairOrder, roDamage, roPhoto, vehicle } from "@/db/schema";
import { rolesFor } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { askRscSync } from "@/modules/partner/rsc-sync-queue";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { BODY_PARTS, bodyOf, cleanCells, shapeOf, viewsOf, type View } from "./body-map";
import { loadBasis } from "./estimate-basis-store";
import { lineKey, partOf, type PartsTaskCfg } from "./parts-task";
import { loadPartsTask } from "./parts-task-store";
import { partName } from "./rules";
import { syncWorksRo } from "./work-sync";

export class RelinkError extends UserError {}

/** 번호 잇기를 고칠 수 있는 단계: 진단 확인 뒤 ~ 검사(출고·취소 전) */
export const RELINK_STATUSES = ["estimating", "working", "inspecting"] as const;
export const canRelinkStatus = (s: string) => (RELINK_STATUSES as readonly string[]).includes(s);

/** 부위를 바꾸면 파츠가 달라지는 견적 줄(순수). 빈 배열이면 공정 칸이 그대로다 */
export function partsMoved(lines: readonly { name: string }[], from: string, to: string, cfg: Pick<PartsTaskCfg, "parts" | "learned" | "useLearned" | "minSamples" | "panelBody" | "small">): string[] {
  if (from === to) return [];
  const p = (l: { name: string }, part: string) => partOf(lineKey(l, part, cfg.small), cfg as PartsTaskCfg).part;
  return lines.filter((l) => p(l, from) !== p(l, to)).map((l) => l.name);
}

type Actor = { id: string; roles: Role[] };
const mustRole = (a: Actor) => {
  if (!a.roles.some((r) => rolesFor("diag.confirm").includes(r))) throw new RelinkError("번호 잇기는 공장장(또는 대표)이 고칩니다");
};

async function load(db: Db, roId: string, damageId: string) {
  const [r] = await db.select({ id: repairOrder.id, docNo: repairOrder.docNo, status: repairOrder.status, vehicleId: repairOrder.vehicleId }).from(repairOrder).where(eq(repairOrder.id, roId));
  if (!r) throw new RelinkError("없는 수리 건입니다");
  if (!canRelinkStatus(r.status)) throw new RelinkError(r.status === "checked" ? "진단 중에는 진단 줄에서 바로 고칩니다" : "견적·작업·검사 단계에서만 번호 잇기를 고칩니다");
  const [d] = await db.select().from(roDamage).where(and(eq(roDamage.id, damageId), eq(roDamage.repairOrderId, roId)));
  if (!d) throw new RelinkError("없는 진단 줄입니다");
  // 보관(void)하지 않은 모든 차수의 이 번호 줄
  const lines = await db
    .select({ name: estimateLine.name })
    .from(estimateLine)
    .innerJoin(estimate, eq(estimate.id, estimateLine.estimateId))
    .where(and(eq(estimateLine.damageId, damageId), eq(estimate.repairOrderId, roId), ne(estimate.status, "void")));
  return { r, d, lines };
}

/** 진단 줄의 부위·맡은 요청만 고친다 */
export async function relinkDamage(db: Db, actor: Actor, roId: string, damageId: string, input: { part: string; view?: string | null; cells?: number[]; reqNos?: number[] }, now = new Date()) {
  mustRole(actor);
  const { r, d, lines } = await load(db, roId, damageId);
  if (!BODY_PARTS.some((b) => b.id === input.part)) throw new RelinkError("부위를 골라 주세요");
  const moved = partsMoved(lines, d.part, input.part, await loadPartsTask(db));
  if (moved.length) throw new RelinkError(`부위를 바꾸면 '${moved[0]}' 줄의 파츠가 달라져 공정 칸이 바뀝니다. 이런 경우는 공장장이 '진단 다시 열기'로 고칩니다`);
  const [v] = await db.select({ bodyType: vehicle.bodyType, modelBody: vehicle.modelBody, model: vehicle.model, maker: vehicle.maker }).from(vehicle).where(eq(vehicle.id, r.vehicleId));
  const body = bodyOf(v, (await loadBasis(db)).bodyWords);
  // 면·칸: 고른 면이 그 부위에 있으면 그대로, 부위만 바꿨으면 새 부위의 대표 면 전체
  const want = (input.view ?? null) as View | null;
  const view = want && shapeOf(want, input.part) ? want : input.part === d.part && d.view ? (d.view as View) : (viewsOf(input.part, body)[0] ?? null);
  const raw = view === want ? cleanCells(input.cells ?? []) : input.part === d.part ? d.cells : [];
  const cells = raw.length >= 9 ? [] : raw;
  const reqNos = input.reqNos ? [...new Set(input.reqNos.filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b).slice(0, 30) : d.reqNos;
  const same = d.part === input.part && d.view === view && JSON.stringify(d.cells) === JSON.stringify(cells) && JSON.stringify(d.reqNos ?? []) === JSON.stringify(reqNos ?? []);
  if (same) return false;
  await db.update(roDamage).set({ part: input.part, view, cells, reqNos, updatedAt: now }).where(eq(roDamage.id, damageId));
  await writeAudit(db, {
    actorId: actor.id,
    action: "repair.damage_relink",
    entityType: "repair_order",
    entityId: r.docNo,
    before: { no: d.seq, part: partName(d.part, d.subPart), reqNos: d.reqNos ?? [] },
    after: { no: d.seq, part: partName(input.part, d.subPart), reqNos: reqNos ?? [] },
  });
  await syncWorksRo(db, roId);
  askRscSync(roId);
  return true;
}

/** 견적 줄이 하나도 없는 진단 줄 지우기(번호 잇기 정리) */
export async function removeEmptyDamage(db: Db, actor: Actor, roId: string, damageId: string) {
  mustRole(actor);
  const { r, d, lines } = await load(db, roId, damageId);
  if (lines.length) throw new RelinkError(`${partName(d.part, d.subPart)} 번호에 견적 줄이 ${lines.length}개 있어 지울 수 없습니다. 견적에서 줄 번호를 먼저 옮기세요`);
  const ps = await db.select({ id: roPhoto.id }).from(roPhoto).where(eq(roPhoto.damageId, damageId));
  if (ps.length) throw new RelinkError("이 번호에 붙인 사진이 있습니다. 사진을 먼저 다른 번호로 옮기거나 빼세요");
  // 보관한 지난 차수 줄이 지운 번호를 가리키지 않게 '번호 없음'으로 둔다(금액·이름은 그대로)
  const old = await db.select({ id: estimateLine.id }).from(estimateLine).where(eq(estimateLine.damageId, damageId));
  if (old.length) await db.update(estimateLine).set({ damageId: null }).where(inArray(estimateLine.id, old.map((x) => x.id)));
  await db.delete(roDamage).where(eq(roDamage.id, damageId));
  await writeAudit(db, { actorId: actor.id, action: "repair.damage_relink_remove", entityType: "repair_order", entityId: r.docNo, before: { no: d.seq, part: partName(d.part, d.subPart), reqNos: d.reqNos ?? [] } });
  askRscSync(roId);
}
