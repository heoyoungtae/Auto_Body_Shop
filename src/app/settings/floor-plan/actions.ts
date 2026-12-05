"use server";
// 공장 배치도 저장·처음 배치로 되돌리기(공장장·대표, 대표 2026-12-05)
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { resetPlan, savePlan } from "@/modules/dashboard/floor-store";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const PATH = "/settings/floor-plan";

export async function savePlanAction(form: FormData) {
  const user = await requireUser();
  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("plan") ?? ""));
  } catch {
    redirect(errorUrl(PATH, "배치도 값을 읽지 못했습니다. 화면을 새로 보고 다시 저장해 주세요"));
  }
  try {
    await savePlan(await getDb(), user, raw);
  } catch (e) {
    redirect(errorUrl(PATH, userMessage(e)));
  }
  redirect(noticeUrl(PATH, "배치도를 저장했습니다. 입고 차량 현황 '배치도' 보기에 바로 나옵니다"));
}

export async function resetPlanAction() {
  const user = await requireUser();
  try {
    await resetPlan(await getDb(), user);
  } catch (e) {
    redirect(errorUrl(PATH, userMessage(e)));
  }
  redirect(noticeUrl(PATH, "관제 '위치 현황' 모양의 처음 배치로 되돌렸습니다"));
}
