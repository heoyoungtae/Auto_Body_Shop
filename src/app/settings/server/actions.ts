"use server";
// 설정 › 서버: 지금 새 버전 올리기(대표)
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { MODE_LABEL, requestModeChange, requestRollback, requestUpdate, serverOpsView, setAutoUpdate } from "@/modules/platform/server-ops";
import { allowIp, blockIpManually, disallowIp, noteLoginFail, setGeoBlock, unblockIp } from "@/modules/platform/security";
import { cancelVault, confirmRecovery, requestVault, revealRecovery } from "@/modules/platform/server-vault";
import { requestReboot } from "@/modules/platform/server-reboot";
import { requestStandbyPrepare, setStandbyDetect, setStandbyManagerSwitch, submitStandbyTunnelToken } from "@/modules/platform/server-standby";
import { issueDevKey, revokeDevKey } from "@/modules/platform/dev-access";
import { issueQnaKey, revokeQnaKey } from "@/modules/staff/qna";
import { UserError } from "@/modules/platform/errors";
import { errorUrl, noticeUrl, requestMeta, requireUser, userMessage } from "../../_lib/session";
import { josa } from "@/modules/platform/josa";

export async function requestUpdateAction() {
  const user = await requireUser();
  try {
    await requestUpdate(await getDb(), user);
  } catch (e) {
    redirect(errorUrl("/settings/server", userMessage(e)));
  }
  // 안내는 화면의 진행 칸('요청함'·'올리는 중'·완료)이 맡는다. 주소에 안내를 붙이면 끝난 뒤에도 남아서 붙이지 않는다(대표 2026-11-20)
  redirect("/settings/server");
}

/** 자동 올리기 켜기·끄기와 시각(대표) */
export async function setAutoUpdateAction(form: FormData) {
  const user = await requireUser();
  let msg = "";
  try {
    const a = await setAutoUpdate(await getDb(), user, { on: form.get("on") === "on", time: String(form.get("time") ?? "") });
    msg = a.on ? `저장했습니다. 매일 ${a.time}에 새 버전이 있으면 저절로 올립니다(서버가 1분 안에 받아 갑니다)` : "저장했습니다. 자동 올리기를 껐습니다. 새 버전은 '지금 새 버전 올리기'로만 올라갑니다";
  } catch (e) {
    redirect(errorUrl("/settings/server", userMessage(e)));
  }
  redirect(noticeUrl("/settings/server", msg));
}

// 공격 대책(대표 2026-11-21): 외국 접속 막기 켜기·끄기, 차단 풀기·직접 막기(대표)
export async function setGeoBlockAction(form: FormData) {
  const user = await requireUser();
  const on = form.get("geo") === "on";
  try {
    await setGeoBlock(await getDb(), user, on);
  } catch (e) {
    redirect(errorUrl("/settings/server#security", userMessage(e)));
  }
  redirect(noticeUrl("/settings/server", on ? "외국 접속 막기를 켰습니다. 국내 주소가 아니면 앱을 열 수 없습니다" : "외국 접속 막기를 껐습니다"));
}
export async function unblockIpAction(form: FormData) {
  const user = await requireUser();
  const ip = String(form.get("ip") ?? "");
  try {
    await unblockIp(await getDb(), user, ip);
  } catch (e) {
    redirect(errorUrl("/settings/server#security", userMessage(e)));
  }
  redirect(noticeUrl("/settings/server", `${ip} 차단을 풀었습니다(서버 방화벽은 1분 안에 풀림)`));
}
/** 막지 않을 주소(대표 2026-12-14): 더하면 지금 막힌 것도 함께 풀린다 */
export async function allowIpAction(form: FormData) {
  const user = await requireUser();
  const ip = String(form.get("ip") ?? "").trim();
  try {
    await allowIp(await getDb(), user, ip);
  } catch (e) {
    redirect(errorUrl("/settings/server#security", userMessage(e)));
  }
  redirect(noticeUrl("/settings/server", `${ip} 는 앞으로 자동으로 막지 않습니다(막혀 있었다면 1분 안에 풀림)`));
}
export async function disallowIpAction(form: FormData) {
  const user = await requireUser();
  const ip = String(form.get("ip") ?? "").trim();
  try {
    await disallowIp(await getDb(), user, ip);
  } catch (e) {
    redirect(errorUrl("/settings/server#security", userMessage(e)));
  }
  redirect(noticeUrl("/settings/server", `${ip} 를 막지 않을 주소에서 뺐습니다`));
}
export async function blockIpAction(form: FormData) {
  const user = await requireUser();
  const ip = String(form.get("ip") ?? "").trim();
  try {
    await blockIpManually(await getDb(), user, ip, Number(form.get("hours")) || 24);
  } catch (e) {
    redirect(errorUrl("/settings/server#security", userMessage(e)));
  }
  redirect(noticeUrl("/settings/server", `${ip} 를 막았습니다`));
}

/** 접속 방식 바꾸기(대표 2026-11-22). 서버가 몇 초 안에 받아 1~5분 걸려 바꾼다 */
export async function requestModeAction(form: FormData) {
  const user = await requireUser();
  const to = String(form.get("to") ?? "");
  try {
    await requestModeChange(await getDb(), user, to);
  } catch (e) {
    redirect(errorUrl("/settings/server#mode", userMessage(e)));
  }
  redirect(noticeUrl("/settings/server", `${MODE_LABEL[to as "direct" | "tunnel"]}${josa(MODE_LABEL[to as "direct" | "tunnel"], "으로")} 바꾸기를 요청했습니다. 1~5분 걸리고, 그동안 앱이 잠시 안 열릴 수 있습니다. 결과는 알림으로도 옵니다`));
}

/** 이전 버전으로 되돌리기(대표 2026-12-02). 앱 비밀번호를 다시 넣는다. 서버가 몇 초 안에 받아 1분 안에 바꿔 끼운다 */
export async function requestRollbackAction(form: FormData) {
  const user = await requireUser();
  try {
    await requestRollback(await getDb(), user, {
      to: String(form.get("to") ?? ""),
      password: String(form.get("appPassword") ?? ""),
      reason: String(form.get("reason") ?? ""),
      confirm: form.getAll("confirm").includes("yes"),
    });
  } catch (e) {
    redirect(errorUrl("/settings/server#rollback", userMessage(e)));
  }
  // 진행·결과는 화면의 되돌리기 칸이 보여 준다
  redirect("/settings/server#rollback");
}

// 도난 대비(대표 2026-12-10): 예약·취소·복구 열쇠 보기·적어 둠
export async function requestVaultAction(form: FormData) {
  const user = await requireUser(["owner"]);
  const db = await getDb();
  let when = "";
  try {
    const st = (await serverOpsView(db)).status;
    const r = await requestVault(db, user, st?.vault ?? null, { time: String(form.get("time") ?? ""), password: String(form.get("appPassword") ?? "") });
    when = new Date(r.runAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  } catch (e) {
    if (e instanceof UserError && /맞지 않/.test(e.message)) await noteLoginFail(db, (await requestMeta()).ip ?? null).catch(() => {});
    redirect(errorUrl("/settings/server#vault", userMessage(e)));
  }
  redirect(noticeUrl("/settings/server#vault", `도난 대비를 ${when}에 시작하도록 예약했습니다. 그때 앱이 몇 분~1시간 멈추고, 끝나면 알림이 옵니다`));
}
export async function cancelVaultAction() {
  const user = await requireUser(["owner"]);
  try {
    await cancelVault(await getDb(), user);
  } catch (e) {
    redirect(errorUrl("/settings/server#vault", userMessage(e)));
  }
  redirect(noticeUrl("/settings/server#vault", "도난 대비 예약을 취소했습니다"));
}
export async function confirmRecoveryAction() {
  const user = await requireUser(["owner"]);
  try {
    await confirmRecovery(await getDb(), user);
  } catch (e) {
    redirect(errorUrl("/settings/server#vault", userMessage(e)));
  }
  redirect(noticeUrl("/settings/server#vault", "복구 열쇠를 앱에서 지웠습니다. 적어 둔 종이는 미니 PC와 떨어진 안전한 곳에 두세요"));
}
/** 복구 열쇠 보기: 앱 비밀번호를 다시 넣으면 돌려준다(화면이 60초 뒤 가림) */
export async function revealRecoveryAction(_prev: { value?: string; error?: string; at?: number } | null, form: FormData) {
  const user = await requireUser(["owner"]);
  const db = await getDb();
  try {
    return { value: await revealRecovery(db, user, String(form.get("appPassword") ?? "")), at: Date.now() };
  } catch (e) {
    if (e instanceof UserError && /맞지 않/.test(e.message)) await noteLoginFail(db, (await requestMeta()).ip ?? null).catch(() => {});
    return { error: userMessage(e), at: Date.now() };
  }
}

// 미니 PC 다시 켜기(대표 2026-12-10)
export async function requestRebootAction(form: FormData) {
  const user = await requireUser(["owner"]);
  const db = await getDb();
  try {
    await requestReboot(db, user, String(form.get("appPassword") ?? ""));
  } catch (e) {
    if (e instanceof UserError && /맞지 않/.test(e.message)) await noteLoginFail(db, (await requestMeta()).ip ?? null).catch(() => {});
    redirect(errorUrl("/settings/server#reboot", userMessage(e)));
  }
  redirect("/settings/server#reboot");
}

// 읽기 전용 개발자 창구(대표 2026-12-19): 열쇠 발급(앱 비밀번호 다시 넣기, 열쇠는 한 번만 보임)·회수
export async function issueDevKeyAction(_prev: { token?: string; error?: string; at?: number } | null, form: FormData) {
  const user = await requireUser(["owner"]);
  const db = await getDb();
  try {
    const { token } = await issueDevKey(db, user, { label: String(form.get("label") ?? ""), days: Number(form.get("days") ?? 0), password: String(form.get("appPassword") ?? "") });
    return { token, at: Date.now() };
  } catch (e) {
    if (e instanceof UserError && /맞지 않/.test(e.message)) await noteLoginFail(db, (await requestMeta()).ip ?? null).catch(() => {});
    return { error: userMessage(e), at: Date.now() };
  }
}
export async function revokeDevKeyAction(form: FormData) {
  const user = await requireUser(["owner"]);
  try {
    await revokeDevKey(await getDb(), user, String(form.get("id") ?? ""));
  } catch (e) {
    redirect(errorUrl("/settings/server#dev", userMessage(e)));
  }
  redirect(noticeUrl("/settings/server#dev", "열쇠를 회수했습니다. 이제 그 열쇠로는 조회할 수 없습니다"));
}

// 개발자 Q&A Claude 열쇠(대표 2026-12-24 "개발자만 봐야"): 대표는 발급·회수만, 질문·답 확인은 개발자와 Claude 대화에서
export async function issueQnaKeyAction(_prev: { token?: string; error?: string; at?: number } | null, form: FormData) {
  const user = await requireUser(["owner"]);
  const db = await getDb();
  try {
    const { token } = await issueQnaKey(db, user, { label: String(form.get("label") ?? ""), days: Number(form.get("days") ?? 0), password: String(form.get("appPassword") ?? "") });
    return { token, at: Date.now() };
  } catch (e) {
    if (e instanceof UserError && /맞지 않/.test(e.message)) await noteLoginFail(db, (await requestMeta()).ip ?? null).catch(() => {});
    return { error: userMessage(e), at: Date.now() };
  }
}
export async function revokeQnaKeyAction(form: FormData) {
  const user = await requireUser(["owner"]);
  try {
    await revokeQnaKey(await getDb(), user, String(form.get("id") ?? ""));
  } catch (e) {
    redirect(errorUrl("/settings/server#qna", userMessage(e)));
  }
  redirect(noticeUrl("/settings/server#qna", "Claude 열쇠를 회수했습니다. 이제 그 열쇠로는 개발자 Q&A 질문을 읽거나 답할 수 없습니다"));
}

// 사무실 대기 서버(대표 2026-12-21): '집 서버 준비'. 미니 PC 가 5초 안에 받아 간다(데이터베이스는 멈추지 않음)
export async function requestStandbyAction() {
  const user = await requireUser(["owner"]);
  try {
    await requestStandbyPrepare(await getDb(), user);
  } catch (e) {
    redirect(errorUrl("/settings/server#standby", userMessage(e)));
  }
  redirect("/settings/server#standby");
}

// 끊김 알아채기(대표 2026-12-22): 확인 간격·끊김 판단(초). 대기 서버가 1분 안에 읽는다
export async function setStandbyDetectAction(form: FormData) {
  const user = await requireUser(["owner"]);
  try {
    await setStandbyDetect(await getDb(), user, { probeSec: Number(form.get("probeSec")), downSec: Number(form.get("downSec")) });
  } catch (e) {
    redirect(errorUrl("/settings/server#standby", userMessage(e)));
  }
  redirect(noticeUrl("/settings/server#standby", "끊김 판단을 바꿨습니다. 대기 서버가 1분 안에 따릅니다"));
}

// 공장장 전환 켜기·끄기(처음 끔)
export async function setStandbyManagerAction(form: FormData) {
  const user = await requireUser(["owner"]);
  const on = form.get("on") === "1";
  try {
    await setStandbyManagerSwitch(await getDb(), user, on);
  } catch (e) {
    redirect(errorUrl("/settings/server#standby", userMessage(e)));
  }
  redirect(noticeUrl("/settings/server#standby", on ? "공장장 전환을 켰습니다" : "공장장 전환을 껐습니다"));
}

// standby 주소 터널 토큰(앱 비밀번호 다시 넣음). 미니 PC 가 1분 안에 가져가 서버 설정에 적는다
export async function submitStandbyTunnelAction(form: FormData) {
  const user = await requireUser(["owner"]);
  const db = await getDb();
  try {
    await submitStandbyTunnelToken(db, user, String(form.get("token") ?? ""), String(form.get("appPassword") ?? ""));
  } catch (e) {
    if (e instanceof UserError && /맞지 않/.test(e.message)) await noteLoginFail(db, (await requestMeta()).ip ?? null).catch(() => {});
    redirect(errorUrl("/settings/server#standby", userMessage(e)));
  }
  redirect(noticeUrl("/settings/server#standby", "토큰을 넣었습니다. 서버가 1분 안에 가져가 저장하고, 몇 분 안에 대기 서버가 standby 주소에 붙습니다"));
}
