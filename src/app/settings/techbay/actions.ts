"use server";
// 설정 › 테크베이 › 기본 규칙 고치기·되돌리기(대표 결정 2026-12-03)
import { redirect } from "next/navigation";
import { connBack } from "../connections/back";
import { getDb } from "@/db/runtime";
import { addSmallPart, resetRules, restoreRules, saveRuleRow } from "@/modules/partner/techbay-check";
import { changePolicy, loadPolicy } from "@/modules/platform/policy";
import { rscFollowRestore, rscFollowSettings } from "@/modules/partner/rsc-follow";
import { rscFillSettings, rscSettings, rscSheetSettings, rscTest } from "@/modules/partner/rsc-service";
import { seoulDate } from "@/modules/platform/time";
import { LINK_KEY, saveLinkOpts } from "@/modules/repair/item-link-store";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { errorUrl, noticeUrl, requireOwner, requireUser, userMessage } from "../../_lib/session";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const BASE = "/settings/techbay?tab=words";

/** 한 줄: 저장(save)·시험만(try)·원래대로(reset) */
export async function ruleRowAction(form: FormData) {
  const user = await requireUser();
  const key = str(form, "key");
  const keep = form.getAll("keep").map(String);
  const all = form.getAll("all").map(String);
  const remove = all.filter((w) => !keep.includes(w));
  const add = str(form, "add");
  const intent = str(form, "intent");
  if (intent === "try") {
    const q = new URLSearchParams({ tab: "words", edit: key, draft: JSON.stringify({ remove, add }), try: str(form, "try") });
    redirect(`/settings/techbay?${q}#rule-${key}`);
  }
  let msg = "";
  try {
    const db = await getDb();
    if (intent === "reset") {
      await resetRules(db, user, { key });
      msg = "그 줄을 원래대로 되돌렸습니다";
    } else {
      await saveRuleRow(db, user, key, { remove, add });
      msg = "기본 규칙을 바꿨습니다. 앞으로 확인하는 테크베이 주문부터 이 규칙으로 읽습니다(이미 확인한 주문은 그대로)";
    }
  } catch (e) {
    redirect(errorUrl(`${BASE}&edit=${encodeURIComponent(key)}#rule-${key}`, userMessage(e)));
  }
  redirect(noticeUrl(`${BASE}#rule-${key}`, msg));
}

/** 작은 부품 새로 더하기(이름·낱말·붙일 부위, 견적은 몰딩 공임) */
export async function addSmallPartAction(form: FormData) {
  const user = await requireUser();
  const name = str(form, "name");
  let msg = "";
  try {
    const db = await getDb();
    const r = await addSmallPart(db, user, { name, words: str(form, "words"), home: str(form, "home"), molding: form.get("molding") === "1" });
    msg =
      r.molding === "added"
        ? "작은 부품을 더했습니다. 견적 기준 › 계산 비율 '몰딩 낱말'에도 이름을 더해 견적은 그 부품만(부품 + 탈부착) 잡습니다"
        : r.molding === "owner"
          ? "작은 부품을 더했습니다. 견적에서 작은 부품으로 계산하려면 대표가 견적 기준 › 계산 비율 '몰딩 낱말'에 이름을 더해야 합니다(대표에게 알림)"
          : "작은 부품을 더했습니다. 앞으로 확인하는 테크베이 주문부터 이 부품으로 읽습니다";
  } catch (e) {
    redirect(errorUrl(`${BASE}#small-add`, userMessage(e)));
  }
  redirect(noticeUrl(`${BASE}#rule-sub:${encodeURIComponent(name)}`, msg));
}

/** 묶음·전체 원래대로, 이력으로 되돌리기 */
export async function rulesResetAction(form: FormData) {
  const user = await requireUser();
  let msg = "";
  try {
    const db = await getDb();
    const at = str(form, "at");
    const group = str(form, "group");
    if (at) {
      await restoreRules(db, user, at);
      msg = "그때 상태로 되돌렸습니다";
    } else {
      await resetRules(db, user, group ? { group } : {});
      msg = group ? `'${group}' 묶음을 원래대로 되돌렸습니다` : "모든 기본 규칙을 원래대로 되돌렸습니다";
    }
  } catch (e) {
    redirect(errorUrl(BASE, userMessage(e)));
  }
  redirect(noticeUrl(BASE, msg));
}

/** 시험해 보기(저장하지 않음) */
export async function ruleTryAction(form: FormData) {
  await requireUser();
  const q = new URLSearchParams({ tab: "words", try: str(form, "try") });
  redirect(`/settings/techbay?${q}#rule-try`);
}

/** 외장 색 → 차량 색상 코드 켜고 끄기(정책값 intake.techbay_color, 대표 결정 2026-12-04) */
export async function techbayColorAction(form: FormData) {
  const user = await requireOwner();
  const on = str(form, "on") === "1";
  const back = "/settings/techbay";
  let msg = "";
  try {
    const db = await getDb();
    const today = seoulDate();
    if ((await loadPolicy(db, today))["intake.techbay_color"] === (on ? 1 : 0)) msg = "이미 그 값입니다";
    else {
      await changePolicy(db, user.id, { key: "intake.techbay_color", value: on ? 1 : 0, effectiveFrom: today, reason: `설정 › 테크베이에서 ${on ? "켬" : "끔"}: 외장 색을 차량 색상 코드에 넣기` }, today);
      msg = on ? "켰습니다. 앞으로 불러오는 주문의 외장 색상 코드를 차량 정보에 넣습니다" : "껐습니다. 외장 색은 상담 '기타 요구' 글에만 남습니다";
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

/** 상품화 차량 정보 → 차량 정보 빈 칸 켜고 끄기(정책값 intake.techbay_carinfo, 대표 2026-12-15) */
export async function techbayCarInfoAction(form: FormData) {
  const user = await requireOwner();
  const on = str(form, "on") === "1";
  const back = "/settings/techbay";
  let msg = "";
  try {
    const db = await getDb();
    const today = seoulDate();
    if ((await loadPolicy(db, today))["intake.techbay_carinfo"] === (on ? 1 : 0)) msg = "이미 그 값입니다";
    else {
      await changePolicy(db, user.id, { key: "intake.techbay_carinfo", value: on ? 1 : 0, effectiveFrom: today, reason: `설정 › 테크베이에서 ${on ? "켬" : "끔"}: 상품화 차량 정보를 차량 정보 빈 칸에 넣기` }, today);
      msg = on ? "켰습니다. 상품화 차량 정보를 차량 정보 빈 칸에 넣고, 지난 차도 조금씩 채웁니다" : "껐습니다. 상품화 차량 정보를 더 넣지 않습니다";
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

/** 관제시스템 로그인 정보 저장·지우기·연결 시험, 현황표에 싣는 기준(대표만, 2026-12-04) */
export async function rscAction(form: FormData) {
  const user = await requireOwner();
  const intent = str(form, "intent");
  const back = connBack(form, "/settings/techbay?tab=rsc");
  let msg = "";
  try {
    const db = await getDb();
    if (intent === "test") msg = await rscTest(db, user);
    else if (intent === "clear") {
      await rscSettings(db, user, { url: "", vendorId: "", username: "", password: "", clear: true });
      msg = "관제 로그인 정보를 지웠습니다. 현황표는 이 앱 공정으로만 뽑힙니다";
    } else if (intent === "fill") {
      const items = form.getAll("items").map(String);
      const pick = (k: string) => items.includes(k);
      await rscFillSettings(db, user, { on: str(form, "on") !== "0", color: pick("color"), paint: pick("paint"), origin: pick("origin"), year: pick("year"), model: pick("model"), extras: pick("extras"), due: pick("due"), hours: Number(str(form, "hours")) });
      msg = "관제 차량 정보 채우기 설정을 저장했습니다";
    } else if (intent === "restore") {
      msg = await rscFollowRestore(db, user);
    } else if (intent === "follow") {
      // 대응표: map:<관제 작업 이름> 에 고른 우리 공정. 새 관제 작업 이름은 newTask(공정은 newProcs)
      const map: Record<string, string[]> = {};
      for (const t of form.getAll("tasks").map(String)) map[t] = form.getAll(`map:${t}`).map(String);
      const nt = str(form, "newTask");
      if (nt) map[nt] = form.getAll("newProcs").map(String);
      for (const d of form.getAll("drop").map(String)) delete map[d];
      const names: Record<string, string> = {};
      for (const w of form.getAll("workers").map(String)) {
        const v = str(form, `name:${w}`);
        if (v) names[w] = v;
      }
      await rscFollowSettings(db, user, { on: str(form, "on") !== "0", photos: str(form, "photos") !== "0", photoEdge: Number(str(form, "photoEdge")), photoKeepMonths: Number(str(form, "photoKeepMonths")), photoMargin: Number(str(form, "photoMargin") || 15), photoBurst: Number(str(form, "photoBurst") || 3), photoBefore: Number(str(form, "photoBefore") || 0), photoAfter: Number(str(form, "photoAfter") || 0), fallbackHours: Number(str(form, "fallbackHours")), map, names, appBasis: str(form, "appBasis") !== "0", fillDone: str(form, "fillDone") !== "0", skipAuto: str(form, "skipAuto") !== "0", fixAhead: str(form, "fixAhead") === "1", fixTo: form.getAll("fixTo").map(String) });
      msg = "관제 따라 공정 진행 기준을 저장했습니다. 다음 읽기부터 이 기준을 씁니다(이미 끝낸 공정은 그대로)";
    } else if (intent === "sheet") {
      await rscSheetSettings(db, user, { rsc: str(form, "rsc") !== "0", rscOnly: str(form, "rscOnly") !== "0", memo: str(form, "memo") !== "0", live: Number(str(form, "live")), batch: str(form, "batch") !== "0", paintMin: Number(str(form, "paintMin")), catchAll: str(form, "catchAll"), partWords: str(form, "partWords") });
      msg = "현황표 기준을 저장했습니다";
    } else {
      await rscSettings(db, user, { url: str(form, "url"), vendorId: str(form, "vendorId"), username: str(form, "username"), password: String(form.get("password") ?? "") });
      msg = "저장했습니다. '연결 시험'으로 확인해 보세요";
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

/** 요청 항목 번호 잇기 점검 알림 켬·끔(대표 2026-12-06, 대표만) */
export async function techbayLinkAction(form: FormData) {
  const user = await requireOwner();
  const back = "/settings/techbay?tab=link";
  try {
    const db = await getDb();
    const on = form.getAll("on").map(String);
    const o = { diag: on.includes("diag"), estimate: on.includes("estimate"), release: on.includes("release"), rematch: on.includes("rematch"), block: on.includes("block"), small: String(form.get("small") ?? ""), panel: String(form.get("panel") ?? "") };
    await saveLinkOpts(db, user.id, o);
    await writeAudit(db, { actorId: user.id, action: "techbay.link", entityType: "app_config", entityId: LINK_KEY, after: o });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, "요청 항목 점검 알림을 저장했습니다"));
}

/** 재접수·보증 기준(대표 2026-12-07): 알림 켬·재접수 낱말·흠 종류. 공장장·대표 */
export async function reworkConfigAction(form: FormData) {
  const user = await requireUser();
  const back = "/settings/techbay?tab=rework";
  try {
    const { saveReworkConfig } = await import("@/modules/repair/rework-store");
    const { defectWordsFrom, wordsFrom } = await import("@/modules/repair/rework-rules");
    await saveReworkConfig(await getDb(), user, { on: form.getAll("on").map(String).includes("on"), words: wordsFrom(str(form, "words")), defects: wordsFrom(str(form, "defects")), defectWords: defectWordsFrom(str(form, "defectWords")), nc: form.getAll("nc").map(String).includes("nc"), ncMemo: form.getAll("nc").map(String).includes("ncMemo"), ncDueDays: Number(str(form, "ncDueDays")) });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, "재접수·보증 기준을 저장했습니다"));
}

/** 지난 재접수 불량 건에 부적합 대책 보고서 소급 만들기(공장장·대표, 대표 2026-12-15 "기존 건도 소급해서") */
export async function reworkNcSweepAction() {
  const user = await requireUser();
  const back = "/settings/techbay?tab=rework";
  let msg = "";
  try {
    const { can } = await import("@/modules/auth/permissions");
    if (!can(user, "diag.confirm")) throw new UserError("공장장·대표가 합니다");
    const { reworkNcSweep } = await import("@/modules/quality/nc-rework");
    const r = await reworkNcSweep(await getDb());
    msg = r.made ? `부적합 대책 보고서 ${r.made}장을 만들었습니다: ${r.docNos.join(", ")}` : "새로 만들 보고서가 없습니다(모두 이미 있음)";
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

/** 테크베이 연결 점검: 지금 점검(대표·공장장·상담원)·매일 점검 시각(대표) — 대표 2026-12-07 */
export async function healthAction(form: FormData) {
  const user = await requireUser();
  const back = "/settings/techbay";
  let msg = "";
  try {
    const db = await getDb();
    const { healthCheckNow, healthSettings, levelOf } = await import("@/modules/partner/sync-health");
    if (str(form, "intent") === "at") {
      await healthSettings(db, user, str(form, "at"));
      msg = str(form, "at") ? `매일 ${str(form, "at")}에 점검합니다(영업일)` : "매일 점검을 껐습니다";
    } else {
      const h = await healthCheckNow(db, user);
      const lv = levelOf(h.rows);
      msg = lv === "ok" ? "점검 끝: 모두 초록입니다" : lv === "warn" ? "점검 끝: 노랑(살펴볼 것)이 있습니다" : "점검 끝: 빨강(멈춤)이 있습니다. 아래 까닭과 ? 도움말 '막혔을 때'를 보세요";
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

/** 단톡방 올리기 알림(대표 2026-12-09, 대표만) */
export async function shareConfigAction(form: FormData) {
  const user = await requireUser();
  const back = "/settings/techbay?tab=share";
  try {
    const { saveShareConfig } = await import("@/modules/money/share");
    const on = (k: string) => form.getAll(k).map(String).includes("on");
    await saveShareConfig(await getDb(), user, {
      tradeOn: on("tradeOn"),
      tradeAt: str(form, "tradeAt"),
      billOn: on("billOn"),
      billAt: str(form, "billAt"),
      roles: form.getAll("roles").map(String) as never,
      days: Number(str(form, "days")),
    });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, "단톡방 올리기 알림을 저장했습니다"));
}

/** 동기화 시간(대표 2026-12-11, 대표만) */
export async function syncAction(form: FormData) {
  const user = await requireOwner();
  const back = "/settings/techbay?tab=sync";
  try {
    const { saveSync } = await import("@/modules/partner/sync-timing");
    const pace = (k: string) => ({ work: Number(str(form, `${k}.work`)), off: Number(str(form, `${k}.off`)) });
    await saveSync(await getDb(), user, { from: str(form, "from"), to: str(form, "to"), spState: pace("spState"), spDetail: pace("spDetail"), rsc: pace("rsc"), spNew: pace("spNew"), rscFill: pace("rscFill"), floor: pace("floor"), batch: Number(str(form, "batch")), slow: str(form, "slow") !== "0", again: Number(str(form, "again")), fast: { rsc: Number(str(form, "fast.rsc")), sp: Number(str(form, "fast.sp")), hour: Number(str(form, "fast.hour")) } });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, "동기화 시간을 저장했습니다. 다음 읽기부터 이 간격을 씁니다"));
}

/** 주소(대표 2026-12-12): 지금 진단(대표·공장장·상담원)·후보로 바꾸기·주소/경로/자동 대처 기준 저장(대표) */
export async function endpointAction(form: FormData) {
  const user = await requireUser();
  const back = "/settings/techbay";
  let msg = "";
  try {
    const db = await getDb();
    const g = await import("@/modules/partner/endpoint-guard");
    const { PATHS } = await import("@/modules/partner/endpoints");
    const intent = str(form, "intent");
    if (intent === "check") {
      const r = await g.endpointDiagnoseNow(db, user);
      msg = `진단 끝: 상품화 앱 ${r.tb.verdict} / 관제 ${r.rsc.verdict}`;
    } else if (intent === "use") {
      const sys = str(form, "sys") === "rsc" ? "rsc" : "tb";
      msg = `바꿨습니다: ${await g.endpointUseCandidate(db, user, sys)}`;
    } else {
      const paths = (sys: "tb" | "rsc") => Object.fromEntries(Object.keys(PATHS[sys]).map((k) => [k, str(form, `${sys}.${k}`)]));
      await g.endpointSave(db, user, {
        tbApi: str(form, "tbApi"),
        tbPaths: paths("tb"),
        rscPaths: paths("rsc"),
        on: form.getAll("on").map(String).includes("on"),
        allow: str(form, "allow"),
        perDay: Number(str(form, "perDay")),
        rollbackMin: Number(str(form, "rollbackMin")),
        scanHours: Number(str(form, "scanHours")),
      });
      msg = "주소 설정을 저장했습니다";
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

/** 로그인 만료 대비(대표 2026-12-15) */
export async function loginExpiryAction(form: FormData) {
  const user = await requireUser();
  const back = "/settings/techbay?tab=connect";
  try {
    const { saveLoginExpiry } = await import("@/modules/partner/login-expiry");
    await saveLoginExpiry(await getDb(), user, {
      spDays: Number(str(form, "spDays")),
      spAt: str(form, "spAt"),
      spTo: form.getAll("spTo").map(String) as ("owner" | "plant_manager" | "advisor")[],
      rscOn: form.get("rscOn") === "1",
      rscDays: Number(str(form, "rscDays")),
      rscAt: str(form, "rscAt"),
      rscTokenDays: Number(str(form, "rscTokenDays")),
    });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, "로그인 만료 대비를 저장했습니다"));
}
