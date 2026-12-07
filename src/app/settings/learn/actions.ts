"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { LEARN_KINDS, type LearnKind } from "@/modules/learn/classify-learn";
import { learnAll, saveLearnSettings, setLearnOverride } from "@/modules/learn/classify-learn-store";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/learn";
const s = (f: FormData, k: string) => String(f.get(k) ?? "");

async function run(fn: () => Promise<unknown>, done: string | ((r: unknown) => string), anchor = "") {
  let msg = "";
  try {
    const r = await fn();
    msg = typeof done === "string" ? done : done(r);
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, msg) + anchor);
}

export async function learnNowAction() {
  const user = await requireUser();
  await run(
    async () => learnAll(await getDb(), user),
    (r) => {
      const c = r as Record<LearnKind, number>;
      return `다시 배웠습니다. 본 기록: 요청 문장 ${c.req}줄, 요청별 견적 ${c.est}건, 견적 줄 ${c.cat}줄, 자리 바꾸기 ${c.place}번`;
    },
  );
}

export async function saveLearnAction(form: FormData) {
  const user = await requireUser();
  const on = form.getAll("on").map(String).filter((k): k is LearnKind => (LEARN_KINDS as string[]).includes(k));
  await run(async () => saveLearnSettings(await getDb(), user, { on, min: Number(s(form, "min")) || 3, pct: Number(s(form, "pct")) || 80 }), "배우기 설정을 저장했습니다. 맞힌 비율은 '지금 배우기'를 누르면 새 기준으로 다시 잽니다");
}

export async function learnOverrideAction(form: FormData) {
  const user = await requireUser();
  const kind = s(form, "kind") as LearnKind;
  const op = s(form, "op") as "off" | "on" | "fix";
  if (!["off", "on", "fix"].includes(op)) redirect(errorUrl(BACK, "무엇을 할지 모릅니다"));
  await run(async () => setLearnOverride(await getDb(), user, kind, s(form, "key"), op, s(form, "answer") || undefined), op === "off" ? "그 줄을 껐습니다" : op === "on" ? "그 줄을 다시 배운 대로 씁니다" : "그 답으로 고정했습니다", `#learn-${kind}`);
}
