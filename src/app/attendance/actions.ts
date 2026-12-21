"use server";
// 근태 신청서(F-11-04)·재직증명서 신청 서버 동작
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { appUser } from "@/db/schema";
import { answerOrder, orderOvertime, requestCertificate, requestLeave } from "@/modules/staff/attendance";
import { punchIn, punchOut, savePunchConfig } from "@/modules/staff/punch";
import { quickClose } from "@/modules/journal/entry";
import { seoulDate } from "@/modules/platform/time";
import { errorUrl, noticeUrl, requestMeta, requireUser, userMessage } from "../_lib/session";

export async function requestLeaveAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const back = s("back").startsWith("/attendance") ? s("back") : "/attendance";
  let docNo = "";
  try {
    const d = await requestLeave(await getDb(), user, { leaveKind: s("leaveKind"), fromDate: s("fromDate"), toDate: s("toDate"), fromTime: s("fromTime"), toTime: s("toTime"), reason: s("reason") });
    docNo = d.docNo;
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back.split("?")[0], `${docNo} 상신했습니다. 승인되면 알림이 갑니다`));
}

export async function requestCertificateAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "").trim();
  let docNo = "";
  try {
    const d = await requestCertificate(await getDb(), user, { purpose: s("purpose"), submitTo: s("submitTo"), copies: Number(s("copies").replace(/[^\d]/g, "") || "1") });
    docNo = d.docNo;
  } catch (e) {
    redirect(errorUrl("/certificates", userMessage(e)));
  }
  redirect(noticeUrl("/certificates", `${docNo} 신청했습니다. 대표가 승인하면 여기서 인쇄합니다`));
}

// ── 출퇴근(공업사 와이파이에서만), 연장근무 지시·답, 공업사 인터넷 주소 ─────────────

/** 돌아갈 화면: 휴대폰 '내 작업'(대표 2026-12-10 "휴대폰에선 출퇴근 버튼도")에서 누르면 그 화면으로 */
const backOf = (form?: FormData) => (form?.get("back") === "/work/mine" ? "/work/mine" : "/attendance");

const hmNow = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(11, 16);

export async function punchInAction(form?: FormData) {
  const user = await requireUser();
  const back = backOf(form);
  let msg = "";
  try {
    const st = await punchIn(await getDb(), user, (await requestMeta()).ip ?? null);
    msg = `${st.inText} 출근했습니다`;
    if (st.late) msg += `. 정해진 출근(${st.schedule.start})보다 늦었습니다. 아래에서 지각 신고를 올려 주세요`;
    if (!st.business) msg += ". 오늘은 쉬는 날입니다. 휴일근로 승인이 없으면 시간이 인정되지 않습니다";
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

export async function punchOutAction(form?: FormData) {
  const user = await requireUser();
  const back = backOf(form);
  let msg = "";
  try {
    const st = await punchOut(await getDb(), user, (await requestMeta()).ip ?? null);
    msg = `${st.outText ?? hmNow()} 퇴근했습니다`;
    if (st.overstay) msg += ". 승인 없이 늦게 남았습니다. 아래에서 사후 연장 신청을 올려 주세요(안 올리면 수당에 들어가지 않습니다)";
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

/** 간소화 '퇴근 누르면 업무일지 마감까지': 안전 확인 '없음'으로 일지를 마감하고 바로 퇴근 */
export async function punchCloseAction(form?: FormData) {
  const user = await requireUser();
  const back = backOf(form);
  let msg = "";
  try {
    const db = await getDb();
    await quickClose(db, user, seoulDate());
    const st = await punchOut(db, user, (await requestMeta()).ip ?? null);
    msg = `업무일지를 마감하고 ${st.outText ?? hmNow()} 퇴근했습니다`;
    if (st.overstay) msg += ". 승인 없이 늦게 남았습니다. 아래에서 사후 연장 신청을 올려 주세요(안 올리면 수당에 들어가지 않습니다)";
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

export async function orderOvertimeAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "").trim();
  // 전 직원 근태(인사·급여)에서 지시한다(대표 2026-12-18 개인·회사 화면 나눔)
  const back = s("back").startsWith("/staff/attendance") ? s("back") : "/staff/attendance";
  // 직원 여럿에게 한 번에(대표 2026-12-18). 한 사람이 막혀도 나머지는 보내고, 막힌 사람과 까닭을 알린다
  const ids = [...new Set(form.getAll("userId").map((v) => String(v)).filter(Boolean))];
  if (!ids.length) redirect(errorUrl(back, "지시할 직원을 골라 주세요"));
  const db = await getDb();
  const ok: string[] = [];
  const bad: string[] = [];
  const wait: string[] = [];
  // 그 시각에 이미 있던 연장근무는 고침(대표 2026-12-21). 고친 사람·그대로인 사람을 알린다
  const fixed: string[] = [];
  const same: string[] = [];
  const nameOf = async (id: string) => (await db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, id)))[0]?.name ?? "?";
  for (const id of ids) {
    try {
      const doc = await orderOvertime(db, user, { userId: id, fromDate: s("fromDate"), fromTime: s("fromTime"), toTime: s("toTime"), reason: s("reason") });
      if (doc.unchanged) {
        same.push(await nameOf(id));
        continue;
      }
      ok.push(doc.id);
      if (doc.replaced.length) fixed.push(await nameOf(id));
      if (!doc.done) wait.push(id);
    } catch (e) {
      const [u] = await db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, id));
      bad.push(`${u?.name ?? "?"}: ${userMessage(e)}`);
    }
  }
  const sameText = same.length ? ` ${same.join(", ")}: 같은 지시가 이미 있어 그대로 두었습니다.` : "";
  if (!ok.length && !same.length) redirect(errorUrl(back, bad.join(" / ")));
  if (!ok.length) redirect(noticeUrl(back, `${sameText.trim()}${bad.length ? ` (못 보냄 — ${bad.join(" / ")})` : ""}`));
  const waitText = wait.length ? ` ${wait.length}명은 대표 승인을 기다립니다(공장장 본인 연장 등).` : "";
  const fixText = fixed.length ? ` ${fixed.join(", ")}: 그 시각에 있던 연장근무를 새 지시로 고쳤습니다(원래 것은 취소).` : "";
  redirect(noticeUrl(back, `${ok.length}명에게 연장근무를 지시했습니다. ${ok.length - wait.length}명은 바로 승인되었습니다.${fixText}${waitText}${sameText}${bad.length ? ` (못 보냄 — ${bad.join(" / ")})` : ""}`));
}

export async function answerOrderAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const agree = s("intent") === "agree";
  let r = "";
  try {
    r = await answerOrder(await getDb(), user, s("docId"), agree, s("note"));
  } catch (e) {
    redirect(errorUrl("/attendance", userMessage(e)));
  }
  redirect(noticeUrl("/attendance", r === "declined" ? "거절했습니다. 지시한 사람에게 알렸습니다" : r === "approved" ? "동의했습니다. 연장근무가 승인되었습니다" : "동의했습니다. 결재가 끝나면 알림이 갑니다"));
}

export async function savePunchConfigAction(form: FormData) {
  const user = await requireUser();
  const bid = String(form.get("branchId") ?? "");
  const back = /^[0-9a-f-]{36}$/i.test(bid) ? `/settings/punch?b=${bid}` : "/settings/punch";
  let saved = { ips: [] as string[], sameAsServer: false, sameAsTv: false };
  try {
    saved = await savePunchConfig(await getDb(), user, String(form.get("ips") ?? ""), form.getAll("sameAsServer").includes("1"), form.getAll("sameAsTv").includes("1"), String(form.get("branchId") ?? "") || null);
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  const where = [saved.sameAsTv ? "공업사 TV 현황판과 같은 인터넷" : "", saved.sameAsServer ? "서버와 같은 공업사 인터넷" : "", saved.ips.join(", ")].filter(Boolean).join(", ");
  redirect(noticeUrl(back, where ? `저장했습니다. 이제 ${where} 에서만 출퇴근을 누를 수 있습니다` : "저장했습니다. 주소가 비어 있어 어디서나 누를 수 있습니다"));
}
