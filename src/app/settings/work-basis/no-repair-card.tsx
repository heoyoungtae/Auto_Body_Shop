// 설정 › 작업·검사 기준 › 수리 없이 출고(대표 2026-12-10 "모든 규칙은 설정에서")
import { TextAreaField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { Card } from "../../_ui";
import type { NoRepairConfig } from "@/modules/repair/no-repair-rules";
import type { PartsOutConfig } from "@/modules/repair/parts-out-rules";
import { savePartsOutAction, saveNoRepairAction } from "./actions";

export function NoRepairCard({ cfg, pout, canEdit }: { cfg: NoRepairConfig; pout: PartsOutConfig; canEdit: boolean }) {
  return (
    <>
    <Card title="수리 없이 출고" help={{ kind: "panel", id: "set.noRepair" }}>
      {canEdit ? (
        <form action={saveNoRepairAction} className="space-y-2">
          <TextAreaField help="nr.reasons" name="reasons" defaultValue={cfg.reasons.join(", ")} rows={2} required />
          <TextField help="nr.recentDays" name="recentDays" type="number" min={0} max={365} defaultValue={String(cfg.recentDays)} required />

          <SubmitButton variant="secondary">저장</SubmitButton>
        </form>
      ) : (
        <p className="text-sm">
          까닭: {cfg.reasons.join(", ")} · 다시 왔을 때 알림 {cfg.recentDays ? `${cfg.recentDays}일 안` : "안 함"}
          <span className="block text-xs text-[var(--muted)]">고치기는 공장장·대표가 합니다.</span>
        </p>
      )}
    </Card>
    <Card title="부품대기 선납 문구" help={{ kind: "panel", id: "set.partsOut" }}>
      {canEdit ? (
        <form action={savePartsOutAction} className="space-y-2">
          <TextAreaField help="pout.prepayText" name="prepayText" defaultValue={pout.prepayText} rows={3} required />
          <SubmitButton variant="secondary">저장</SubmitButton>
        </form>
      ) : (
        <p className="text-sm">{pout.prepayText}</p>
      )}
    </Card>
    </>
  );
}
