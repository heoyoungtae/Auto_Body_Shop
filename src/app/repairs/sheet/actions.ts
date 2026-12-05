"use server";
// 공장 배치도에서 우리 차를 다른 구역으로 옮김(공장장·대표, 대표 2026-12-05)
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/runtime";
import { moveCar } from "@/modules/dashboard/floor-store";
import { requireUser, userMessage } from "../../_lib/session";

export async function moveCarAction(roId: string, zoneId: string): Promise<{ ok: boolean; msg: string }> {
  const user = await requireUser();
  try {
    const msg = await moveCar(await getDb(), user, String(roId), String(zoneId));
    revalidatePath("/repairs/sheet");
    return { ok: true, msg };
  } catch (e) {
    return { ok: false, msg: userMessage(e) };
  }
}
