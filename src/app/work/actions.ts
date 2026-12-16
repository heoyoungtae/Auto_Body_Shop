"use server";
import { withLock } from "@/modules/platform/fresh";
import { workOrder } from "@/db/schema";
import { rolesFor } from "@/modules/auth/permissions";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { addStepPhoto, assignRest, assignStep, createWorkOrder, finishStep, removeStepPhoto, saveWorkHeader, setManualWorkOrder, startStep, assignGroup, finishGroup, assignCells, claimCells, finishCells, finishRest, startCells, unclaimCells, moveCell, reopenCells, fixDetachCells } from "@/modules/repair/work";
import { UserError } from "@/modules/platform/errors";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";
import { josa } from "@/modules/platform/josa";

/** 수리 건에서: 승인 항목으로 작업 지시서 만들기 */
export async function createWorkOrderAction(form: FormData) {
  const user = await requireUser(rolesFor("work.assign"));
  const roId = String(form.get("roId") ?? "");
  let res: { id: string; created: boolean };
  try {
    res = await createWorkOrder(await getDb(), user, roId);
  } catch (e) {
    redirect(errorUrl(`/repairs/${roId}#work`, userMessage(e)));
  }
  redirect(noticeUrl(`/work/${res.id}`, res.created ? "승인한 견적 항목으로 공정을 만들었습니다. 공정마다 담당과 예정일을 정하세요" : "이미 만든 작업 지시서입니다"));
}

/** 수리 건에서: 이 건은 공장장이 직접 배정(간소화 '작업 지시서 자동'을 이 건만 끔) 또는 되돌리기 */
export async function manualWorkOrderAction(form: FormData) {
  const user = await requireUser(rolesFor("work.assign"));
  const roId = String(form.get("roId") ?? "");
  const manual = String(form.get("manual") ?? "") === "1";
  try {
    await setManualWorkOrder(await getDb(), user, roId, manual);
  } catch (e) {
    redirect(errorUrl(`/repairs/${roId}`, userMessage(e)));
  }
  redirect(noticeUrl(`/repairs/${roId}`, manual ? "이 건은 고객이 승인해도 지시서를 자동으로 만들지 않습니다. 승인 뒤 '작업 지시서 만들기'를 눌러 주세요" : "고객이 승인하면 작업 지시서와 담당이 자동으로 정해집니다"));
}

/** 돌아갈 곳: 작업 공정 화면에서 보낸 폼은 그 화면(/work…)으로, 아니면 처음 값 */
function backOf(form: FormData, fallback: string) {
  const b = String(form.get("back") ?? "").trim();
  return /^\/work(\/[\w-]+)?(\?[\w=&-]*)?$/.test(b) ? b : fallback;
}

export async function workAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const id = s("woId");
  const stepId = s("stepId");
  const back = backOf(form, `/work/${id}`);
  const intent = s("intent");
  let msg = "저장했습니다";
  try {
    const root = await getDb();
    // 같은 전표는 한 번에 한 사람씩(동시에 눌러도 한 번만 처리)
    await withLock(root, workOrder, id, async (db) => {
      if (intent === "header") await saveWorkHeader(db, user, id, { dueDate: s("dueDate"), note: s("note") });
      else if (intent === "assign") {
        const m = s("stdMinutes").replace(/[^\d]/g, "");
        await assignStep(db, user, stepId, { assignee: s("assignee"), mentor: s("mentor") || null, planDate: s("planDate"), stdMinutes: m ? Number(m) : null, workplaceId: s("workplaceId") || null });
        msg = "담당을 정했습니다. 담당에게 알림을 보냈습니다";
      } else if (intent === "assignRest") {
        const n = await assignRest(db, user, id, { assignee: s("assignee"), planDate: s("planDate") });
        msg = `담당이 없던 공정 ${n}개를 배정했습니다. 공정마다 다른 사람이면 그 공정에서 바꾸세요`;
      } else if (intent === "start") {
        const r = await startStep(db, user, stepId);
        msg = "공정을 시작했습니다. 끝나면 자주 검사를 확인하고 '공정 끝'을 누르세요";
        if (r.before.length) msg += ` · 차례 알림: 앞 공정 ${r.before.join(", ")}${josa(r.before.join(", "), "이")} 아직 남아 있습니다`;
        if (r.warnings.length) msg += ` · 설비 확인(공장장에게 알림): ${r.warnings.join(" / ")}`;
      } else if (intent === "claim") {
        const r = await claimCells(db, user, id, form.getAll("cells").map(String));
        msg = r.got.length ? `잡았습니다: ${r.got.join("·")}` : "새로 잡은 칸이 없습니다";
        if (r.taken.length) msg += ` · 이미 다른 사람이 잡은 칸: ${r.taken.join("·")}`;
        if (r.warn.length) msg += " · 역량 기준 확인을 공장장에게 알렸습니다";
      } else if (intent === "unclaim") {
        const r = await unclaimCells(db, user, id, form.getAll("cells").map(String));
        msg = r.length ? `놓았습니다: ${r.join("·")}` : "놓을 칸이 없습니다(시작한 칸은 못 놓음)";
      } else if (intent === "assignCells") {
        const n = await assignCells(db, user, id, form.getAll("cells").map(String), s("assignee"));
        msg = s("assignee") === "__none" ? `칸 ${n}개의 담당을 비웠습니다(미정)` : `칸 ${n}개의 담당을 정했습니다`;
      } else if (intent === "startCells") {
        const r = await startCells(db, user, id, form.getAll("cells").map(String));
        msg = `칸 ${r.started}개를 시작했습니다`;
        if (r.before.length) msg += ` · 차례 알림: ${r.before.join(", ")}${josa(r.before.join(", "), "이")} 아직 남아 있습니다(막지 않음)`;
        if (r.warnings.length) msg += ` · 설비 확인(공장장에게 알림): ${r.warnings.join(" / ")}`;
      } else if (intent === "finishCells") {
        const detail: Record<string, string> = {};
        for (const k of ["colorCode", "paintMaker", "mixNo", "lot", "tempC", "minutes", "weld"]) if (form.has(k)) detail[k] = s(k);
        const r = await finishCells(db, user, id, s("process"), form.getAll("cells").map(String), { checks: form.getAll("checks").map(String), detail, note: s("stepNote") });
        msg = r.done ? (("skipped" in r && r.skipped) ? "모든 칸이 끝났습니다. 최종 검사 건너뛰기(간소화)로 출고 대기로 넘어갔습니다" : "모든 칸이 끝났습니다. 수리 건이 최종 검사 대기로 넘어갔고 품질 담당에게 알렸습니다") : "끝냈습니다";
      } else if (intent === "reopenCells") {
        const r = await reopenCells(db, user, id, form.getAll("cells").map(String));
        msg = `끝을 되돌렸습니다: ${r.join("·")}. 다시 '끝'을 누르면 그때까지 시간으로 잽니다`;
      } else if (intent === "fixDetach") {
        const on = s("on") !== "0";
        const r = await fixDetachCells(db, user, id, form.getAll("cells").map(String), on);
        msg = on ? `실제로 뗀 것으로 바꿨습니다: ${r.join("·")}. 평가에 들고 견적 담당에게 탈부착 누락을 알렸습니다` : `다시 '관제만'으로 바꿨습니다: ${r.join("·")}`;
      } else if (intent === "moveCell") {
        const r = await moveCell(db, user, id, s("cell"), s("workplaceId"));
        msg = r.changed ? `${r.label} 자리를 바꿨습니다` : "같은 자리입니다";
      } else if (intent === "finishRest") {
        const r = await finishRest(db, user, id);
        msg = `남은 ${r.n}개를 끝냈습니다. ${("skipped" in r && r.skipped) ? "최종 검사 건너뛰기로 출고 대기로 넘어갔습니다" : "최종 검사 대기로 넘어갔습니다"}`;
      } else if (intent === "assignGroup") {
        await assignGroup(db, user, id, s("group"), { assignee: s("assignee"), planDate: s("planDate") });
        msg = "묶음 담당을 정했습니다. 담당에게 알림을 보냈습니다";
      } else if (intent === "finishGroup") {
        const detail: Record<string, string> = {};
        for (const k of ["colorCode", "paintMaker", "mixNo", "lot", "tempC", "minutes", "weld"]) if (form.has(k)) detail[k] = s(k);
        const r = await finishGroup(db, user, id, s("group"), { checks: form.getAll("checks").map(String), detail, note: s("stepNote") });
        msg = r.done ? "모든 공정이 끝났습니다. 수리 건이 최종 검사 대기로 넘어갔고 품질 담당에게 알렸습니다" : "묶음을 끝냈습니다. 다음 묶음은 첫 사진을 올리면 시작됩니다";
      } else if (intent === "finish") {
        const detail: Record<string, string> = {};
        for (const k of ["colorCode", "paintMaker", "mixNo", "lot", "tempC", "minutes", "weld"]) if (form.has(k)) detail[k] = s(k);
        const r = await finishStep(db, user, stepId, { checks: form.getAll("checks").map(String), detail, note: s("stepNote") });
        msg = r.done ? "모든 공정이 끝났습니다. 수리 건이 최종 검사 대기로 넘어갔고 품질 담당에게 알렸습니다" : "공정을 끝냈습니다. 다음 공정을 시작할 수 있습니다";
      }
    });
  } catch (e) {
    redirect(errorUrl(back + (stepId ? `#step-${stepId}` : ""), userMessage(e)));
  }
  redirect(noticeUrl(back, msg) + (stepId ? `#step-${stepId}` : ""));
}

/** 공정 사진(화면에서 줄여 보낸 그림). 화면이 직접 부르고 결과를 받는다 */
export async function uploadStepPhotoAction(form: FormData): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireUser();
  const file = form.get("file");
  try {
    if (!(file instanceof Blob)) throw new UserError("사진을 고르지 않았습니다");
    await addStepPhoto(await getDb(), user, String(form.get("stepId") ?? ""), new Uint8Array(await file.arrayBuffer()));
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
  revalidatePath(`/work/${String(form.get("woId") ?? "")}`);
  return { ok: true };
}

export async function removeStepPhotoAction(form: FormData): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireUser();
  try {
    await removeStepPhoto(await getDb(), user, String(form.get("stepId") ?? ""), String(form.get("path") ?? ""));
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
  revalidatePath(`/work/${String(form.get("woId") ?? "")}`);
  return { ok: true };
}

/** 작업 지시서 '관제에서 지금 읽기'(테크베이 차, 공장장·대표, 관제는 읽기만) */
export async function rscFollowNowAction(form: FormData) {
  const user = await requireUser(rolesFor("work.assign"));
  const woId = String(form.get("woId") ?? "");
  const back = backOf(form, woId ? `/work/${woId}` : "/work");
  let msg = "";
  try {
    const { rscFollowNow } = await import("@/modules/partner/rsc-follow");
    msg = await rscFollowNow(await getDb(), user, woId);
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  revalidatePath(back);
  redirect(noticeUrl(back, msg));
}

/** 규칙에 없는데 시작한 칸 지우기(대표 2026-12-16): 작업 공정 띠의 차 줄 '안 함 · 칸 지우기' */
export async function dropStartedExtraAction(form: FormData) {
  const user = await requireUser(rolesFor("work.assign"));
  const woId = String(form.get("woId") ?? "");
  const cellId = String(form.get("cellId") ?? "");
  const back = backOf(form, "/work");
  let label = "";
  try {
    const { dropStartedExtra } = await import("@/modules/repair/parts-task-store");
    label = await dropStartedExtra(await getDb(), user, woId, cellId);
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  revalidatePath(back);
  redirect(noticeUrl(back, `${label} 칸을 지웠습니다`));
}
