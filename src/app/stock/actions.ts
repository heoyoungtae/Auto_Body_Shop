"use server";
import { guardEdit, withLock } from "@/modules/platform/fresh";
import { stockItem } from "@/db/schema";
// 재고(STD-07 7절) 화면의 서버 동작
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { createSupplier } from "@/modules/purchase/supplier";
import { addItemDoc, discardLot, orderLowStock, recordCount, resumeItem, retireItemDoc, saveItem, setTrackMode, stopItem, useStock, type ItemInput } from "@/modules/purchase/stock";
import { UserError } from "@/modules/platform/errors";
import { autoLinkOpenOrders, carOfRo, isPartSource, linkPastLines, quickPart, removeFit, saveFit, SOURCE_PART_CODE } from "@/modules/purchase/car-part";
import { isVatMode } from "@/modules/purchase/rules";
import { can } from "@/modules/auth/permissions";
import { eq } from "drizzle-orm";
import { commitQuote, discardQuote, readQuote, setQuoteSupplier, type CommitRow } from "@/modules/purchase/quote-import";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";
import { josa } from "@/modules/platform/josa";

const str = (form: FormData) => (k: string) => String(form.get(k) ?? "").trim();
const num = (v: string) => {
  const d = v.replace(/[^\d]/g, "");
  return d ? Number(d) : NaN;
};

function itemInput(form: FormData): ItemInput {
  const s = str(form);
  return {
    name: s("name"),
    kind: s("kind"),
    spec: s("spec"),
    unit: s("unit"),
    location: s("location"),
    safetyQty: num(s("safetyQty")) || 0,
    unitWon: num(s("unitWon")) || 0,
    vatMode: s("vatMode") || "excluded",
    packAmount: s("packAmount") ? num(s("packAmount")) : null,
    packUnit: s("packUnit"),
    expCategory: s("expCategory"),
    chemicalId: s("chemicalId"),
    expiryTracked: s("expiryTracked") === "1",
    supplierId: s("supplierId"),
    openingQty: num(s("openingQty")) || 0,
    openingExpiresOn: s("openingExpiresOn"),
    trackMode: s("trackMode") || undefined,
    buyUnit: s("buyUnit"),
    buyQty: s("buyUnit") && s("buyQty") ? num(s("buyQty")) : null,
    partNo: s("partNo"),
    source: s("source"),
    fitScope: s("fitScope"),
  };
}

export async function saveItemAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const id = s("id") || null;
  let newId = "";
  try {
    newId = await guardEdit(await getDb(), user, form, (db) => saveItem(db, user, id, itemInput(form)));
  } catch (e) {
    redirect(errorUrl(id ? `/stock/${id}` : "/stock/new", userMessage(e)));
  }
  redirect(noticeUrl(`/stock/${newId}`, id ? "품목을 고쳤습니다" : "재고 품목을 등록했습니다"));
}

export async function stockAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const id = s("id");
  const back = s("back") || `/stock/${id}`;
  let msg = "저장했습니다";
  let to = back;
  try {
    const root = await getDb();
    // 같은 전표는 한 번에 한 사람씩(동시에 눌러도 한 번만 처리)
    await withLock(root, stockItem, id, async (db) => {
      const intent = s("intent");
      if (intent === "use") {
        const r = await useStock(db, user, { itemId: s("itemId"), qty: num(s("qty")), repairOrderId: s("repairOrderId") || null, note: s("useNote") });
        msg = `사용을 등록했습니다. 남은 수량 ${r.left}${r.low ? " — 안전 재고 아래라 공장장에게 알렸습니다" : ""}`;
      } else if (intent === "discard") {
        await discardLot(db, user, s("lotId"), s("discardNote"));
        msg = "폐기 처리했습니다. 지정 폐기물로 보관하세요(STD-10)";
      } else if (intent === "stop") {
        const r = await stopItem(db, user, id, { reason: s("stopReason"), note: s("stopNote"), replacedById: s("replacedById") });
        msg = r === "stopped" ? "사용 중지했습니다. 재고 목록의 '사용 중지'에서 볼 수 있습니다" : "소진 후 중지로 바꿨습니다. 새 발주는 막고, 남은 것을 다 쓰면 저절로 사용 중지됩니다";
      } else if (intent === "fit-add") {
        const n = (k: string) => (s(k) ? num(s(k)) || null : null);
        await saveFit(db, user, id, { maker: s("fitMaker"), model: s("fitModel"), generation: s("fitGeneration"), yearFrom: n("fitYearFrom"), yearTo: n("fitYearTo"), position: s("fitPosition") });
        msg = "맞는 차종을 더했습니다";
      } else if (intent === "fit-remove") {
        await removeFit(db, user, s("fitId"));
        msg = "맞는 차종을 뺐습니다";
      } else if (intent === "resume") {
        await resumeItem(db, user, id);
        msg = "다시 쓰는 품목으로 되돌렸습니다";
      } else if (intent === "doc") {
        const f = form.get("docFile");
        await addItemDoc(
          db,
          user,
          id,
          { kind: s("docKind"), title: s("docTitle"), issuer: s("issuer"), issuedOn: s("issuedOn"), expiresOn: s("docExpiresOn"), result: s("result"), lot: s("docLot"), note: s("docNote"), replaceId: s("replaceId") || undefined },
          f instanceof File && f.size ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null,
        );
        msg = "문서를 올렸습니다";
      } else if (intent === "docRetire") {
        await retireItemDoc(db, user, s("docId"));
        msg = "문서를 지난 판으로 뺐습니다";
      } else if (intent === "orderLow") {
        const ids = await orderLowStock(db, user, form.getAll("itemIds").map(String));
        msg = `발주 요청 ${ids.length}장을 만들었습니다. 업체·단가를 확인하고 승인을 요청하세요`;
        to = ids.length === 1 ? `/purchases/${ids[0]}` : "/purchases?f=review";
      } else if (intent === "setTrack") {
        // 관리 방식 바꾸기 추천에서 고른 품목들(값: 품목id:방식)
        const picks = form.getAll("tracks").map(String);
        if (!picks.length) throw new UserError("바꿀 품목을 골라 주세요");
        for (const p of picks) {
          const [itemId, mode] = p.split(":");
          await setTrackMode(db, user, itemId, mode);
        }
        msg = `${picks.length}개 품목의 관리 방식을 바꿨습니다`;
      } else throw new UserError("알 수 없는 요청");
    });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(to, msg));
}

export async function countAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const ids = form.getAll("itemId").map(String);
  let msg = "";
  try {
    const r = await recordCount(await getDb(), user, {
      kind: s("kind"),
      lines: ids.filter((i) => s(`actual_${i}`) !== "").map((itemId) => ({ itemId, actual: num(s(`actual_${itemId}`)) })),
      note: s("countNote"),
    });
    msg = r.over ? `차이 ${r.pct}%로 기준을 넘어 부적합 ${r.nc?.docNo}${josa(r.nc?.docNo, "을")} 발행했습니다. 장부를 실물에 맞췄습니다` : `실사를 저장하고 장부를 실물에 맞췄습니다(차이 ${r.pct}%)`;
  } catch (e) {
    redirect(errorUrl(`/stock/count?kind=${s("kind")}`, userMessage(e)));
  }
  redirect(noticeUrl("/stock", msg));
}

/** 품목 등록 중 새 업체 간이 등록(후보). 화면을 떠나지 않도록 결과를 돌려준다. 계좌는 받지 않는다 */
export async function quickSupplierAction(form: FormData): Promise<{ ok: true; id: string; name: string } | { ok: false; error: string }> {
  const user = await requireUser();
  const s = str(form);
  try {
    const name = s("name");
    const id = await createSupplier(await getDb(), user, {
      name,
      bizNo: s("bizNo"),
      kinds: form.getAll("kinds").map(String),
      items: s("items"),
      contactName: s("contactName"),
      phone: s("phone"),
      email: "",
      leadDays: null,
      returnTerms: "",
      docs: [],
      note: "재고 품목 등록 중 간이 등록",
      payTerm: s("payTerm") || undefined,
      payDay: s("payDay") ? num(s("payDay")) : null,
    });
    return { ok: true, id, name };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

/**
 * 새 품목 등록 하나(대표 2026-12-08: 견적·발주·품목 등록이 같은 칸·같은 확인). 발주서 '+ 새 품목 등록' 창에서 부른다.
 * 같은 품번(4자 이상)이나 같은 이름의 품목이 있으면 새로 만들지 않고 그 품목을 돌려준다(existed)
 */
export async function quickItemAction(form: FormData): Promise<
  | { ok: true; existed: boolean; item: { id: string; name: string; partNo: string | null; spec: string | null; unit: string; unitWon: number; partCode: string | null; kind: string } }
  | { ok: false; error: string }
> {
  const user = await requireUser();
  const s = str(form);
  try {
    if (!can(user, "purchase.order") && !can(user, "stock.manage")) throw new UserError("품목 등록은 공장장·대표가 합니다");
    const kind = s("kind");
    if (!["car_part", "part", "paint", "consumable"].includes(kind)) throw new UserError("구분을 골라 주세요");
    if (!s("name")) throw new UserError("이름을 적어 주세요");
    const isPart = kind === "car_part" || kind === "part";
    if (isPart && !isPartSource(s("source"))) throw new UserError("부품 코드(A·B·C·D·F)를 골라 주세요");
    const unitWon = num(s("unitWon"));
    if (!(unitWon > 0)) throw new UserError("매입가를 넣어 주세요");
    if (!isVatMode(s("vatMode"))) throw new UserError("매입가의 부가세 포함 여부를 골라 주세요");
    const db = await getDb();
    const car = kind === "car_part" && s("roId") ? await carOfRo(db, s("roId")) : null;
    const r = await quickPart(db, user.id, { name: s("name"), partNo: s("partNo") || null, spec: s("spec") || null, unit: s("unit") || null, source: isPart ? s("source") : null, unitWon, vatMode: s("vatMode"), supplierId: s("supplierId") || null, car, kind: kind === "car_part" ? undefined : (kind as "part" | "paint" | "consumable") });
    const [it] = await db.select().from(stockItem).where(eq(stockItem.id, r.id));
    return { ok: true, existed: !r.created, item: { id: it.id, name: it.name, partNo: it.partNo, spec: it.spec, unit: it.unit, unitWon: it.unitWon, partCode: it.source && isPartSource(it.source) ? SOURCE_PART_CODE[it.source] : null, kind: it.kind } };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

// ── 견적서(단가표)로 품목 일괄 등록 ──

export async function readQuoteAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const f = form.get("file");
  const file = f instanceof File && f.size > 0 ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null;
  let id = "";
  try {
    id = await readQuote(await getDb(), user, {
      supplierId: s("supplierId"),
      quotedOn: s("quotedOn"),
      validDays: s("validDays") ? num(s("validDays")) : null,
      vatMode: s("vatMode"),
      file,
      text: String(form.get("paste") ?? ""),
    });
  } catch (e) {
    redirect(errorUrl("/stock/import", userMessage(e)));
  }
  redirect(`/stock/import/${id}`);
}

export async function quoteSupplierAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const id = s("id");
  try {
    await setQuoteSupplier(await getDb(), user, id, s("supplierId"));
  } catch (e) {
    redirect(errorUrl(`/stock/import/${id}`, userMessage(e)));
  }
  redirect(noticeUrl(`/stock/import/${id}`, "업체를 바꾸고 같은 품목을 다시 찾았습니다"));
}

export async function commitQuoteAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const id = s("id");
  let msg = "";
  try {
    let rows: CommitRow[] = [];
    try {
      rows = JSON.parse(String(form.get("rows") ?? "[]"));
    } catch {
      throw new UserError("표를 읽지 못했습니다. 화면을 새로 고쳐 다시 해 주세요");
    }
    const r = await commitQuote(await getDb(), user, id, { supplierId: s("supplierId"), quotedOn: s("quotedOn"), validUntil: s("validUntil"), vatMode: s("vatMode"), rows });
    msg = `새 품목 ${r.added}개 등록, ${r.updated}개 단가 갱신, ${r.skipped}줄 건너뜀${r.rises ? ` · 10% 넘게 오른 ${r.rises}개는 대표에게 알렸습니다` : ""}`;
  } catch (e) {
    redirect(errorUrl(`/stock/import/${id}`, userMessage(e)));
  }
  redirect(noticeUrl(`/stock/import/${id}`, msg));
}

export async function discardQuoteAction(form: FormData) {
  const user = await requireUser();
  const id = str(form)("id");
  try {
    await discardQuote(await getDb(), user, id);
  } catch (e) {
    redirect(errorUrl(`/stock/import/${id}`, userMessage(e)));
  }
  redirect(noticeUrl("/stock/import", "견적서를 버렸습니다"));
}

/** 품목 연결 정리(/stock/link) */
export async function linkAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  let msg = "";
  try {
    const db = await getDb();
    if (s("intent") === "open") {
      const r = await autoLinkOpenOrders(db, user);
      msg = `발주서 ${r.orders}장에서 ${r.linked}줄을 이었습니다${r.created ? `(새로 간편 등록 ${r.created}개)` : ""}${r.left ? `. ${r.left}줄은 맞는 품목이 없어 발주서에서 고르세요` : ""}`;
    } else {
      const r = await linkPastLines(db, user, form.getAll("lineId").map(String), s("itemId") || null);
      msg = `${r.lines}줄을 품목에 이었습니다${r.prices ? `. 매입 단가 ${r.prices}건을 단가 이력에 남겼습니다` : ""}`;
    }
  } catch (e) {
    redirect(errorUrl("/stock/link", userMessage(e)));
  }
  redirect(noticeUrl("/stock/link", msg));
}

/** 업체 품명 고치기(품목 화면 업체별 단가) */
export async function saveSupNameAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const back = `/stock/${s("itemId")}`;
  let msg = "";
  try {
    const { setSupName } = await import("@/modules/purchase/bill-fill");
    const r = await setSupName(await getDb(), user, s("priceId"), s("supName"));
    msg = r.changed ? (s("supName") ? `업체 품명을 '${s("supName")}'${josa(s("supName"), "으로")} 적었습니다` : "업체 품명을 비웠습니다") : "바뀐 것이 없습니다";
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

/** 품목 나누기(품목 화면): 고른 발주 줄을 새 품목으로 */
export async function splitItemAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const back = `/stock/${s("itemId")}`;
  let to = "";
  let msg = "";
  try {
    const { splitItem } = await import("@/modules/purchase/item-split");
    const r = await splitItem(await getDb(), user, { itemId: s("itemId"), lineIds: form.getAll("lineIds").map(String), name: s("name"), partNo: s("partNo") });
    to = `/stock/${r.id}`;
    msg = r.msg;
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(to, msg));
}

/** 품목 나누기(받은 청구서 대조 화면, 페이지를 떠나지 않고 결과만) */
export async function splitItemFromBill(itemId: string, lineIds: string[], name: string, partNo: string, keepPartNo: string | null): Promise<{ ok: boolean; msg: string }> {
  const user = await requireUser();
  try {
    const { splitItem } = await import("@/modules/purchase/item-split");
    const r = await splitItem(await getDb(), user, { itemId, lineIds, name, partNo, keepPartNo });
    return { ok: true, msg: r.msg };
  } catch (e) {
    return { ok: false, msg: userMessage(e) };
  }
}
