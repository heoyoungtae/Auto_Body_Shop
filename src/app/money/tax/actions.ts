"use server";
// 세금·절세 화면: 법령 개정 알림 확인(OC 값·지금 확인은 설정 › 법령 근거)
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { ackLawChanges } from "@/modules/money/law-watch";
import { errorUrl, noticeUrl, requireUser } from "../../_lib/session";

const PATH = "/money/tax";
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function ackLawAction() {
  const user = await requireUser();
  if (!can(user, "payroll.view")) redirect(errorUrl(PATH, "대표·회계 담당만 확인합니다"));
  await ackLawChanges(await getDb(), user);
  redirect(noticeUrl(PATH, "법령 개정 알림을 확인했습니다"));
}
