"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { isWorkReset, saveGroups, saveWpKinds, moveInspectItem, removeInspectItem, resetWorkBasis, revertWorkBasis, saveInspectItem, saveIntakeLists, saveProcCfg, toggleInspectItem, PROCESS_KEYS } from "@/modules/repair/work-basis-store";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/work-basis";
const s = (f: FormData, k: string) => String(f.get(k) ?? "");

/** 저장하고 같은 탭으로 돌아간다 */
async function run(tab: string, fn: () => Promise<unknown>, done: string, anchor = "") {
  const back = tab ? `${BACK}?tab=${tab}` : BACK;
  try {
    await fn();
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, done) + anchor);
}

export async function saveProcAction(form: FormData) {
  const user = await requireUser();
  const p = s(form, "process");
  await run("", async () => saveProcCfg(await getDb(), user, p, { checks: s(form, "checks"), photo: s(form, "photo") === "1", std: s(form, "std") }), "저장했습니다. 다음에 끝내는 공정부터 이 자주 검사·사진 기준을 씁니다(이미 끝낸 공정 기록은 그대로)", `#proc-${p}`);
}

export async function saveInspectAction(form: FormData) {
  const user = await requireUser();
  const key = s(form, "key") || undefined;
  await run("inspect", async () => saveInspectItem(await getDb(), user, { key, group: s(form, "group"), label: s(form, "label"), method: s(form, "method"), pass: s(form, "pass"), need: form.getAll("need").map(String) }), key ? "검사 항목을 고쳤습니다. 다음 최종 검사부터 씁니다" : "검사 항목을 더했습니다. 다음 최종 검사부터 나옵니다");
}

export async function inspectRowAction(form: FormData) {
  const user = await requireUser();
  const key = s(form, "key");
  const intent = s(form, "intent");
  await run(
    "inspect",
    async () => {
      const db = await getDb();
      if (intent === "toggle") return toggleInspectItem(db, user, key);
      if (intent === "remove") return removeInspectItem(db, user, key);
      if (intent === "up" || intent === "down") return moveInspectItem(db, user, key, intent);
    },
    intent === "remove" ? "검사 항목을 지웠습니다(이력에서 되돌릴 수 있음)" : "저장했습니다",
  );
}

export async function saveIntakeAction(form: FormData) {
  const user = await requireUser();
  await run("intake", async () => saveIntakeLists(await getDb(), user, { bodyNotes: s(form, "bodyNotes"), devices: s(form, "devices") }), "입고 점검 목록을 저장했습니다. 다음 입고 점검부터 이 목록이 나옵니다(이미 체크한 값은 그대로)");
}

export async function saveGroupsAction(form: FormData) {
  const user = await requireUser();
  const labels: Record<string, string> = {};
  const map: Record<string, string> = {};
  for (const [k, v] of form.entries()) {
    if (k.startsWith("label_")) labels[k.slice(6)] = String(v);
    if (k.startsWith("g_")) map[k.slice(2)] = String(v);
  }
  await run("groups", async () => saveGroups(await getDb(), user, { labels, map }), "공정 묶음을 저장했습니다. 진행 중인 작업 지시서에도 바로 이 묶음으로 보입니다");
}

export async function saveWpKindsAction(form: FormData) {
  const user = await requireUser();
  const input: Record<string, string[]> = {};
  for (const p of PROCESS_KEYS) input[p] = [0, 1, 2].map((i) => s(form, `k_${p}_${i}`)).filter(Boolean);
  await run("wpkinds", async () => saveWpKinds(await getDb(), user, input), "공정별 작업장을 저장했습니다. 다음에 만드는 작업 지시서·시작하는 공정부터 씁니다(이미 정해진 작업장은 그대로)");
}

export async function resetWorkAction(form: FormData) {
  const user = await requireUser();
  const w = s(form, "which");
  const tab = w === "inspect" ? "inspect" : w === "intake" ? "intake" : w === "groups" ? "groups" : w === "wpKinds" ? "wpkinds" : "";
  await run(
    tab,
    async () => {
      if (!isWorkReset(w)) throw new Error("bad");
      return resetWorkBasis(await getDb(), user, w);
    },
    "처음 값으로 돌렸습니다",
  );
}

export async function revertWorkAction(form: FormData) {
  const user = await requireUser();
  await run("history", async () => revertWorkBasis(await getDb(), user, s(form, "at")), "그 바꿈이 바꾼 것만 바로 전으로 되돌렸습니다(되돌린 것도 이력에 남습니다)");
}
