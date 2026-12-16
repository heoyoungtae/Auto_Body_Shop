"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { isLevel, KINDS_MAX, linesOf, type NoticeKind } from "@/modules/platform/notify-basis";
import { loadNotifyBasis, resetNotifyBasis, saveNotifyBasis } from "@/modules/platform/notify-basis-store";
import { UserError } from "@/modules/platform/errors";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/notify-basis";
const s = (f: FormData, k: string) => String(f.get(k) ?? "");

async function run(fn: () => Promise<unknown>, done: string) {
  try {
    await fn();
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, done));
}

/** 분류 표: 이름을 비우면 그 분류를 뺀다. 빈 줄에 이름을 적으면 새 분류 */
export async function saveKindsAction(form: FormData) {
  const user = await requireUser();
  const kinds: NoticeKind[] = [];
  for (let i = 0; i < KINDS_MAX + 2; i++) {
    if (!form.has(`k${i}_label`)) continue;
    const label = s(form, `k${i}_label`).trim();
    if (!label) continue;
    const level = s(form, `k${i}_level`);
    kinds.push({ key: s(form, `k${i}_key`) || `k${Date.now().toString(36)}${i}`, label, paths: linesOf(s(form, `k${i}_paths`).replace(/\s+/g, ",")), words: linesOf(s(form, `k${i}_words`)), level: isLevel(level) ? level : "normal" });
  }
  await run(async () => {
    const db = await getDb();
    if (!kinds.length) throw new UserError("분류를 하나 이상 남겨 주세요");
    const cur = await loadNotifyBasis(db);
    await saveNotifyBasis(db, user, { kinds }, `분류 ${cur.kinds.length}→${kinds.length}개`);
  }, "분류를 저장했습니다. 지난 알림에도 바로 맞습니다");
}

export async function saveLevelsAction(form: FormData) {
  const user = await requireUser();
  const push = s(form, "push");
  await run(
    async () =>
      saveNotifyBasis(await getDb(), user, { urgentWords: linesOf(s(form, "urgent")), infoWords: linesOf(s(form, "info")), latestOnly: linesOf(s(form, "latest")), ...(isLevel(push) ? { push } : {}) }, "중요도·마지막 것만·푸시"),
    "저장했습니다. 지난 알림에도 바로 맞습니다",
  );
}

export async function resetNotifyAction() {
  const user = await requireUser();
  await run(async () => resetNotifyBasis(await getDb(), user), "처음 값으로 돌렸습니다");
}

/** 작업자에게 보낼 알림(대표 2026-12-11 "꼭 필요한 알람만") */
export async function saveWorkerAction(form: FormData) {
  const user = await requireUser();
  await run(
    async () => saveNotifyBasis(await getDb(), user, { workerOnly: s(form, "workerOnly") !== "off", workerWords: linesOf(s(form, "workerWords")) }, "작업자에게 보낼 알림"),
    "저장했습니다. 앞으로 오는 알림부터 맞습니다",
  );
}

/** 알림 줄이기(대표 2026-12-16 "알림이 너무 많다", "40건도 많은데?") */
export async function saveTrimAction(form: FormData) {
  const user = await requireUser();
  await run(
    async () =>
      saveNotifyBasis(
        await getDb(),
        user,
        {
          onePerPerson: s(form, "onePerPerson") !== "off",
          sameMin: Number(s(form, "sameMin")) || 10,
          skipSelf: s(form, "skipSelf") !== "off",
          offWords: linesOf(s(form, "offWords")),
          onceWords: linesOf(s(form, "onceWords")),
          quietRscOutsider: s(form, "quietRscOutsider") !== "off",
        },
        "알림 줄이기",
      ),
    "저장했습니다. 앞으로 오는 알림부터 맞습니다",
  );
}
