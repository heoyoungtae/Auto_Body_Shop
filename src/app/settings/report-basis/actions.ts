"use server";
// 설정 › 보고서 기준 저장(대표 2026-12-09 "박힌 기준을 설정으로")
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { DEFAULT_REPORT_BASIS, METHOD_KEYS, saveReportBasis } from "@/modules/report/report-basis";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/report-basis";

export async function saveReportBasisAction(form: FormData) {
  const user = await requireUser();
  const groups: { name: string; methods: string[] }[] = [];
  for (let i = 0; i < METHOD_KEYS.length + 1; i++) {
    if (!form.has(`g${i}_name`)) continue;
    groups.push({ name: String(form.get(`g${i}_name`) ?? ""), methods: form.getAll(`g${i}_m`).map(String) });
  }
  const lead = String(form.get("leadDays") ?? "")
    .split(/[,\s·]+/)
    .map((x) => Number(x))
    .filter((n) => n > 0);
  try {
    await saveReportBasis(await getDb(), user, { groups, topParts: Number(form.get("topParts")), leadDays: lead.length ? lead : DEFAULT_REPORT_BASIS.leadDays });
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "보고서 기준을 저장했습니다. 보고서를 다시 열면 이 기준으로 셉니다"));
}

export async function resetReportBasisAction() {
  const user = await requireUser();
  try {
    await saveReportBasis(await getDb(), user, DEFAULT_REPORT_BASIS);
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "보고서 기준을 처음 값으로 돌렸습니다"));
}
