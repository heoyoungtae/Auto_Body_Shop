"use server";
// 패널 접기·펴기를 내 계정에 기억(modules/platform/panel-fold.ts)
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/runtime";
import { clearUserFolds, isFoldDevice, saveUserFold } from "@/modules/platform/panel-fold";
import { requireUser } from "./_lib/session";

export async function setPanelFold(device: string, pref: string, v: 0 | 1 | null) {
  const user = await requireUser();
  if (!isFoldDevice(device) || (v !== 0 && v !== 1 && v !== null)) return;
  await saveUserFold(await getDb(), user.id, device, String(pref).slice(0, 220), v);
}

export async function clearMyFolds() {
  const user = await requireUser();
  await clearUserFolds(await getDb(), user.id);
  revalidatePath("/", "layout");
}
