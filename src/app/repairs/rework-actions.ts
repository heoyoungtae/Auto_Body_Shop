"use server";
// 수리 건 '보증 재작업' 패널 단추(대표 2026-12-07)
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { rolesFor } from "@/modules/auth/permissions";
import { reworkEstimate, setLineWarranty } from "@/modules/repair/estimate";
import { reworkFromForm, REWORK_MODES, isReworkMode } from "@/modules/repair/rework-rules";
import { clearRework, saveReworkDefects, setRework } from "@/modules/repair/rework-store";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";
import { josa } from "@/modules/platform/josa";

const STAFF = [...new Set([...rolesFor("repair.write"), ...rolesFor("consult.write")])];
const at = (roId: string) => `/repairs/${roId}`;

export async function setReworkAction(form: FormData) {
  const user = await requireUser(STAFF);
  const roId = String(form.get("roId") ?? "");
  const input = reworkFromForm(form);
  let msg = "";
  try {
    const w = await setRework(await getDb(), user, roId, input);
    msg = `보증 재작업(${isReworkMode(w.mode) ? REWORK_MODES[w.mode] : ""})으로 정했습니다${w.reason ? "" : ". 재접수 까닭은 업체 담당자에게 묻고 적어 주세요(할 일로 남음)"}. 견적은 '견적을 보증으로 맞추기'로 맞춥니다`;
  } catch (e) {
    redirect(errorUrl(`${at(roId)}#rework`, userMessage(e)));
  }
  redirect(noticeUrl(at(roId), msg) + "#rework");
}

export async function reworkEstimateAction(form: FormData) {
  const user = await requireUser(rolesFor("estimate.write"));
  const roId = String(form.get("roId") ?? "");
  const drop = form.getAll("drop").map(String);
  let to = "";
  let msg = "";
  try {
    const r = await reworkEstimate(await getDb(), user, roId, drop);
    to = `/repairs/${roId}/estimate/${r.id}`;
    msg = `${r.docNo}${josa(r.docNo, "을")} 보증에 맞췄습니다(손으로 넣은 줄 ${r.dropped}개 지움, 요청 줄 ${r.added}개 더함). 확인한 뒤 검토 요청·발급하고 업체 승인을 기록하세요`;
  } catch (e) {
    redirect(errorUrl(`${at(roId)}#rework`, userMessage(e)));
  }
  redirect(noticeUrl(to, msg));
}

export async function reworkDefectsAction(form: FormData) {
  const user = await requireUser(STAFF);
  const roId = String(form.get("roId") ?? "");
  const defects: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (k.startsWith("df_") && String(v)) defects[k.slice(3)] = String(v);
  try {
    await saveReworkDefects(await getDb(), user, roId, defects);
  } catch (e) {
    redirect(errorUrl(`${at(roId)}#rework`, userMessage(e)));
  }
  redirect(noticeUrl(at(roId), "흠 종류를 저장했습니다") + "#rework");
}

export async function clearReworkAction(form: FormData) {
  const user = await requireUser(rolesFor("diag.confirm"));
  const roId = String(form.get("roId") ?? "");
  try {
    await clearRework(await getDb(), user, roId, String(form.get("why") ?? ""));
  } catch (e) {
    redirect(errorUrl(`${at(roId)}#rework`, userMessage(e)));
  }
  redirect(noticeUrl(at(roId), "보증 재작업을 취소했습니다. 0원 줄은 견적 화면에서 '유상'으로 되돌리세요"));
}

/** 견적 화면: 줄 하나를 보증(0원)·유상으로 */
export async function lineWarrantyAction(form: FormData) {
  const user = await requireUser(rolesFor("estimate.write"));
  const roId = String(form.get("roId") ?? "");
  const estimateId = String(form.get("estimateId") ?? "");
  const on = form.get("on") === "1";
  const back = `/repairs/${roId}/estimate/${estimateId}`;
  try {
    await setLineWarranty(await getDb(), user, estimateId, String(form.get("lineId") ?? ""), on);
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, on ? "그 줄을 보증(0원)으로 바꿨습니다" : "그 줄을 유상으로 되돌렸습니다"));
}
