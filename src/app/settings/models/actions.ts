"use server";
// 설정 › 차종(대표 2026-12-20): 제조사·차종(세대)·부분변경 더하기·고치기·지우기, 짝 확인에서 차를 잇기
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { josa } from "@/modules/platform/josa";
import { can } from "@/modules/auth/permissions";
import { deleteRow, linkVehicleModels, ModelError, pickModel, saveFl, saveMaker, saveModel } from "@/modules/customer/models";
import { SHARED_CLASSES } from "@/modules/repair/body-map";
import { saveSharedBody } from "@/modules/repair/estimate-basis-store";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const mayEdit = (u: Awaited<ReturnType<typeof requireUser>>) => can(u, "diag.confirm") || can(u, "settings.edit");
const KIND_NOUN = { maker: "제조사", model: "차종", fl: "부분변경" } as const;
type Kind = keyof typeof KIND_NOUN;
const lines = (s: string) => s.split(/[\n,，]/);

export async function modelAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const kind: Kind = s("kind") === "maker" ? "maker" : s("kind") === "fl" ? "fl" : "model";
  const id = s("id");
  const back = `/settings/models?edit=${kind}:${id || "new"}${s("parent") ? `&parent=${s("parent")}` : ""}`;
  const noun = KIND_NOUN[kind];
  let msg = "";
  let at = "";
  try {
    if (!mayEdit(user)) throw new ModelError("차종은 공장장·대표가 고칩니다");
    const db = await getDb();
    if (s("intent") === "delete") {
      await deleteRow(db, user.id, kind, id);
      msg = `${noun}${josa(noun, "을")} 지웠습니다`;
    } else {
      const inactive = form.getAll("inactive").includes("1");
      const saved =
        kind === "maker"
          ? await saveMaker(db, user.id, { id: id || undefined, name: s("name"), aliases: lines(s("aliases")), origin: s("origin"), wmi: lines(s("wmi")), inactive, note: s("note") })
          : kind === "model"
            ? await saveModel(db, user.id, { id: id || undefined, makerId: s("parent"), name: s("name"), gen: s("gen"), genName: s("genName"), yearFrom: s("yearFrom"), yearTo: s("yearTo"), bodyType: s("bodyType"), origin: s("origin"), aliases: lines(s("aliases")), inactive, note: s("note") })
            : await saveFl(db, user.id, { id: id || undefined, modelId: s("parent"), name: s("name"), yearFrom: s("yearFrom"), yearTo: s("yearTo"), power: s("power"), aliases: lines(s("aliases")), note: s("note") });
      at = `?edit=${kind}:${saved}`;
      msg = `${noun}${josa(noun, "을")} ${id ? "고쳤습니다" : "더했습니다"}`;
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(`/settings/models${at}`, msg));
}

export async function pickAction(form: FormData) {
  const user = await requireUser();
  let msg = "";
  try {
    if (!mayEdit(user)) throw new ModelError("차종은 공장장·대표가 잇습니다");
    const db = await getDb();
    const cars = String(form.get("cars") ?? "").split(",").filter(Boolean);
    const n = await pickModel(db, user.id, cars, String(form.get("target") ?? ""), form.getAll("alias").includes("1"));
    msg = `${n}대를 차종에 이었습니다`;
  } catch (e) {
    redirect(errorUrl("/settings/models", userMessage(e)));
  }
  redirect(noticeUrl("/settings/models", msg));
}

/** 공용 그림(대표 2026-12-25): 차급마다 전용 그림이 없는 차가 쓸 그림. 바꾸면 차량에 옮겨 둔 차형을 바로 다시 맞춘다 */
export async function sharedBodyAction(form: FormData) {
  const user = await requireUser();
  let msg = "";
  try {
    if (!can(user, "settings.edit")) throw new ModelError("공용 그림은 대표가 고릅니다");
    const db = await getDb();
    const input = Object.fromEntries(Object.keys(SHARED_CLASSES).flatMap((k) => (form.has(`s_${k}`) ? [[k, String(form.get(`s_${k}`))]] : [])));
    await saveSharedBody(db, user, input);
    const n = await linkVehicleModels(db);
    msg = `공용 그림을 저장했습니다. 차 ${n}대의 그림이 바뀌었습니다`;
  } catch (e) {
    redirect(errorUrl("/settings/models", userMessage(e)));
  }
  redirect(noticeUrl("/settings/models", msg));
}
