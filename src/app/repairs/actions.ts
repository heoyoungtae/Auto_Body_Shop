"use server";
import { rolesFor } from "@/modules/auth/permissions";
import { circled } from "@/modules/repair/damage-text";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { addDamagePhoto, addPhoto, confirmDiagnosis, removeDamagePhoto, removeDamage, removePhoto, reopenDiagnosis, reopenIntake, saveDamage, settleTechbayGap, saveIntake, signIntake, startRepair, TechbayCheckNeeded, type DamageInput, type IntakeInput } from "@/modules/repair/service";
import { parseCells } from "@/modules/repair/body-map";
import { relinkDamage, removeEmptyDamage } from "@/modules/repair/damage-relink";
import { addDamageForLine, addNewPartLine, lineToPart, createEstimate, setSheetGrade, issueEstimate, moveLineDamage, moveLineOrder, removeLine, rerateEstimate, reviewEstimate, reviseEstimate, discardRevision, saveEstimateHeader, saveLine, submitEstimate, syncEstimateWithDiagnosis } from "@/modules/repair/estimate";
import { clearAosEstimate, importAosEstimate, uploadAosEstimate } from "@/modules/repair/aos-estimate";
import { approveInStore, recordInsurerApproval, sendApprovalLink, partnerApproveOn, recordPartnerApproval } from "@/modules/repair/estimate-approval";
import { ROLE_LABEL } from "@/modules/auth/roles";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";
import { UserError } from "@/modules/platform/errors";
import { guardEdit, withLock } from "@/modules/platform/fresh";
import { customer, estimate, repairOrder } from "@/db/schema";
import { eq } from "drizzle-orm";
import { loadPolicy } from "@/modules/platform/policy";
import { receptionSyncText, refreshTechbayOrder, refreshText, syncTechbayReception } from "@/modules/partner/service";
import { seoulDate } from "@/modules/platform/time";
import { continueTechbayFast, fastText } from "@/modules/repair/techbay-fast";
import { josa } from "@/modules/platform/josa";
import { orderGapOf } from "@/modules/purchase/order-match";
import { syncOrdersToEstimate } from "@/modules/purchase/estimate-sync";

const STAFF = rolesFor("repair.write");

function readIntake(form: FormData): IntakeInput {
  const str = (k: string) => String(form.get(k) ?? "").trim();
  const num = (k: string) => {
    const v = str(k).replace(/[^\d]/g, "");
    return v ? Number(v) : null;
  };
  const all = (k: string) => form.getAll(k).map(String);
  let marks: unknown = [];
  try {
    marks = JSON.parse(str("marks") || "[]");
  } catch {
    marks = [];
  }
  return {
    mileage: num("mileage"),
    vin: str("vin"),
    colorCode: str("colorCode"),
    bodyNotes: all("bodyNotes"),
    // 입고 때 수리 사양 확인 칸이 보였을 때만(안 보이면 차량 기록 그대로)
    vehOptions: str("vehOptionsShown") ? all("vehOptions") : undefined,
    warningLights: str("warningLights"),
    marks,
    valuables: str("valuables"),
    valuablesNone: all("valuablesNone").includes("1"),
    devices: all("devices"),
    keyCount: num("keyCount"),
    keyTag: str("keyTag"),
    coversOn: all("coversOn").includes("1"),
    parkSpot: str("parkSpot"),
    delivered: str("arrival") === "driver",
    driverName: str("driverName"),
    intakeNote: str("intakeNote"),
    agreeChecked: all("agree").some((v) => v === "checked" || v === "both"),
    agreeMove: all("agree").some((v) => v === "move" || v === "both"),
    signerName: str("signerName"),
  };
}

/** 상담 → 수리 건 열기(입고 시작) */
const SMALL_SKIP_MSG = "소액 견적이라 내부 검토 없이 검토 끝으로 넘겼습니다(간소화). 바로 발급할 수 있습니다";
const SELF_REVIEW_MSG = "검토자가 본인이라 올리면서 검토를 마쳤습니다(간소화). 바로 발급할 수 있습니다";

export async function startRepairAction(form: FormData) {
  const user = await requireUser([...STAFF]);
  const consultId = String(form.get("consultId") ?? "");
  const back = String(form.get("back") || `/consults/${consultId}`);
  let res: { id: string; created: boolean };
  let sync = "";
  let fresh = "";
  try {
    const db = await getDb();
    // 테크베이 주문이면 입고 직전에 다시 읽어, 바뀐 요청 항목·메모를 최종본으로(대표 결정 2026-12-02)
    fresh = refreshText(await refreshTechbayOrder(db, user, consultId));
    res = await startRepair(db, user.id, consultId);
    // 상품화접수에서 불러온 테크베이 주문이면 그쪽 앱에도 입고완료(실패해도 입고는 그대로)
    if (res.created) sync = receptionSyncText(await syncTechbayReception(db, user, { consultationId: consultId }));
  } catch (e) {
    // 테크베이 주문은 작업 내용을 줄마다 확인한 뒤 입고한다
    if (e instanceof TechbayCheckNeeded) redirect(fresh ? noticeUrl(`/consults/${consultId}/techbay-check`, fresh.replace(/^ · /, "")) : `/consults/${consultId}/techbay-check`);
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(`/repairs/${res.id}`, res.created ? `수리 건을 열었습니다. 상담의 고객·차량·보험을 불러왔습니다. 차를 한 바퀴 돌며 점검하세요${fresh}${sync}` : "이미 열린 수리 건입니다"));
}

/** 점검 저장(중간 저장) 또는 서명 받고 마치기 */
export async function intakeAction(form: FormData) {
  const user = await requireUser([...STAFF]);
  const id = String(form.get("id") ?? "");
  const back = `/repairs/${id}`;
  const intent = String(form.get("intent") ?? "save");
  const db = await getDb();
  let msg = "점검 내용을 저장했습니다";
  let to = "";
  try {
    const input = readIntake(form);
    if (intent === "sign") {
      const sig = String(form.get("signature") ?? "");
      const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(sig);
      await guardEdit(db, user, form, (tx) => signIntake(tx, user.id, id, { ...input, signaturePng: m ? new Uint8Array(Buffer.from(m[1], "base64")) : null, consentNow: form.getAll("consentNow").includes("1") }));
      msg = m ? "서명을 받고 입고 점검을 마쳤습니다. 열쇠에 수리 건 번호 태그를 달아 보관함에 넣으세요" : "입고 점검을 마쳤습니다(고객 서명 생략). 열쇠에 수리 건 번호 태그를 달아 보관함에 넣으세요";
      // 테크베이 한 번에 견적이 입고 점검에서 멈췄던 건은 여기서 진단 확인·견적 작성까지 이어 간다(대표 2026-12-08)
      const f = await continueTechbayFast(db, user, id);
      if (f) {
        msg = fastText(f, true);
        to = f.estimateId ? `/repairs/${id}/estimate/${f.estimateId}` : f.stop === "diag" ? `${back}#diagnosis` : "";
      }
    } else {
      await guardEdit(db, user, form, (tx) => saveIntake(tx, user.id, id, input));
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(to || back, msg));
}

export async function reopenAction(form: FormData) {
  const user = await requireUser(rolesFor("repair.write"));
  const id = String(form.get("id") ?? "");
  try {
    await withLock(await getDb(), repairOrder, id, (db) => reopenIntake(db, user.id, id, String(form.get("reopenReason") ?? "")));
  } catch (e) {
    redirect(errorUrl(`/repairs/${id}`, userMessage(e)));
  }
  redirect(noticeUrl(`/repairs/${id}`, "다시 점검합니다. 고친 뒤 다시 마치세요(서명을 받는 설정이면 고객 서명도 다시)"));
}

/** 사진 올리기(화면에서 줄여 보낸 그림). 화면이 직접 부르고 결과를 받는다 */
export async function uploadPhotoAction(form: FormData): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireUser([...STAFF]);
  const id = String(form.get("id") ?? "");
  const file = form.get("file");
  try {
    if (!(file instanceof Blob)) throw new UserError("사진을 고르지 않았습니다");
    await addPhoto(await getDb(), user.id, id, String(form.get("slot") ?? ""), new Uint8Array(await file.arrayBuffer()), {
      width: Number(form.get("width")) || undefined,
      height: Number(form.get("height")) || undefined,
    });
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
  revalidatePath(`/repairs/${id}`);
  return { ok: true };
}

/** 손상 부위(진단 줄) 사진 올리기·지우기. 화면이 직접 부르고 결과를 받는다 */
export async function uploadDamagePhotoAction(form: FormData): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireUser([...STAFF]);
  const id = String(form.get("id") ?? "");
  const file = form.get("file");
  try {
    if (!(file instanceof Blob)) throw new UserError("사진을 고르지 않았습니다");
    await addDamagePhoto(await getDb(), user, id, String(form.get("damageId") ?? ""), new Uint8Array(await file.arrayBuffer()), {
      width: Number(form.get("width")) || undefined,
      height: Number(form.get("height")) || undefined,
    });
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
  revalidatePath(`/repairs/${id}`);
  return { ok: true };
}

export async function removeDamagePhotoAction(form: FormData): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireUser([...STAFF]);
  try {
    await removeDamagePhoto(await getDb(), user, String(form.get("id") ?? ""), String(form.get("path") ?? ""));
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
  revalidatePath(`/repairs/${String(form.get("id") ?? "")}`);
  return { ok: true };
}

export async function removePhotoAction(form: FormData): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireUser([...STAFF]);
  try {
    await removePhoto(await getDb(), user.id, String(form.get("photoId") ?? ""));
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
  revalidatePath(`/repairs/${String(form.get("id") ?? "")}`);
  return { ok: true };
}

// ── 손상 진단
function readDamage(form: FormData): DamageInput {
  const str = (k: string) => String(form.get(k) ?? "").trim();
  const num = (k: string) => {
    const v = str(k).replace(/[^\d]/g, "");
    return v ? Number(v) : null;
  };
  const flags = form.getAll("flags").map(String);
  const cal = str("calibrate");
  return {
    id: str("damageId") || undefined,
    part: str("part"),
    view: str("view") || undefined,
    cells: parseCells(str("cells")),
    subPart: str("subPart"),
    kind: str("kind"),
    sizeCm: num("sizeCm"),
    depthMm: num("depthMm"),
    paintLayer: str("paintLayer") || "none",
    crease: flags.includes("crease"),
    broken: flags.includes("broken"),
    structural: flags.includes("structural"),
    // 할 작업 체크(대표 2026-12-12). 결정(외주 진단·수리 안 함)을 고르면 작업 대신 결정
    method: str("decision") || str("method") || undefined,
    works: form.get("worksField") ? form.getAll("works").map(String) : undefined,
    methodReason: str("methodReason"),
    calibrate: cal === "" ? undefined : cal === "1",
    paintScope: str("paintScope") === "part" ? "part" : "full",
    innerPanel: flags.includes("inner"),
    withDetach: flags.includes("detach"),
    note: str("note"),
    // 요청 번호 고르기 칸이 있던 양식만(테크베이 차) 바꾼다
    reqNos: form.get("reqField") ? form.getAll("reqNos").map(Number).filter((n) => Number.isInteger(n) && n > 0) : undefined,
  };
}

export async function damageAction(form: FormData) {
  const user = await requireUser(rolesFor("diag.write"));
  const id = String(form.get("id") ?? "");
  const back = `/repairs/${id}`;
  try {
    await withLock(await getDb(), repairOrder, id, (tx) =>
      guardEdit(tx, user, form, (db) => (form.get("intent") === "remove" ? removeDamage(db, user, id, String(form.get("damageId") ?? "")) : saveDamage(db, user, id, readDamage(form)))),
    );
  } catch (e) {
    redirect(errorUrl(back + "#diagnosis", userMessage(e)));
  }
  redirect(noticeUrl(back, form.get("intent") === "remove" ? "진단 줄을 지웠습니다" : "진단을 저장했습니다") + "#diagnosis");
}

/** 번호 잇기만 바로잡기(대표 2026-12-25): 견적·작업 단계에서 진단 줄의 부위·맡은 요청만 고친다(재승인 없음), 견적 줄 없는 번호 지우기 */
export async function relinkDamageAction(form: FormData) {
  const user = await requireUser(rolesFor("diag.confirm"));
  const id = String(form.get("id") ?? "");
  const damageId = String(form.get("damageId") ?? "");
  const remove = form.get("intent") === "remove";
  try {
    await withLock(await getDb(), repairOrder, id, async (tx) => {
      if (remove) return removeEmptyDamage(tx, user, id, damageId);
      await relinkDamage(tx, user, id, damageId, {
            part: String(form.get("part") ?? ""),
            view: String(form.get("view") ?? "") || null,
            cells: parseCells(String(form.get("cells") ?? "")),
        ...(form.get("reqField") ? { reqNos: form.getAll("reqNos").map(Number) } : {}),
      });
    });
  } catch (e) {
    redirect(errorUrl(`/repairs/${id}#diagnosis`, userMessage(e)));
  }
  redirect(noticeUrl(`/repairs/${id}`, remove ? "빈 진단 번호를 지웠습니다" : "번호 잇기를 고쳤습니다") + "#diagnosis");
}

/** 테크베이 요청 중 진단에 빠진 줄: 진단 줄로 넣기 / 기타 요구 맞음으로 닫기(대표 질문 2026-12-01) */
export async function techbayGapAction(form: FormData) {
  const user = await requireUser(rolesFor("diag.write"));
  const id = String(form.get("id") ?? "");
  const no = Number(form.get("no") ?? 0);
  const raw = String(form.get("mode") ?? "");
  // 'keep' 단추 옆 고르기 칸: 진단 번호를 고르면 그 줄에 맡김(link), '기타 요구'면 닫기(keep)
  const target = String(form.get("damageId") ?? "");
  const mode = raw === "keep" ? (target ? "link" : "keep") : "add";
  let n = 0;
  try {
    n = await withLock(await getDb(), repairOrder, id, (tx) => settleTechbayGap(tx, user, id, no, mode, target || undefined));
  } catch (e) {
    redirect(errorUrl(`/repairs/${id}#diagnosis`, userMessage(e)));
  }
  const msg = mode === "keep" ? `테크베이 요청 ${no}번 줄을 기타 요구로 정리했습니다` : mode === "link" ? `테크베이 요청 ${no}번 줄을 진단 ${circled(n)}에 이었습니다` : `테크베이 요청 ${no}번 줄을 진단 줄 ${n}개로 넣었습니다`;
  redirect(noticeUrl(`/repairs/${id}`, msg) + "#diagnosis");
}

export async function confirmDiagnosisAction(form: FormData) {
  const user = await requireUser(rolesFor("diag.confirm"));
  const id = String(form.get("id") ?? "");
  let est: { id: string } | null = null;
  let sync: Awaited<ReturnType<typeof syncEstimateWithDiagnosis>> = null;
  try {
    const root = await getDb();
    // 간소화 '공장장이 견적을 만들면 진단 확인 함께': 진단 확인에 이어 견적(초안)까지 만든다
    const alsoEstimate = form.get("then") === "estimate" && rolesFor("estimate.write").some((r) => user.roles.includes(r)) && (await loadPolicy(root, seoulDate()))["simple.diag_auto"] === 1;
    await withLock(root, repairOrder, id, async (db) => {
      if (form.get("intent") === "reopen") return reopenDiagnosis(db, user, id);
      await confirmDiagnosis(db, user, id, String(form.get("diagNote") ?? ""));
      // 진단을 고쳐 다시 확인했으면 견적을 진단에 맞춘다(대표 요청 2026-12-01)
      sync = await syncEstimateWithDiagnosis(db, user.id, id);
      if (alsoEstimate && !sync?.resumed) est = await createEstimate(db, user, id);
    });
  } catch (e) {
    redirect(errorUrl(`/repairs/${id}#diagnosis`, userMessage(e)));
  }
  const sy = sync as Awaited<ReturnType<typeof syncEstimateWithDiagnosis>>;
  if (sy?.resumed) redirect(noticeUrl(`/repairs/${id}`, "진단을 확인했습니다. 바뀐 것이 없어 승인한 견적대로 작업을 이어 갑니다"));
  if (sy && !sy.resumed)
    redirect(
      noticeUrl(
        `/repairs/${id}/estimate/${sy.id}`,
        `진단을 확인하고 견적을 진단에 맞췄습니다(줄 빼기 ${sy.removed} · 더하기 ${sy.added}${sy.mode === "newRev" ? `, ${sy.from}에서 새 차수로` : sy.mode === "reopen" ? ", 작성 중으로 되돌림" : ""}). 단가를 확인하고 검토 요청 → 발급${sy.mode === "newRev" ? " → 고객 승인을 다시 받으세요" : "하세요"}`,
      ),
    );
  if (est) redirect(noticeUrl(`/repairs/${id}/estimate/${(est as { id: string }).id}`, "진단을 확인하고, 진단과 공임 기준표로 견적 항목을 채웠습니다. 부품 단가와 바뀐 것만 고치세요"));
  if (form.get("intent") === "reopen") redirect(noticeUrl(`/repairs/${id}?view=diag`, "진단을 다시 열었습니다. 고친 뒤 '진단 확인'을 누르면 견적이 진단에 맞춰집니다"));
  redirect(noticeUrl(`/repairs/${id}`, "진단을 확인했습니다. 상담원에게 견적 작성 알림을 보냈습니다"));
}

// ── 견적(STD-03)
export async function createEstimateAction(form: FormData) {
  const user = await requireUser(rolesFor("estimate.write"));
  const roId = String(form.get("id") ?? "");
  let est: { id: string };
  try {
    est = await withLock(await getDb(), repairOrder, roId, (db) => createEstimate(db, user, roId));
  } catch (e) {
    redirect(errorUrl(`/repairs/${roId}`, userMessage(e)));
  }
  redirect(noticeUrl(`/repairs/${roId}/estimate/${est.id}`, "진단과 공임 기준표로 견적 항목을 채웠습니다. 부품 단가와 바뀐 것만 고치세요"));
}

const answerMsg = (o: string, total: number, wo?: string | null) =>
  o === "declined" ? "승인 안 함으로 기록했습니다. 고객에게 사유를 묻고 차량 반출을 안내하세요" : `${o === "accepted" ? "전체" : "일부"} 승인을 기록했습니다(승인 금액 ${total.toLocaleString("ko-KR")}원). ${wo ? "작업 지시서와 담당을 자동으로 정했습니다" : "수리 건이 작업 대기로 넘어갔습니다"}`;

export async function estimateAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const n = (k: string) => {
    const v = s(k).replace(/[^\d]/g, "");
    return v ? Number(v) : null;
  };
  const roId = s("roId");
  const id = s("estimateId");
  // 부품 넣기 양식에서 왔으면 그 양식을 펼친 채 돌아간다(다음 부품을 바로 찾게)
  const intent = s("intent");
  // 줄 번호·순서를 바꾸면 누른 줄 자리로 돌아온다(대표 2026-12-03: 누르면 화면이 위로 튐)
  const spot = intent === "lineOrder" && s("dir") === "sort" ? "#est-order" : ["lineOrder", "moveLine", "addDamage"].includes(intent) && s("lineId") ? `#line-${s("lineId")}` : "";
  const back = `/repairs/${roId}/estimate/${id}${s("partFocus") ? "?part=1" : ""}${spot}`;
  const root = await getDb();
  let msg = "저장했습니다";
  // 견적 고치기(대표 요청 2026-12-01): 같은 견적을 작성 중으로 되돌리거나 새 차수로 베껴 그 화면으로 간다
  if (intent === "revise") {
    let to: Awaited<ReturnType<typeof reviseEstimate>>;
    try {
      to = await withLock(root, repairOrder, roId, (db) => reviseEstimate(db, user, id));
    } catch (e) {
      redirect(errorUrl(back, userMessage(e)));
    }
    redirect(
      noticeUrl(
        `/repairs/${roId}/estimate/${to.id}`,
        to.mode === "reopen"
          ? "작성 중으로 되돌렸습니다. 고친 뒤 다시 검토 요청 → 발급합니다"
          : to.mode === "newRev"
            ? `새 차수 ${to.docNo}${josa(to.docNo, "으로")} 베꼈습니다. 고친 뒤 검토 요청 → 발급 → 고객 승인을 다시 받습니다. 고칠 것이 없으면 '고치기 취소'를 누르세요(바꾸지 않고 나가면 변경 견적은 저절로 지워집니다)`
            : "작성 중인 견적입니다. 바로 고치세요",
      ),
    );
  }
  // 고치기 취소(대표 2026-12-02): 작성 중 새 차수를 지우고 앞 차수로 돌아간다
  if (intent === "discard") {
    let d: Awaited<ReturnType<typeof discardRevision>>;
    try {
      d = await withLock(root, repairOrder, roId, (db) => discardRevision(db, user, id));
    } catch (e) {
      redirect(errorUrl(back, userMessage(e)));
    }
    redirect(
      noticeUrl(
        `/repairs/${roId}/estimate/${d.base.id}`,
        `${d.docNo}${josa(d.docNo, "을")} 지우고 ${d.base.docNo}(${d.base.rev}차)로 돌아갔습니다.` +
          (d.resumed ? ` 수리 건은 ${d.resumed === "working" ? "작업" : "검사"} 단계로 돌아갔습니다.` : "") +
          (d.revived ? " 고객에게 보낸 견적을 다시 살려 승인 링크가 다시 열렸습니다." : ""),
      ),
    );
  }
  try {
    // 견적 하나는 한 번에 한 사람씩 처리한다(두 사람이 동시에 검토 요청·발급을 눌러도 한 번만). 고치기 양식은 먼저 고친 사람 확인
    await withLock(root, estimate, id, (locked) => guardEdit(locked, user, form, async (db) => {
    if (intent === "header") await saveEstimateHeader(db, user, id, { kind: s("kind"), paintGrade: s("paintGrade"), dueDate: s("dueDate"), note: s("note"), registeredOn: s("registeredOn"), origin: s("origin") || undefined });
    else if (intent === "rerate") {
      const r = await rerateEstimate(db, user, id);
      msg = `${r.label}${josa(r.label, "으로")} 다시 계산했습니다. 합계 ${r.total.toLocaleString("ko-KR")}원(부가세 포함). 부품 단가와 손으로 넣은 줄은 그대로입니다`;
    } else if (intent === "line")
      await saveLine(db, user, id, { id: s("lineId") || undefined, payer: s("payer"), category: s("category"), name: s("name"), partCode: s("partCode"), partNo: s("partNo"), qty: n("qty") ?? 1, unitWon: n("unitWon") ?? 0, laborMinutes: n("laborMinutes"), laborWon: n("laborWon"), note: s("lineNote"), laborCode: form.has("laborCode") ? s("laborCode") : undefined, stockItemId: s("stockItemId") || null, supplierId: form.has("orderSupplierId") ? s("orderSupplierId") || null : undefined, unitVat: s("unitVat"), damageId: form.has("damageId") ? s("damageId") || null : undefined, newItem: s("newItem") === "1" ? { supplierId: s("supplierId"), unitWon: n("newUnitWon") ?? 0, vatMode: s("newVatMode"), source: s("newSource"), kind: s("newKind") || undefined } : null });
    else if (intent === "aosUpload") {
      const f = form.get("file");
      if (!(f instanceof File) || !f.size) throw new UserError("올릴 AOS 견적서 엑셀을 골라 주세요");
      const n = await uploadAosEstimate(db, user, id, { bytes: new Uint8Array(await f.arrayBuffer()), fileName: f.name });
      msg = `${f.name}에서 ${n}줄을 읽었습니다. 아래 '견적 내용' 위의 확인 칸에서 맞는지 보고 '견적에 넣기'를 누르세요`;
    } else if (intent === "aosImport") {
      const r = await importAosEstimate(db, user, id);
      msg = `AOS 견적서 ${r.added}줄(합계 ${r.total.toLocaleString("ko-KR")}원, 부가세 별도)을 견적에 넣었습니다. 부품 줄은 등록 품목에 이었고 없던 부품은 간편 등록했습니다(보완 필요). 부품 코드(A·B·C·D·F)를 확인해 주세요`;
    } else if (intent === "aosClear") {
      await clearAosEstimate(db, user);
      msg = "올린 AOS 견적서를 지웠습니다";
    } else if (intent === "moveLine") {
      const r = await moveLineDamage(db, user, id, s("lineId"), s("damageId") && s("damageId") !== "none" ? s("damageId") : null);
      const gone = r?.removed.length ? ` 이제 쓰는 줄이 없는 ${r.removed.map((n) => `${n}번`).join("·")}${josa(r.removed.map((n) => `${n}번`).join("·"), "은")} 차 그림에서 지웠습니다.` : "";
      msg = `항목의 번호를 옮겼습니다(금액·승인은 그대로).${gone} 작업자용 견적표를 다시 뽑아 붙이세요`;
    } else if (intent === "lineOrder") {
      const dir = s("dir") === "up" ? "up" : s("dir") === "down" ? "down" : "sort";
      const r = await moveLineOrder(db, user, id, s("lineId"), dir);
      msg =
        dir !== "sort"
          ? "순서를 바꿨습니다"
          : r.renumbered
            ? `설정 › 견적 기준의 부위 차례로 번호를 다시 매기고(${r.renumbered}곳) 줄을 정렬했습니다. 차 그림 번호도 바뀌었으니 작업자용 견적표를 뽑았다면 다시 뽑으세요`
            : r.locked
              ? "번호순으로 정렬했습니다. 고객에게 보낸 견적이 있어 번호는 그대로 두고 줄만 정렬했습니다(같은 번호 안은 설정 › 견적 기준 차례)"
              : "번호순으로 정렬했습니다(번호·같은 번호 안 차례는 설정 › 견적 기준). 견적서·작업자용 견적표가 이 순서로 나옵니다";
    } else if (intent === "newPart") {
      const r = await addNewPartLine(db, user, id, { name: s("newName"), part: s("part"), view: s("view"), cells: parseCells(s("cells")), force: form.getAll("force").includes("1") }, { payer: s("payer"), category: s("category"), name: s("name"), partCode: s("partCode"), partNo: s("partNo"), qty: n("qty") ?? 1, unitWon: n("unitWon") ?? 0, laborMinutes: n("laborMinutes"), laborWon: n("laborWon"), note: s("lineNote"), laborCode: s("laborCode"), unitVat: s("unitVat") });
      msg = `${r.seq}번 ${r.label}${josa(r.label, "을")} 임시 부위로 더하고 견적 줄을 넣었습니다.${r.first ? " 처음 쓰는 이름이라 대표·공장장에게 알렸습니다(설정 › 차 부위에서 정리)" : ""}`;
    } else if (intent === "addDamage") {
      const r = await addDamageForLine(db, user, id, s("lineId"), s("part"));
      msg = `${r.seq}번 부위를 더하고 그 줄을 옮겼습니다(금액·승인은 그대로). 작업자용 견적표를 다시 뽑아 붙이세요`;
    } else if (intent === "toPart") {
      await lineToPart(db, user, id, s("lineId"), s("itemId"));
      msg = "공임 줄을 부품 줄로 바꿨습니다. 부품 코드·단가를 확인하세요(부품은 자동 발주 품목에 잡힙니다)";
    } else if (intent === "sheetGrade") {
      const r = await setSheetGrade(db, user, id, s("lineId"), s("sheetGrade"), n("sheetWon"));
      msg = `판금 단계를 ${r.tier.name}(${r.won.toLocaleString("ko-KR")}원)으로 정했습니다`;
    } else if (intent === "removeLine") {
      await removeLine(db, user, id, s("lineId"));
      msg = "항목을 지웠습니다";
    } else if (intent === "submit") {
      const role = await submitEstimate(db, user, id);
      msg = role === "self" ? SELF_REVIEW_MSG : role ? `검토를 요청했습니다(검토: ${ROLE_LABEL[role]})` : SMALL_SKIP_MSG;
    } else if (intent === "approve" || intent === "return") {
      await reviewEstimate(db, user, id, intent === "approve", s("reviewNote"));
      msg = intent === "approve" ? "검토를 마쳤습니다. 발급할 수 있습니다" : "작성자에게 되돌렸습니다";
    } else if (intent === "issue") {
      await issueEstimate(db, user, id);
      msg = "법정 견적서를 발급했습니다. '견적서 인쇄'로 2부를 뽑아 1부를 고객에게 드리고, 아래 '고객 승인'에서 승인을 받으세요";
    } else if (intent === "sendLink") {
      const r = await sendApprovalLink(db, user, id);
      msg = r.ok ? `고객에게 승인 링크를 보냈습니다(${r.channel}${r.demo ? ", 데모: 실제로 나가지 않음" : ""})` : `승인 링크를 보내지 못했습니다: ${r.error ?? "발송 실패"}. 번호를 확인하거나 매장 서명으로 받으세요`;
    } else if (intent === "partner") {
      const r = await recordPartnerApproval(db, user, id, { groups: form.getAll("groups").map(String), name: s("approverName"), channel: s("channel"), note: s("partnerNote") });
      msg = answerMsg(r.outcome, r.approvedTotal, r.workOrderId);
    } else if (intent === "store" || intent === "insurer") {
      const groups = form.getAll("groups").map(String);
      if (intent === "store") {
        const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(s("signature"));
        const r = await approveInStore(db, user, id, { groups, name: s("approverName"), signaturePng: m ? new Uint8Array(Buffer.from(m[1], "base64")) : null });
        msg = answerMsg(r.outcome, r.approvedTotal, r.workOrderId);
      } else {
        const r = await recordInsurerApproval(db, user, id, { groups, name: s("approverName"), ref: s("insurerRef") });
        msg = answerMsg(r.outcome, r.approvedTotal, r.workOrderId);
      }
    }
    }));
    // 머리 양식의 '검토 요청' 단추: 머리 칸을 먼저 저장(위, 따로 확정)한 뒤 검토를 요청한다.
    // 검토 요청이 막혀도 넣은 등록년월일 등은 저장된 채로 남는다(예전에는 따로 보내 칸이 비워졌음)
    // 간소화 '견적 발급 때 고객 링크 바로 보내기': 일반(자비) 견적이면 발급에 이어 승인 링크를 보낸다(보험은 보험사 회신)
    if (intent === "issue") {
      const [e] = await root.select({ kind: estimate.kind, cust: customer.kind }).from(estimate).innerJoin(repairOrder, eq(repairOrder.id, estimate.repairOrderId)).innerJoin(customer, eq(customer.id, repairOrder.customerId)).where(eq(estimate.id, id));
      // 업체 담당자 승인을 켰으면 업체 고객에게는 링크를 보내지 않는다(담당자는 그쪽 앱·전화·카톡으로 승인, 대표 2026-12-03)
      const partner = e?.cust === "business" && (await partnerApproveOn(root));
      if (partner) msg = "법정 견적서를 발급했습니다. 견적서를 업체 담당자에게 보내고, 승인이 오면 아래 '업체 담당자 승인 기록'이나 업체 주문 앱 화면에서 기록하세요";
      if (e?.kind === "general" && !partner && (await loadPolicy(root, seoulDate()))["simple.estimate_send"] === 1) {
        const r = await sendApprovalLink(root, user, id);
        msg = r.ok
          ? `법정 견적서를 발급하고 고객에게 승인 링크를 보냈습니다(${r.channel}${r.demo ? ", 데모: 실제로 나가지 않음" : ""}). '견적서 인쇄'로 2부를 뽑아 1부를 고객에게 드리세요`
          : `법정 견적서를 발급했지만 승인 링크를 보내지 못했습니다: ${r.error ?? "발송 실패"}. 번호를 확인하거나 매장 서명으로 받으세요`;
      }
    }
    if (intent === "header" && s("then") === "submit") {
      const role = await withLock(root, estimate, id, (db) => submitEstimate(db, user, id));
      msg = role === "self" ? SELF_REVIEW_MSG : role ? `검토를 요청했습니다(검토: ${ROLE_LABEL[role]})` : SMALL_SKIP_MSG;
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

/** 견적대로 발주 맞추기(대표 2026-12-17): 마지막 승인 견적과 어긋난 발주를 맞춘다(새 부품 발주서, 빠진 부품 빼기·반품 전표) */
export async function syncOrdersAction(form: FormData) {
  const user = await requireUser(rolesFor("purchase.order"));
  const id = String(form.get("id") ?? "");
  let msg = "";
  let poId: string | null = null;
  try {
    const db = await getDb();
    const gap = await orderGapOf(db, id);
    if (!gap) throw new UserError("견적과 발주가 이미 맞습니다");
    const r = await syncOrdersToEstimate(db, gap.estimateId, user.id);
    const parts = [r.poId ? "새 발주서를 만들었습니다" : "", r.trimmed.length ? `${r.trimmed.join(", ")}에서 줄을 뺐습니다` : "", r.cancelled.length ? `${r.cancelled.join(", ")}${josa(r.cancelled.at(-1)!, "을")} 취소했습니다` : "", r.returns.length ? `반품 전표 ${r.returns.join(", ")}${josa(r.returns.at(-1)!, "을")} 만들었습니다` : ""].filter(Boolean);
    msg = `견적 ${gap.docNo}대로 발주를 맞췄습니다. ${parts.join(" · ")}`;
    poId = r.poId;
  } catch (e) {
    redirect(errorUrl(`/repairs/${id}`, userMessage(e)));
  }
  redirect(noticeUrl(poId ? `/purchases/${poId}` : `/repairs/${id}`, msg));
}
