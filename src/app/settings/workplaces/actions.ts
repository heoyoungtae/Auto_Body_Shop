"use server";
// 작업장 등록·고치기·사용 중지(공장장·대표)
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { createWorkplacesFromPlan, learnFromRsc, saveLearnKinds } from "@/modules/dashboard/floor-store";
import { createWorkplace, setWorkplaceActive, updateWorkplace, type WorkplaceInput } from "@/modules/platform/branch";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const PATH = "/settings/workplaces";
const num = (v: FormDataEntryValue | null) => (v == null || String(v).trim() === "" ? null : Number(String(v).replace(/[^\d-]/g, "")));

function readForm(form: FormData): WorkplaceInput {
  return {
    name: String(form.get("name") ?? ""),
    kind: String(form.get("kind") ?? ""),
    bays: num(form.get("bays")),
    managerId: String(form.get("managerId") ?? "") || null,
    sortOrder: num(form.get("sortOrder")),
    note: String(form.get("note") ?? ""),
  };
}

export async function saveWorkplaceAction(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id") ?? "");
  const input = readForm(form);
  try {
    if (id) await updateWorkplace(await getDb(), user, id, input);
    else await createWorkplace(await getDb(), user, input);
  } catch (e) {
    redirect(errorUrl(id ? `${PATH}?edit=${id}` : PATH, userMessage(e)));
  }
  redirect(noticeUrl(PATH, id ? `'${input.name.trim()}' 작업장을 고쳤습니다` : `'${input.name.trim()}' 작업장을 등록했습니다`));
}

export async function toggleWorkplaceAction(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id") ?? "");
  const active = form.get("active") === "1";
  let name = "";
  try {
    name = await setWorkplaceActive(await getDb(), user, id, active);
  } catch (e) {
    redirect(errorUrl(PATH, userMessage(e)));
  }
  redirect(noticeUrl(PATH, active ? `'${name}' 작업장을 다시 씁니다` : `'${name}' 작업장을 사용 중지했습니다. 지난 기록은 그대로 남습니다`));
}

/** 배치도 구역으로 작업장 한 번에 등록 */
export async function fromPlanAction(form: FormData) {
  const user = await requireUser();
  const picks: { zoneId: string; kind: string; bays: number }[] = [];
  for (const [k] of form.entries()) {
    if (!k.startsWith("on_")) continue;
    const z = k.slice(3);
    const b = form.get(`bays_${z}`);
    picks.push({ zoneId: z, kind: String(form.get(`kind_${z}`) ?? "other"), bays: b == null || String(b) === "" ? NaN : Number(b) });
  }
  let msg = "";
  try {
    const r = await createWorkplacesFromPlan(await getDb(), user, picks);
    msg = [r.made.length ? `작업장 ${r.made.length}곳 등록(${r.made.join(", ")})` : "", r.linked.length ? `배치도 구역 ${r.linked.length}곳에 이음` : ""].filter(Boolean).join(", ") || "바뀐 것이 없습니다";
  } catch (e) {
    redirect(errorUrl(PATH, userMessage(e)));
  }
  redirect(noticeUrl(PATH, msg));
}

/** 관제 지난 기록 읽기(읽기만). 끝나면 보던 화면으로 */
export async function learnAction(form: FormData) {
  const user = await requireUser();
  const b = String(form.get("back") ?? "");
  const back = b === "/settings/work-basis?tab=wpkinds" ? b : PATH;
  let msg = "";
  try {
    const l = await learnFromRsc(await getDb(), user);
    msg = `관제 차 ${l.cars}대에서 작업 ${l.tasks}건의 방을 읽었습니다. 아래 추천을 확인하세요`;
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

/** 관제 작업 → 방 종류 저장(공장장·대표) */
export async function saveLearnKindsAction(form: FormData) {
  const user = await requireUser();
  const input: Record<string, string> = {};
  for (const t of form.getAll("tasks").map(String)) {
    const v = String(form.get(`kind:${t}`) ?? "");
    if (v) input[t] = v;
  }
  try {
    await saveLearnKinds(await getDb(), user, input);
  } catch (e) {
    redirect(errorUrl(PATH, userMessage(e)));
  }
  redirect(noticeUrl(PATH, "관제 작업별 방 종류를 저장했습니다"));
}
