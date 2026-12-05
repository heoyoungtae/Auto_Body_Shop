// 업체 확인 한 줄(대표 2026-12-05 확인 링크): 상태 + 문자로 확인 요청 · 카카오톡 공유. 거래명세서·청구서 화면 종이 위 줄에 둔다.
// 상태: 링크 보냄(일시) → 업체 확인(이름·일시) / 업체 이의(내용). 답을 받으면 링크는 폐기된다.
import type { Db } from "@/db/client";
import { confirmRuleOf, confirmStatus, confirmUrl, CONFIRM_KIND_LABEL, CONFIRM_STATE_LABEL, customerPhone, type ConfirmKind } from "@/modules/money/ar-confirm";
import { seoulDateTime } from "@/modules/platform/time";
import { HelpButton } from "../../_help-drawer";
import { TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { Badge } from "../../_ui";
import { confirmRequestAction } from "./actions";
import { ConfirmShare } from "./confirm-share";

const TONE = { none: "neutral", waiting: "warn", ok: "ok", dispute: "danger", deemed: "ok", stale: "warn" } as const;

export async function ConfirmBox({ db, kind, docId, customerId, no, totalWon, canSend, share }: { db: Db; kind: ConfirmKind; docId: string; customerId: string; no: string; totalWon: number; canSend: boolean; /** 방금 만든 링크 토큰(?share=) */ share?: string }) {
  const rule = await confirmRuleOf(db, customerId);
  if (rule.by !== kind) return null;
  const s = await confirmStatus(db, kind, docId);
  const answered = s.state === "ok" || s.state === "dispute";
  const label =
    s.state === "waiting" && s.sentAt
      ? `링크 보냄(${seoulDateTime(s.sentAt)})`
      : answered
        ? `${CONFIRM_STATE_LABEL[s.state]}(${s.name ?? ""} · ${s.at ? seoulDateTime(s.at) : ""})`
        : CONFIRM_STATE_LABEL[s.state];
  const phone = canSend && !answered ? await customerPhone(db, customerId) : "";
  const title = `${CONFIRM_KIND_LABEL[kind]} ${no} 확인 부탁드립니다`;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge tone={TONE[s.state]}>{label}</Badge>
      {s.state === "dispute" && s.note && <span className="text-[var(--danger)]">{s.note}</span>}
      <HelpButton topic={{ kind: "panel", id: "credit.confirm" }} name="업체 확인" />
      {canSend && !answered && (
        <>
          <details className="relative">
            <summary className={`cursor-pointer list-none rounded-md border border-[var(--line-strong)] px-2 py-1 text-xs [&::-webkit-details-marker]:hidden`}>문자로 확인 요청</summary>
            <form action={confirmRequestAction} className="absolute left-0 z-20 mt-1 w-72 space-y-2 rounded-md border border-[var(--line)] bg-[var(--surface)] p-2 shadow-lg">
              <input type="hidden" name="kind" value={kind} />
              <input type="hidden" name="docId" value={docId} />
              <input type="hidden" name="via" value="sms" />
              <input type="hidden" name="total" value={totalWon} />
              <TextField help="confirm.to" name="to" type="tel" required defaultValue={phone} />
              <SubmitButton variant="secondary">보내기</SubmitButton>
            </form>
          </details>
          {!share && (
            <form action={confirmRequestAction}>
              <input type="hidden" name="kind" value={kind} />
              <input type="hidden" name="docId" value={docId} />
              <input type="hidden" name="via" value="share" />
              <button className="rounded-md border border-[var(--line-strong)] px-2 py-1 text-xs">카카오톡 공유</button>
            </form>
          )}
        </>
      )}
      {share && !answered && <ConfirmShare url={confirmUrl(share)} text={title} />}
    </span>
  );
}
