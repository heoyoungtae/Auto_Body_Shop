"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/runtime";
import { markAllRead, setNoticeRead } from "@/modules/platform/notify";
import { requireUser } from "../_lib/session";

export async function readAllAction() {
  const user = await requireUser();
  await markAllRead(await getDb(), user.id);
  revalidatePath("/", "layout");
}

/** 줄 앞 ●/○: 한 건씩 읽음·안 읽음 */
export async function setReadAction(id: string, read: boolean) {
  const user = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  await setNoticeRead(await getDb(), user.id, id, read);
  revalidatePath("/", "layout");
}
