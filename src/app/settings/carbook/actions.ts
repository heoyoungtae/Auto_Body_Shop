"use server";
// 내 차 수첩: 설정 저장(대표), 고객 초대 문자, 고객에게 보일 사진 고르기
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { carbookConfig, saveCarbookConfig, sendInvite, setHiddenPhotos } from "@/modules/carbook/service";
import { DEFAULT_ITEM_INTERVALS } from "@/modules/carbook/rules";
import { loadPolicy } from "@/modules/platform/policy";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

export async function saveCarbookAction(form: FormData) {
  const user = await requireUser(["owner"]);
  try {
    const db = await getDb();
    const cfg = await carbookConfig(db);
    await saveCarbookConfig(db, user, { enabled: form.get("enabled") === "on", hours: String(form.get("hours") ?? ""), notice: String(form.get("notice") ?? ""), items: cfg.items });
  } catch (e) {
    redirect(errorUrl("/settings/carbook", userMessage(e)));
  }
  redirect(noticeUrl("/settings/carbook", "저장했습니다"));
}

/** 소모품 기본 교체 주기(칸 이름 km_<소모품>, months_<소모품>) */
export async function saveCarbookItemsAction(form: FormData) {
  const user = await requireUser(["owner"]);
  try {
    const db = await getDb();
    const cfg = await carbookConfig(db);
    const items = Object.fromEntries(Object.keys(DEFAULT_ITEM_INTERVALS).map((k) => [k, { km: String(form.get(`km_${k}`) ?? ""), months: String(form.get(`months_${k}`) ?? "") }]));
    await saveCarbookConfig(db, user, { enabled: cfg.enabled, notice: cfg.notice, hours: cfg.hours, items });
  } catch (e) {
    redirect(errorUrl("/settings/carbook", userMessage(e)));
  }
  redirect(noticeUrl("/settings/carbook", "소모품 기본 주기를 저장했습니다. 고객이 다음에 적는 기록부터 이 주기가 미리 들어갑니다"));
}

export async function inviteCarbookAction(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("customerId") ?? "");
  let msg: string;
  try {
    const db = await getDb();
    const r = await sendInvite(db, user, id);
    msg = r.demo ? `시연 모드라 실제 문자는 가지 않았습니다. 링크: ${r.url}` : `내 차 수첩 초대 문자를 보냈습니다(링크 ${(await loadPolicy(db))["carbook.link_days"]}일 유효)`;
  } catch (e) {
    redirect(errorUrl(`/customers/${id}`, userMessage(e)));
  }
  redirect(noticeUrl(`/customers/${id}`, msg));
}

export async function hidePhotosAction(form: FormData) {
  const user = await requireUser();
  const roId = String(form.get("roId") ?? "");
  const shown = new Set(form.getAll("show").map(String));
  const all = form.getAll("all").map(String);
  try {
    await setHiddenPhotos(await getDb(), user, roId, all.filter((p) => !shown.has(p)));
  } catch (e) {
    redirect(errorUrl(`/repairs/${roId}`, userMessage(e)));
  }
  redirect(noticeUrl(`/repairs/${roId}`, "고객에게 보일 사진을 저장했습니다"));
}
