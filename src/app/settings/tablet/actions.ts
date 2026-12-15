"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createTabletAccount, registerDevice, removeDevice, TABLET_DEVICE_COOKIE } from "@/modules/repair/tablet-device";
import { getDb } from "@/db/runtime";
import { clearFaceBy } from "@/modules/auth/face";
import { saveTablet } from "@/modules/repair/tablet";
import type { TabletCfg } from "@/modules/repair/tablet-rules";
import { PART_TASKS } from "@/modules/repair/parts-task";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/tablet";
const s = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function saveTabletAction(form: FormData) {
  const user = await requireUser();
  const sw = new Set(form.getAll("sw").map(String));
  const zones: Record<string, string> = {};
  for (const p of PART_TASKS) {
    const v = s(form, `zone_${p}`);
    if (v) zones[p] = v;
  }
  const mode = s(form, "rscSend");
  const take = s(form, "takeover");
  try {
    await saveTablet(await getDb(), user, {
      on: sw.has("on"),
      phone: sw.has("phone"),
      clockFirst: sw.has("clockFirst"),
      verify: s(form, "verify") === "pin" || s(form, "verify") === "face" ? (s(form, "verify") as "pin" | "face") : "none",
      faceLevel: s(form, "faceLevel") === "loose" || s(form, "faceLevel") === "strict" ? (s(form, "faceLevel") as "loose" | "strict") : "normal",
      faceFails: Number(s(form, "faceFails")) || 2,
      faceCamOn: form.get("faceCamOn") === "1",
      fullscreen: sw.has("fullscreen"),
      spSend: sw.has("spSend"),
      needResult: sw.has("needResult"),
      partsOnSend: sw.has("partsOnSend"),
      accounts: form.getAll("accounts").map(String),
      pilot: form.getAll("pilot").map(String),
      idleMin: Number(s(form, "idleMin")) || 3,
      failStop: Number(s(form, "failStop")) || 2,
      rscSend: mode === "pilot" || mode === "all" ? mode : "off",
      takeover: take === "off" || take === "all" ? take : "boss",
      undoBy: s(form, "undoBy") === "self" ? "self" : "company",
      undoWorker: s(form, "undoWorker") !== "0",
      mediaDrop: form.getAll("mediaDrop").map(String) as TabletCfg["mediaDrop"],
      spComplete: form.getAll("spComplete").map(String) as TabletCfg["spComplete"],
      spCompleteUsers: form.getAll("spCompleteUsers").map(String),
      zones,
      spGate: {
        none: (["block", "warn", "off"] as const).find((k) => k === s(form, "spGateNone")) ?? "block",
        noMedia: (["block", "warn", "off"] as const).find((k) => k === s(form, "spGateNoMedia")) ?? "block",
        rejectTo: form.getAll("spRejectTo").map(String) as TabletCfg["spGate"]["rejectTo"],
      },
      acc: { on: sw.has("acc"), exchange: form.getAll("accWhat").includes("exchange"), weld: form.getAll("accWhat").includes("weld"), smallParts: form.getAll("accWhat").includes("small") },
      plate: {
        on: sw.has("plate"),
        det: Number(s(form, "plateDet")) || 60,
        minW: Number(s(form, "plateMinW")) || 5,
        ocr: Number(s(form, "plateOcr")) || 70,
        gap: Number(s(form, "plateGap")) || 3,
        bossMin: Number(s(form, "plateBossMin")) || 5,
      },
    });
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "작업장 태블릿 설정을 저장했습니다"));
}

/** 이 기기를 작업장 태블릿으로 등록(대표 2026-12-11): 대표가 그 태블릿에서 한 번 누른다 */
export async function registerDeviceAction(form: FormData) {
  const user = await requireUser();
  try {
    const token = await registerDevice(await getDb(), user, s(form, "deviceName"), s(form, "deviceUser"));
    // 5년 가는 표시. 이 기기 브라우저 기록을 지우면 다시 등록
    (await cookies()).set(TABLET_DEVICE_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 5 * 365 * 86400 });
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "이 기기를 작업장 태블릿으로 등록했습니다. 로그아웃하면 이 기기는 태블릿 계정으로 저절로 로그인됩니다"));
}

export async function removeDeviceAction(form: FormData) {
  const user = await requireUser();
  try {
    await removeDevice(await getDb(), user, s(form, "id"));
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "기기 등록을 지웠습니다. 그 기기는 더 이상 저절로 로그인되지 않습니다"));
}

/** 작업장 태블릿 계정 만들기(대표 2026-12-11): 직원 명부에 넣지 않는 계정 */
export async function createTabletAccountAction(form: FormData) {
  const user = await requireUser();
  try {
    await createTabletAccount(await getDb(), user, s(form, "acctName"), s(form, "acctLogin"));
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "작업장 태블릿 계정을 만들었습니다. 이제 그 태블릿에서 이 화면을 열고 '이 기기 등록'을 누르세요"));
}

/** 등록된 얼굴 지우기(대표만, 동의는 작업자 본인 것이라 그대로) */
export async function clearFaceAction(form: FormData) {
  const user = await requireUser();
  try {
    await clearFaceBy(await getDb(), user, s(form, "id"));
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "등록된 얼굴을 지웠습니다. 그 작업자는 다시 등록하기 전까지 PIN 으로 확인합니다"));
}

/** 관제 권한 확인(대표 2026-12-14): 회사·작업자 관제 계정마다 '내 정보'만 읽음. 관제는 안 바뀜 */
export async function checkRscRightsAction() {
  const user = await requireUser();
  let to: string;
  try {
    const { rscCheckRights } = await import("@/modules/partner/rsc-service");
    const r = await rscCheckRights(await getDb(), user);
    to = noticeUrl(BACK, `관제 계정 ${r.rows.length}개의 권한을 읽었습니다(관제는 바뀌지 않음)`) + "#rsc-rights";
  } catch (e) {
    to = errorUrl(BACK, userMessage(e));
  }
  redirect(to);
}
