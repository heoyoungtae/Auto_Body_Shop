"use server";
import { withLock } from "@/modules/platform/fresh";
import { repairOrder } from "@/db/schema";
// 최종 검사·출고(STD-05) 화면의 서버 동작
import { can } from "@/modules/auth/permissions";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import {
  addInspectionPhoto,
  deliver,
  issueStatement,
  judgeInspection,
  removeInspectionPhoto,
  sendReadyNotice,
  startInspection,
} from "@/modules/repair/inspect";
import { parseFilm } from "@/modules/repair/inspect-rules";
import { UserError } from "@/modules/platform/errors";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";

export async function inspectAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const roId = s("roId");
  const back = `/repairs/${roId}/inspect`;
  let msg = "";
  try {
    const root = await getDb();
    // 같은 전표는 한 번에 한 사람씩(동시에 눌러도 한 번만 처리)
    await withLock(root, repairOrder, roId, async (db) => {
      if (s("intent") === "start") {
        await startInspection(db, user, roId, s("independenceNote"));
        msg = "검사를 시작했습니다. 작업 후 사진을 찍고 항목마다 확인하세요";
      } else {
        const gap = s("gapMm").replace(",", ".");
        const r = await judgeInspection(db, user, s("inspectionId"), {
          passed: form.getAll("passed").map(String),
          gapMm: gap ? Number(gap) : null,
          filmUm: parseFilm(s("filmUm")),
          failNote: s("failNote"),
        });
        msg = r.pass
          ? "합격입니다. 수리 건이 출고 대기로 넘어갔고 상담원에게 알렸습니다"
          : "불합격으로 기록했습니다. 작업 지시서에 재작업 공정이 생겼고 공장장에게 알렸습니다";
      }
    });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

export async function uploadInspectionPhotoAction(
  form: FormData,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireUser();
  const file = form.get("file");
  try {
    if (!(file instanceof Blob))
      throw new UserError("사진을 고르지 않았습니다");
    await addInspectionPhoto(
      await getDb(),
      user,
      String(form.get("inspectionId") ?? ""),
      new Uint8Array(await file.arrayBuffer()),
    );
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
  revalidatePath(`/repairs/${String(form.get("roId") ?? "")}/inspect`);
  return { ok: true };
}

export async function removeInspectionPhotoAction(
  form: FormData,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireUser();
  try {
    await removeInspectionPhoto(
      await getDb(),
      user,
      String(form.get("inspectionId") ?? ""),
      String(form.get("path") ?? ""),
    );
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
  revalidatePath(`/repairs/${String(form.get("roId") ?? "")}/inspect`);
  return { ok: true };
}

export async function deliveryAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const roId = s("roId");
  let back = `/repairs/${roId}/delivery`;
  let msg = "";
  try {
    const root = await getDb();
    // 같은 전표는 한 번에 한 사람씩(동시에 눌러도 한 번만 처리)
    await withLock(root, repairOrder, roId, async (db) => {
      const intent = s("intent");
      if (intent === "notice") {
        const r = await sendReadyNotice(db, user, roId);
        msg = r.ok
          ? `고객에게 수리 완료 안내를 보냈습니다(${r.channel}${r.demo ? ", 데모: 실제로 나가지 않음" : ""}). 인도 일시를 정하세요`
          : `안내를 보내지 못했습니다: ${r.error ?? "발송 실패"}. 전화로 알려 주세요`;
      } else if (intent === "issue") {
        const m = s("mileageOut").replace(/[^\d]/g, "");
        await issueStatement(db, user, roId, {
          mileageOut: m ? Number(m) : null,
        });
        msg =
          "정비명세서를 발급했습니다. '정비명세서 인쇄'로 2부를 뽑아 1부를 고객에게 드리세요";
        // 출고 대기에서 '정비명세서 먼저 발급·인쇄'(대표 2026-12-02): 발급하고 바로 인쇄 화면으로. 출고는 나중에
        if (s("then") === "print") {
          back = `/repairs/${roId}/statement`;
          msg = "정비명세서를 발급했습니다. '인쇄'로 2부를 뽑으세요. 출고(설명·수납·인수)는 출고 화면에서 나중에 합니다";
        }
      } else if (intent === "deliver" || intent === "issue_deliver") {
        // 간소화 '정비명세서 발급·인도 한 화면': 법정 정비명세서를 먼저 발급하고 이어서 인도한다
        if (intent === "issue_deliver") {
          const m = s("mileageOut").replace(/[^\d]/g, "");
          await issueStatement(db, user, roId, { mileageOut: m ? Number(m) : null });
        }
        const sig = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(
          s("signature"),
        );
        const done = await deliver(db, user, roId, {
          payMethod: s("payMethod"),
          receiptKind: s("receiptKind") || undefined,
          receiptNo: s("receiptNo"),
          notices: form.getAll("notices").map(String),
          receiverName: s("receiverName"),
          proxy: s("receiver") === "proxy",
          proxyNote: s("proxyNote"),
          creditOk: form.getAll("creditOk").map(String).includes("ok"),
          signaturePng: sig
            ? new Uint8Array(Buffer.from(sig[1], "base64"))
            : null,
        });
        msg = `${intent === "issue_deliver" ? "정비명세서를 발급하고 " : ""}인수를 기록하고 출고했습니다. 7일 뒤 만족도 설문을 확인합니다${intent === "issue_deliver" ? ". '정비명세서 인쇄'로 2부를 뽑아 1부를 고객에게 드리세요" : ""}`;
        // 카드·현금·이체로 받았으면 바로 입금 전표를 적게 수납 화면으로(금액·방법은 불러옴)
        if (done.payment) {
          msg += `. 입금 전표 ${done.payment.docNo}(${done.payment.amount.toLocaleString("ko-KR")}원)도 함께 적었습니다`;
        } else if (
          ["card", "cash", "transfer"].includes(s("payMethod")) &&
          can(user, "money.receive")
        ) {
          back = `/money/ro/${roId}`;
          msg +=
            ". 받은 금액을 입금 전표로 적어 주세요(금액·방법을 불러왔습니다)";
        }
      }
    });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}
