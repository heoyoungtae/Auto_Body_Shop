"use server";
// 단톡방 올리기(대표 2026-12-09): '보냈음'·✕ 지우기
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/runtime";
import { markShared, unmarkShared, type ShareKind } from "@/modules/money/share";
import { requireUser, userMessage } from "../../_lib/session";

const kindOf = (v: unknown): ShareKind => (v === "bill" ? "bill" : "trade");

/** 공유·복사 뒤 '보냈음' */
export async function shareSentAction(kind: string, ids: string[]): Promise<{ ok: boolean; message: string }> {
  try {
    const user = await requireUser();
    const r = await markShared(await getDb(), user, kindOf(kind), Array.isArray(ids) ? ids.map(String) : []);
    revalidatePath("/money/accounts", "layout");
    return { ok: true, message: r.done.length ? `업체에 줌 ${r.on}: ${r.done.join(", ")}` : "이미 업체에 준 것으로 적혀 있습니다" };
  } catch (e) {
    return { ok: false, message: userMessage(e) };
  }
}

/** 잘못 찍힌 '업체에 줌' 지우기 */
export async function shareUnsentAction(kind: string, id: string): Promise<{ ok: boolean; message: string }> {
  try {
    const user = await requireUser();
    await unmarkShared(await getDb(), user, kindOf(kind), String(id));
    revalidatePath("/money/accounts", "layout");
    return { ok: true, message: "업체에 줌을 지웠습니다" };
  } catch (e) {
    return { ok: false, message: userMessage(e) };
  }
}
