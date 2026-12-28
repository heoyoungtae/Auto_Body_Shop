"use server";
// 일용직(인사·급여 › 일용직) 화면의 서버 동작
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { addDailyWork, markDailyMust, markDailyPaid, removeDailyWork, saveDailyWorker, setDailyActive, unmarkDailyPaid, type DailyPayMethod, type DailyWorkerInput } from "@/modules/staff/daily";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const str = (form: FormData) => (k: string) => String(form.get(k) ?? "").trim();
const backOf = (form: FormData, dflt: string) => {
  const b = str(form)("back");
  return b.startsWith("/staff/daily") ? b : dflt;
};

function workerOf(form: FormData): DailyWorkerInput {
  const s = str(form);
  return {
    name: s("name"),
    phone: s("phone"),
    rrn: s("rrn"),
    address: s("address"),
    bank: s("bank"),
    account: s("account"),
    holder: s("holder"),
    hiredOn: s("hiredOn"),
    job: s("job"),
    jobCode: s("jobCode"),
    payType: s("payType"),
    payAmount: Number(s("payAmount").replace(/[^\d]/g, "")),
    workStart: s("workStart"),
    workEnd: s("workEnd"),
    breakStart: s("breakStart"),
    breakEnd: s("breakEnd"),
    helps: form.getAll("helps").map(String),
    note: s("note"),
    foreigner: s("foreigner") === "1",
    stayCheckedOn: s("stayCheckedOn"),
    contractSignedOn: s("contractSignedOn"),
  };
}

/** 꼭 할 일 끝냄: 근로계약서 서명 받음·체류자격 확인함(오늘) */
export async function dailyMustAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const back = `/staff/daily/${s("id")}`;
  const what = s("what") === "stay" ? "stay" : "contract";
  try {
    await markDailyMust(await getDb(), user, s("id"), what, s("on"));
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, what === "contract" ? "근로계약서 서명 받은 날을 적었습니다" : "체류자격 확인한 날을 적었습니다"));
}

export async function registerDailyAction(form: FormData) {
  const user = await requireUser();
  let id: string;
  try {
    id = await saveDailyWorker(await getDb(), user, workerOf(form));
  } catch (e) {
    redirect(errorUrl("/staff/daily/new", userMessage(e)));
  }
  redirect(noticeUrl(`/staff/daily?worker=${id}`, "등록했습니다. 일한 날을 아래 '일용직 근무 넣기'에서 넣습니다"));
}

export async function saveDailyAction(form: FormData) {
  const user = await requireUser();
  const id = str(form)("id");
  const back = `/staff/daily/${id}`;
  try {
    await saveDailyWorker(await getDb(), user, workerOf(form), id);
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, "저장했습니다"));
}

export async function dailyActiveAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const back = `/staff/daily/${s("id")}`;
  try {
    await setDailyActive(await getDb(), user, s("id"), s("active") === "1");
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, s("active") === "1" ? "다시 부르는 사람으로 올렸습니다" : "더 부르지 않는 사람으로 내렸습니다(기록은 그대로)"));
}

export async function addDailyWorkAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const back = backOf(form, "/staff/daily");
  let r: { days: number; replaced: number };
  try {
    r = await addDailyWork(await getDb(), user, { workerId: s("workerId"), from: s("from"), to: s("to"), workStart: s("workStart"), workEnd: s("workEnd"), helps: form.getAll("helps").map(String), note: s("note") });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(`/staff/daily?ym=${s("from").slice(0, 7)}`, `${r.days}일 넣었습니다${r.replaced ? `(이미 있던 ${r.replaced}일은 새 값으로 바꿈)` : ""}`));
}

export async function removeDailyWorkAction(form: FormData) {
  const user = await requireUser();
  const back = backOf(form, "/staff/daily");
  try {
    await removeDailyWork(await getDb(), user, str(form)("id"));
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, "그날 근무를 지웠습니다"));
}

export async function dailyPaidAction(form: FormData) {
  const user = await requireUser();
  const back = backOf(form, "/staff/daily");
  let n: number;
  try {
    n = await markDailyPaid(await getDb(), user, form.getAll("ids").map(String), new Date(), String(form.get("method") ?? "transfer") as DailyPayMethod);
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, `${n}일 지급을 기록했습니다`));
}

export async function dailyUnpaidAction(form: FormData) {
  const user = await requireUser();
  const back = backOf(form, "/staff/daily");
  try {
    await unmarkDailyPaid(await getDb(), user, String(form.get("id") ?? ""));
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, "지급 표시를 취소했습니다"));
}
