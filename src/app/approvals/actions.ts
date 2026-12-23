"use server";
// 문서 개정 요청서(F-Q-05) 승인 때 문서 목록 판을 올리는 후처리 등록
import "@/modules/quality/qms";
import "@/modules/quality/corr";
import { redirect } from "next/navigation";
import { discardMyDraft } from "@/modules/approval/discard-draft";
import { getDb } from "@/db/runtime";
import {
  act,
  ApprovalError,
  createDraft,
  requestCancel,
  submit,
  type ActType,
} from "@/modules/approval/service";
import { isDelegationTask } from "@/modules/platform/delegation";
import { DEFAULT_POLICY, isPolicyKey } from "@/modules/platform/policy";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";

export async function createRevisionRequestAction(form: FormData) {
  const user = await requireUser();
  const str = (k: string) => String(form.get(k) ?? "").trim();
  const back = `/approvals/new${str("secKey") ? `?sec=${encodeURIComponent(str("secKey"))}` : str("docId") ? `?doc=${encodeURIComponent(str("docId"))}` : str("policyKey") ? `?policy=${encodeURIComponent(str("policyKey"))}` : str("delegationTask") ? `?task=${encodeURIComponent(str("delegationTask"))}` : ""}`;
  let id: string;
  try {
    const data: Record<string, unknown> = {
      target: str("target"),
      current: str("current"),
      proposed: str("proposed"),
      reason: str("reason"),
    };
    const policyKey = str("policyKey");
    if (policyKey) {
      if (!isPolicyKey(policyKey))
        throw new ApprovalError("알 수 없는 정책값입니다");
      const def = DEFAULT_POLICY[policyKey] as {
        unit: string;
        min?: number;
        max?: number;
        label: string;
      };
      const raw = str("proposedValue").replace(/[^\d]/g, "");
      if (!raw) throw new ApprovalError("바꿀 값을 숫자로 적어 주세요");
      const v = Number(raw);
      if (v < (def.min ?? 0) || (def.max != null && v > def.max))
        throw new ApprovalError(
          `${def.label}: ${def.min ?? 0}~${def.max ?? "제한 없음"} 사이로 적어 주세요`,
        );
      data.policyKey = policyKey;
      data.proposedValue = v;
      // 바꿀 내용을 따로 치지 않아도 값으로 채운다(중복 입력 없음)
      data.proposed = [
        `${v.toLocaleString("ko-KR")} ${def.unit}`,
        data.proposed,
      ]
        .filter(Boolean)
        .join("\n");
    }
    if (str("docId")) data.docId = str("docId");
    if (str("secKey")) {
      data.secKey = str("secKey");
      if (data.proposed === data.current)
        throw new ApprovalError("바꿀 본문이 지금 본문과 같습니다. 고칠 곳을 고친 뒤 상신해 주세요");
    }
    const task = str("delegationTask");
    if (task) {
      if (!isDelegationTask(task))
        throw new ApprovalError("알 수 없는 전결 업무입니다");
      data.delegationTask = task;
    }
    if (!data.target || !data.proposed || !data.reason)
      throw new ApprovalError("대상, 바꿀 내용, 사유를 모두 적어 주세요");
    const db = await getDb();
    const doc = await createDraft(db, {
      formCode: "F-Q-05",
      title: str("title") || String(data.target),
      data,
      drafterId: user.id,
    });
    await submit(db, doc.id, user.id);
    id = doc.id;
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(
    noticeUrl(
      `/approvals/${id}`,
      "상신했습니다. 품질 담당에게 알림이 갔습니다",
    ),
  );
}

export async function actAction(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id"));
  const type = String(form.get("type")) as ActType;
  try {
    await act(
      await getDb(),
      id,
      user.id,
      type,
      String(form.get("comment") ?? "") || null,
    );
  } catch (e) {
    redirect(errorUrl(`/approvals/${id}`, userMessage(e)));
  }
  redirect(
    noticeUrl(
      `/approvals/${id}`,
      type === "reject" ? "반려했습니다" : "처리했습니다",
    ),
  );
}

export async function resubmitAction(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id"));
  try {
    await submit(await getDb(), id, user.id);
  } catch (e) {
    redirect(errorUrl(`/approvals/${id}`, userMessage(e)));
  }
  redirect(noticeUrl(`/approvals/${id}`, "다시 상신했습니다"));
}

export async function cancelAction(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id"));
  let cancelId: string;
  let direct = false;
  try {
    const db = await getDb();
    const reason = String(form.get("reason") ?? "");
    // 연장근무 지시·신청은 공장장·대표가 전결로 바로 취소(대표 2026-12-23 "대표 승인없이 전결처리")
    const { cancelOvertimeDirect } = await import("@/modules/staff/attendance");
    const d = await cancelOvertimeDirect(db, user, id, reason);
    direct = d?.status === "confirmed" || d?.status === "checked";
    cancelId = (d ?? (await requestCancel(db, id, user.id, reason))).id;
  } catch (e) {
    redirect(errorUrl(`/approvals/${id}`, userMessage(e)));
  }
  redirect(noticeUrl(`/approvals/${cancelId}`, direct ? "전결로 취소했습니다" : "취소 문서를 상신했습니다"));
}

/** 작성 중(임시저장) 문서를 쓴 사람이 결재에 올린다 */
export async function submitDraftAction(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id"));
  try {
    await submit(await getDb(), id, user.id);
  } catch (e) {
    redirect(errorUrl(`/approvals/${id}`, userMessage(e)));
  }
  redirect(noticeUrl(`/approvals/${id}`, "결재에 올렸습니다"));
}

/** 작성 중(임시저장) 문서를 쓴 사람이 버린다. 기록은 '버림'으로 남는다. 지출 결의는 결의서 취소, 공문은 공문 버리기까지 함께 */
export async function discardDraftAction(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id"));
  try {
    await discardMyDraft(await getDb(), user, id);
  } catch (e) {
    redirect(errorUrl(`/approvals/${id}`, userMessage(e)));
  }
  redirect(noticeUrl(`/approvals/${id}`, "버렸습니다"));
}
