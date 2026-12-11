"use server";
// 휴대폰 '내 작업' 한 화면에서 끝내는 개인 일(대표 2026-12-11 "작업자는 휴대폰의 내 작업만으로 가능하게. PC용 메뉴를 옮기는 것이 아니다").
// PC 화면으로 넘어가지 않고 창 안에서 결과만 돌려준다.
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/runtime";
import { changePassword, endSessions, setLockPin } from "@/modules/auth/service";
import { closeEntry, getEntry } from "@/modules/journal/entry";
import { markAllRead, setNoticeRead } from "@/modules/platform/notify";
import { seoulDate } from "@/modules/platform/time";
import { UserError } from "@/modules/platform/errors";
import { requestLeave } from "@/modules/staff/attendance";
import { punchOut } from "@/modules/staff/punch";
import { reportTask } from "@/modules/task/service";
import { saveMyRsc } from "@/modules/partner/rsc-mine";
import { requestMeta, requireUser, userMessage } from "../../_lib/session";

export type MineResult = { ok: boolean; text: string };

async function run(fn: () => Promise<string>): Promise<MineResult> {
  try {
    const text = await fn();
    revalidatePath("/work/mine");
    return { ok: true, text };
  } catch (e) {
    return { ok: false, text: userMessage(e) };
  }
}

/** 퇴근: 오늘 업무일지(한 일·내일·안전 확인)를 마감하고 퇴근. 업무일지 화면과 같은 규칙(closeEntry) */
export async function mineOutAction(p: { notes: string; tomorrow: string; safe: boolean; safetyNote: string }) {
  return run(async () => {
    const user = await requireUser();
    const db = await getDb();
    const day = seoulDate();
    const cur = await getEntry(db, user.id, day);
    if (!(cur && (cur.status === "closed" || cur.status === "confirmed")))
      await closeEntry(db, user, day, { notes: p.notes, tomorrow: p.tomorrow, offApp: cur?.offApp ?? [], suggestionText: cur?.suggestionText ?? "", safety: p.safe ? "yes" : "no", safetyNote: p.safe ? "" : p.safetyNote });
    const st = await punchOut(db, user, (await requestMeta()).ip ?? null);
    let msg = `업무일지를 마감하고 ${st.outText ?? ""} 퇴근했습니다`;
    if (st.overstay) msg += ". 승인 없이 늦게 남았습니다. 휴가·근태 신청에서 연장근무를 사후 신청하세요";
    return msg;
  });
}

export async function minePasswordAction(p: { current: string; next: string; next2: string }) {
  return run(async () => {
    const user = await requireUser();
    if (p.next !== p.next2) throw new UserError("새 비밀번호 두 칸이 서로 다릅니다");
    await changePassword(await getDb(), user.id, p.current, p.next);
    return "비밀번호를 바꿨습니다";
  });
}

export async function minePinAction(p: { password: string; pin: string }) {
  return run(async () => {
    const user = await requireUser();
    await setLockPin(await getDb(), user.id, p.password, p.pin);
    return p.pin.trim() ? "PIN 을 정했습니다. 잠금 화면·작업장 태블릿에서 씁니다" : "PIN 을 지웠습니다";
  });
}

export async function mineEndOthersAction() {
  return run(async () => {
    const user = await requireUser();
    const n = await endSessions(await getDb(), user.id, user.id, "all", user.sessionHash);
    return `다른 기기 ${n}곳을 로그아웃했습니다`;
  });
}

export async function mineTaskAction(p: { task: string; result: string; report: string }) {
  return run(async () => {
    const user = await requireUser();
    await reportTask(await getDb(), user, p.task, { result: p.result, report: p.report });
    return "결과보고를 올렸습니다";
  });
}

export async function mineReadAction(id: string | "all") {
  return run(async () => {
    const user = await requireUser();
    if (id === "all") await markAllRead(await getDb(), user.id);
    else if (/^[0-9a-f-]{36}$/i.test(id)) await setNoticeRead(await getDb(), user.id, id, true);
    return "읽음";
  });
}

export async function mineLeaveAction(p: { leaveKind: string; fromDate: string; toDate: string; fromTime: string; toTime: string; reason: string }) {
  return run(async () => {
    const user = await requireUser();
    const d = await requestLeave(await getDb(), user, p);
    return `${d.docNo} 신청을 올렸습니다. 결재되면 알림으로 알려 드립니다`;
  });
}

/** 내 관제 계정(테크베이 차 칸을 휴대폰에서 관제로 보낼 때). 관제에 로그인해 보고 맞을 때만 저장 */
export async function mineRscAction(p: { login: string; password: string }) {
  return run(async () => {
    const user = await requireUser();
    await saveMyRsc(await getDb(), user.id, p.login, p.password);
    return "관제에 로그인해 확인하고 저장했습니다";
  });
}

/** 내 임금명세서 한 장(본인, 지급된 달만). 임금명세서 화면과 같은 값(getSlip: 처음 열면 열람 시각을 적음) */
export async function mineSlipAction(id: string) {
  const user = await requireUser();
  const db = await getDb();
  try {
    const { getSlip, slipPeople } = await import("@/modules/staff/payroll");
    const { loadShopInfo } = await import("@/modules/platform/shop");
    const { loadPolicy } = await import("@/modules/platform/policy");
    const { payLimits } = await import("@/modules/help/pay-items");
    const { s, r, d } = await getSlip(db, user, id);
    if (s.userId !== user.id) throw new UserError("내 명세서만 봅니다");
    const shop = await loadShopInfo(db);
    const limits = payLimits(await loadPolicy(db, seoulDate()));
    const person = (await slipPeople(db, [s.userId])).get(s.userId);
    return { ok: true as const, slip: { ym: r.ym, payDate: r.payDate, paid: r.status === "paid", shop, d, person, limits } };
  } catch (e) {
    return { ok: false as const, text: userMessage(e) };
  }
}
