"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { colorFillText, importTechbayOrders, linkPortalOrder, PortalError, markPortalStep, receptionSyncText, syncTechbayReception, techbayWaitingCount, techbayRefreshStates, techbayLogin, techbayLogout, techbayRequestCode, techbaySettings, techbayMissedSettings, techbaySkipMissed, techbayWatchSettings, techbayAttachOrder } from "@/modules/partner/service";
import { recordPartnerApprovals } from "@/modules/repair/estimate-approval";
import { needsTechbayCheck } from "@/modules/partner/techbay-check";
import { syncReportNow } from "@/modules/partner/result-photos";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";
import { josa } from "@/modules/platform/josa";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
/** 돌아갈 곳(같은 앱 안 주소만) */
const backOf = (f: FormData, def: string) => {
  const b = str(f, "back");
  return b.startsWith("/") && !b.startsWith("//") ? b : def;
};

/** 테크베이 연결: 설정·인증번호 요청·로그인·끊기 */
export async function techbayAction(form: FormData) {
  const user = await requireUser();
  const back = backOf(form, "/portal-orders");
  let msg = "";
  try {
    const db = await getDb();
    switch (str(form, "intent")) {
      case "settings":
        await techbaySettings(db, user, { url: str(form, "url"), phone: str(form, "phone") });
        msg = "테크베이 연결 설정을 저장했습니다";
        break;
      case "code":
        await techbayRequestCode(db, user, str(form, "phone"));
        msg = "인증번호를 문자로 보냈습니다. 5분 안에 넣어 주세요";
        break;
      case "login":
        await techbayLogin(db, user, str(form, "code"));
        msg = "테크베이에 연결했습니다";
        break;
      case "watch":
        await techbayWatchSettings(db, user, { on: str(form, "on") === "1", roles: form.getAll("roles").map(String), from: str(form, "from"), to: str(form, "to"), every: str(form, "every") === "" ? undefined : Number(str(form, "every")), stateEvery: str(form, "stateEvery") === "" ? undefined : Number(str(form, "stateEvery")) });
        msg = str(form, "on") === "1" ? "상품화 접수 감시를 켰습니다" : "상품화 접수 감시를 껐습니다";
        break;
      case "missed":
        await techbayMissedSettings(db, user, { since: str(form, "since"), unskip: str(form, "unskip") === "1" });
        msg = str(form, "unskip") === "1" ? "빼 둔 입고완료 건을 다시 보이게 했습니다" : "놓친 건 기준일을 저장했습니다";
        break;
      case "logout":
        await techbayLogout(db, user);
        msg = "테크베이 연결을 끊었습니다";
        break;
      default:
        throw new Error("알 수 없는 동작입니다");
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

/** 고른 테크베이 주문을 업체 고객 앞 상담으로: A 상품화접수(입고 전)·B 놓친 건(이미 입고완료). intent=skip 이면 고른 놓친 건을 목록에서 뺀다 */
export async function importAction(form: FormData) {
  const user = await requireUser();
  const customerId = str(form, "customerId");
  // 목록에서 보낸 자리(단계 목록)로 돌아간다. 예전 폼은 back 이 없다
  const given = str(form, "back");
  const base = given.startsWith("/portal-orders") ? given : `/portal-orders?customer=${customerId}`;
  const back = base;
  let msg = "";
  let to = base;
  try {
    const db = await getDb();
    const missed = form.getAll("missed").map(String).filter(Boolean);
    const one = str(form, "one");
    const attach = str(form, "attach");
    if (attach) {
      // 손으로 만든 상담을 상품화 주문과 잇기(대표 2026-12-07 점검 12번)
      const [consultId, hashId] = attach.split(":");
      const r = await techbayAttachOrder(db, user, consultId, hashId);
      msg = `상담 ${r.docNo}${josa(r.docNo, "을")} 상품화 주문과 이었습니다${r.ro ? (r.source === "requested" ? ". 이미 입고한 차라 입고완료 목록에서 '상품화 앱에 입고완료 보내기'를 누르세요" : "") : ". 작업 내용을 확인하고 '입고'를 누르세요"}`;
      to = r.ro ? `/portal-orders?customer=${customerId}&tab=in` : `/consults/${consultId}`;
    } else if (one) {
      // 대표 2026-12-07 '입고할 차만 골라 읽기': 그 차만 상담으로 읽고 작업 내용 확인으로(확인을 마치면 입고·상품화 앱 입고완료)
      // 누르는 순간 그 주문을 테크베이에서 다시 읽는다(최종본, 대표 2026-12-07). 그 사이 상품화 앱에서 먼저 입고완료됐으면 입고완료 목록에서 읽는다
      let [m] = await importTechbayOrders(db, user, customerId, [one], undefined, new Date(), "requested");
      if (!m) [m] = await importTechbayOrders(db, user, customerId, [one], undefined, new Date(), "reception_completed");
      if (!m) throw new PortalError("그 주문을 읽지 못했습니다(이미 불러왔거나 차량번호가 없음)");
      msg = `${m.plateNo} 주문을 상담 ${m.docNo}${josa(m.docNo, "으로")} 읽었습니다${m.moved ? " · 다른 고객의 차를 이 업체로 옮김" : ""}${colorFillText([m])}. 작업 내용을 확인하고 '입고'를 누르세요`;
      to = (await needsTechbayCheck(db, m.consultId)) ? `/consults/${m.consultId}/techbay-check` : `/consults/${m.consultId}`;
    } else if (str(form, "intent") === "skip") {
      const n = await techbaySkipMissed(db, user, missed);
      msg = `입고완료 건 ${n}건을 목록에서 뺐습니다(불러오지 않음). 되살리려면 설정 › 테크베이 › 상품화 접수 감시`;
      to = back;
    } else {
      const order = form.getAll("order").map(String).filter(Boolean);
      if (!order.length && !missed.length) throw new PortalError("불러올 주문을 하나 이상 골라 주세요");
      const made = [
        ...(order.length ? await importTechbayOrders(db, user, customerId, order, undefined, new Date(), "requested") : []),
        ...(missed.length ? await importTechbayOrders(db, user, customerId, missed, undefined, new Date(), "reception_completed") : []),
      ];
      const moved = made.filter((m) => m.moved).length;
      msg = made.length
        ? `주문 ${made.length}건을 상담으로 만들었습니다(${made.map((m) => `${m.docNo} ${m.plateNo}`).join(", ")})${moved ? ` · 다른 고객의 차 ${moved}대를 이 업체로 옮김` : ""}${colorFillText(made)}. 차가 들어오면 상담에서 '입고 시작'을 누르세요${order.length ? "(상품화접수 건은 테크베이 상품화 앱에도 입고완료가 자동으로 갑니다)" : ""}`
        : "불러올 주문이 없습니다(이미 불러왔거나 차량번호가 없음)";
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(to, msg));
}

/** 그쪽 앱 주문번호 잇기, 진행 상태 '등록함' */
export async function portalStepAction(form: FormData) {
  const user = await requireUser();
  const back = backOf(form, "/portal-orders");
  let msg = "";
  try {
    const db = await getDb();
    if (str(form, "intent") === "sync") {
      if (!can(user, "portal.order")) throw new PortalError("업체 주문 앱은 대표·공장장·상담원이 씁니다");
      const r = await syncTechbayReception(db, user, { orderId: str(form, "orderId") });
      if (!r) throw new PortalError("보낼 것이 없습니다(이미 입고 등록했거나 상품화접수로 불러온 주문이 아닙니다)");
      if (!r.ok) throw new PortalError(r.message);
      msg = receptionSyncText(r).replace(/^ · /, "");
    } else if (str(form, "intent") === "link") {
      await linkPortalOrder(db, user, str(form, "consultationId"), str(form, "extNo"));
      msg = "그쪽 앱 주문번호를 이었습니다";
    } else {
      await markPortalStep(db, user, str(form, "orderId"), str(form, "step"), str(form, "note"));
      msg = "그쪽 앱에 등록했다고 적었습니다";
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

/** 업체 담당자 승인 여러 대 한 번에(간소화 simple.partner_approve, 대표 2026-12-03) */
export async function partnerApproveAction(form: FormData) {
  const user = await requireUser();
  const back = `${backOf(form, "/portal-orders")}#partner-approve`;
  let msg = "";
  try {
    const r = await recordPartnerApprovals(await getDb(), user, form.getAll("est").map(String), { name: str(form, "approverName"), channel: str(form, "channel"), note: str(form, "partnerNote") });
    const won = r.done.reduce((a, d) => a + d.total, 0);
    msg = [
      r.done.length ? `${r.done.length}대 승인을 기록했습니다(${r.done.map((d) => d.docNo).join(", ")}, 승인 금액 ${won.toLocaleString("ko-KR")}원)${r.done.some((d) => d.workOrder) ? ". 작업 지시서를 바로 만들었습니다" : ""}` : "",
      r.failed.length ? `기록하지 못한 견적: ${r.failed.map((f) => `${f.docNo}(${f.why})`).join(", ")}` : "",
    ]
      .filter(Boolean)
      .join(" / ");
    if (!r.done.length) throw new PortalError(msg);
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

/** 화면에 머무는 동안 건수 새로 읽기(읽기만) */
export async function waitingCountAction() {
  const user = await requireUser();
  try {
    return await techbayWaitingCount(await getDb(), user);
  } catch {
    return null;
  }
}

/** 불러온 주문의 상품화 앱 상태 다시 읽기(들어올 때·갱신 단추). 읽기만 한다 */
export async function refreshStatesAction(force = false) {
  const user = await requireUser();
  if (!can(user, "portal.order")) return null;
  try {
    // 들어올 때 저절로는 몇 분에 한 번만, ↻ 를 누르면 바로(대표 2026-12-07 점검 4번)
    return await techbayRefreshStates(await getDb(), user, undefined, new Date(), force === true);
  } catch {
    return null;
  }
}

/** 결과보고서 창을 열 때 그 주문 하나만 상품화 앱과 바로 맞춘다(대표 2026-12-11). 바뀐 게 있으면 화면이 새로 고친다 */
export async function syncReportAction(orderId: string) {
  const user = await requireUser();
  if (!can(user, "portal.order")) return { changed: false };
  try {
    return await syncReportNow(await getDb(), { poId: orderId });
  } catch {
    return { changed: false };
  }
}
