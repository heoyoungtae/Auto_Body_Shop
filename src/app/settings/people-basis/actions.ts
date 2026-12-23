"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { isPeopleReset, loadPeopleBasis, resetPeopleBasis, revertPeopleBasis, saveAssignBasis, saveDepts, saveNoOtPay, saveOwnerLatest, editOwnerPast, saveItemTexts, saveSkillBook } from "@/modules/staff/people-basis-store";
import { defaultPeopleBasis } from "@/modules/staff/people-basis";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/people-basis";
const s = (f: FormData, k: string) => String(f.get(k) ?? "");

async function run(tab: string, fn: () => Promise<unknown>, done: string) {
  const back = tab ? `${BACK}?tab=${tab}` : BACK;
  try {
    await fn();
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, done));
}

export async function saveAssignAction(form: FormData) {
  const user = await requireUser();
  const processSkill = Object.fromEntries(Object.keys(defaultPeopleBasis().processSkill).map((p) => [p, s(form, `skill_${p}`)]));
  await run("", async () => saveAssignBasis(await getDb(), user, { processSkill, assignPool: s(form, "assignPool"), assignOrder: s(form, "assignOrder") }), "저장했습니다. 다음 배정부터 이 기준을 씁니다(이미 정한 담당은 그대로)");
}

/** 항목 이름(과 기한·누가): 칸 이름은 `<필드>_<키>` */
export async function saveItemsAction(form: FormData) {
  const user = await requireUser();
  const which = s(form, "which");
  if (which !== "onboard" && which !== "review" && which !== "exit") redirect(errorUrl(BACK, "잘못된 요청입니다"));
  const def = defaultPeopleBasis()[which];
  const fields = Object.keys(Object.values(def)[0] as object);
  const input = Object.fromEntries(Object.keys(def).map((k) => [k, Object.fromEntries(fields.map((f) => [f, s(form, `${f}_${k}`)]))]));
  await run(which === "onboard" ? "onboard" : "items", async () => saveItemTexts(await getDb(), user, which, input), "저장했습니다. 다음 점검표·평가부터 이 이름을 씁니다");
}

/** 역량 직무·단계(대표 2026-12-06): 칸 이름 label_<키>·on_<키>·order_<키>, 새 직무 add_1~10, 단계 lvl_<n>·can_<n> */
export async function saveSkillBookAction(form: FormData) {
  const user = await requireUser();
  await run(
    "skills",
    async () => {
      const db = await getDb();
      const cur = await loadPeopleBasis(db);
      return saveSkillBook(db, user, {
        skills: cur.skills.map((x) => ({ key: x.key, label: s(form, `label_${x.key}`), on: form.get(`on_${x.key}`) === "1", order: Number(s(form, `order_${x.key}`) || 999) })),
        added: Array.from({ length: 10 }, (_, i) => s(form, `add_${i + 1}`)),
        levels: Object.fromEntries(["1", "2", "3", "4"].map((n) => [n, { label: s(form, `lvl_${n}`), can: s(form, `can_${n}`) }])),
        boardFilter: s(form, "boardFilter"),
        rscAlertMin: Number(s(form, "rscAlertMin")),
      });
    },
    "저장했습니다. 역량 표·작업 보드·배정 확인이 바로 이 기준을 씁니다(지난 평가는 그대로)",
  );
}

/** 부서: 이름 dept_<키>·빼기 drop_<키>, 새 부서 add_1·add_2, 직원 sd_<사람>(auto = 저절로) */
export async function saveDeptsAction(form: FormData) {
  const user = await requireUser();
  await run(
    "depts",
    async () => {
      const db = await getDb();
      const cur = await loadPeopleBasis(db);
      const staffDept: Record<string, string> = {};
      for (const [k, v] of form.entries()) if (k.startsWith("sd_") && v !== "auto") staffDept[k.slice(3)] = String(v);
      return saveDepts(db, user, {
        depts: cur.depts.map((d) => ({ key: d.key, label: s(form, `dept_${d.key}`), drop: form.get(`drop_${d.key}`) === "1" })),
        added: [s(form, "add_1"), s(form, "add_2")],
        staffDept,
      });
    },
    "저장했습니다. 작업시간 분석의 부서별 보기가 바로 이 부서를 씁니다",
  );
}

export async function resetPeopleAction(form: FormData) {
  const user = await requireUser();
  const w = s(form, "which");
  const tab = w === "onboard" ? "onboard" : w === "review" || w === "exit" ? "items" : w === "skillBook" ? "skills" : w === "depts" ? "depts" : "";
  await run(
    tab,
    async () => {
      if (!isPeopleReset(w)) throw new Error("bad");
      return resetPeopleBasis(await getDb(), user, w);
    },
    "처음 값으로 돌렸습니다",
  );
}

export async function revertPeopleAction(form: FormData) {
  const user = await requireUser();
  await run("history", async () => revertPeopleBasis(await getDb(), user, s(form, "at")), "그 바꿈이 바꾼 것만 바로 전으로 되돌렸습니다(되돌린 것도 이력에 남습니다)");
}

/** 작업 효율 평가 기준(대표 2026-12-05) */
export async function saveEvalAction(form: FormData) {
  const user = await requireUser();
  const n = (k: string) => Number(s(form, k));
  const { CRITERIA, EVAL_DEFAULTS, resetEvalOpts, saveEvalOpts } = await import("@/modules/staff/work-eval");
  if (s(form, "intent") === "reset") {
    await run("eval", async () => resetEvalOpts(await getDb(), user), "작업 효율 평가 기준을 처음 값으로 되돌렸습니다");
    return;
  }
  const o = {
    ...EVAL_DEFAULTS,
    weights: Object.fromEntries(CRITERIA.map((c) => [c.k, n(`w_${c.k}`)])) as typeof EVAL_DEFAULTS.weights,
    minTasks: n("minTasks"),
    minMinutes: n("minMinutes"),
    maxHours: n("maxHours"),
    batchSeconds: n("batchSeconds"),
    batchCount: n("batchCount"),
    baselineDays: n("baselineDays"),
    baselineMin: n("baselineMin"),
    byBody: s(form, "byBody") !== "off",
    bodyMin: n("bodyMin"),
    redoZero: n("redoZero"),
    speedTop: n("speedTop"),
    speedZero: n("speedZero"),
    multiMin: n("multiMin"),
    grades: { A: n("gA"), B: n("gB"), C: n("gC") },
  };
  await run("eval", async () => saveEvalOpts(await getDb(), user, o), "저장했습니다. 작업 효율 평가를 다음에 열 때부터 이 기준으로 셉니다");
}

/** 연장수당 없는 직원(임원, 대표 2026-12-21): 칸 이름 noOt(여럿) */
export async function saveNoOtPayAction(form: FormData) {
  const user = await requireUser();
  await run(
    "numbers",
    async () => {
      const db = await getDb();
      const { appUser } = await import("@/db/schema");
      const names = Object.fromEntries((await db.select({ id: appUser.id, name: appUser.name }).from(appUser)).map((u) => [u.id, u.name]));
      return saveNoOtPay(db, user, form.getAll("noOt").map(String), names);
    },
    "저장했습니다. 급여대장 '다시 계산'부터 이 기준을 씁니다",
  );
}

/** 사업주·마지막 적용(대표 2026-12-23): 칸 ownerId·from·amt */
export async function saveOwnerAction(form: FormData) {
  const user = await requireUser();
  await run(
    "numbers",
    async () => {
      const db = await getDb();
      const { appUser } = await import("@/db/schema");
      const names = Object.fromEntries((await db.select({ id: appUser.id, name: appUser.name }).from(appUser)).map((u) => [u.id, u.name]));
      const raw = s(form, "amt").replace(/[^\d]/g, "");
      return saveOwnerLatest(db, user, { userId: s(form, "ownerId"), from: s(form, "from").slice(0, 7), amount: raw ? Number(raw) : null }, names);
    },
    "저장했습니다. 급여대장 '다시 계산'과 작업시간 분석부터 이 기준을 씁니다",
  );
}

/** 사업주 지난 이력 고치기(대표만·까닭·비밀번호): 칸 orig·from·amt·reason·password */
export async function editOwnerPastAction(form: FormData) {
  const user = await requireUser();
  const back = `${BACK}?tab=numbers&oh=1`;
  try {
    await editOwnerPast(await getDb(), user, {
      from: s(form, "orig"),
      newFrom: s(form, "from").slice(0, 7),
      amount: Number(s(form, "amt").replace(/[^\d]/g, "")),
      reason: s(form, "reason"),
      password: String(form.get("password") ?? ""),
    });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, "지난 이력을 고쳤습니다. 바꾼 이력에 남았고, 작업시간 분석은 다음에 열 때부터 이 값을 씁니다"));
}
