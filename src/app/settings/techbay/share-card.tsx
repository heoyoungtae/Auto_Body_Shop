// 설정 › 테크베이 › 단톡방 올리기(대표 2026-12-09 "알림을 테크베이 설정에"): 거래명세서·청구서 알림 켬·시각, 받는 사람, 모으는 기간.
// 영업일은 설정 › 영업일·휴무일, 청구서 발행할 날은 설정 › 거래처 청구 기준에서 읽는다(같은 기준을 두 곳에서 정하지 않음).
import Link from "@/app/_link";
import { CheckGroup, NumberField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { Card } from "../../_ui";
import { SHARE_ROLES, type ShareConfig } from "@/modules/money/share-rules";
import { shareConfigAction } from "./actions";

export function ShareConfigCard({ cfg, canEdit }: { cfg: ShareConfig; canEdit: boolean }) {
  const roleText = SHARE_ROLES.filter((r) => cfg.roles.includes(r.v)).map((r) => r.label).join(", ") || "없음";
  return (
    <Card title="단톡방 올리기 알림" help={{ kind: "panel", id: "set.tbShare" }}>
      {canEdit ? (
        <form action={shareConfigAction} className="space-y-2">
          <div className="flex flex-wrap items-end gap-3">
            <CheckGroup help="tbs.tradeOn" name="tradeOn" options={[{ value: "on", label: "영업일마다" }]} defaultChecked={cfg.tradeOn ? ["on"] : []} />
            <TextField help="tbs.tradeAt" name="tradeAt" type="time" defaultValue={cfg.tradeAt} />
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <CheckGroup help="tbs.billOn" name="billOn" options={[{ value: "on", label: "청구서 발행할 날" }]} defaultChecked={cfg.billOn ? ["on"] : []} />
            <TextField help="tbs.billAt" name="billAt" type="time" defaultValue={cfg.billAt} />
          </div>
          <CheckGroup help="tbs.roles" name="roles" options={SHARE_ROLES.map((r) => ({ value: r.v, label: r.label }))} defaultChecked={cfg.roles} />
          <NumberField help="tbs.days" name="days" defaultValue={cfg.days} />
          <SubmitButton variant="secondary">저장</SubmitButton>
        </form>
      ) : (
        <p className="text-sm">
          거래명세서 {cfg.tradeOn ? `영업일 ${cfg.tradeAt}` : "끔"} · 청구서 {cfg.billOn ? `발행할 날 ${cfg.billAt}` : "끔"} · 받는 사람 {roleText} · 최근 {cfg.days}일
          <span className="block text-xs text-[var(--muted)]">고치기는 대표가 합니다.</span>
        </p>
      )}
      <p className="mt-3 text-xs text-[var(--muted)]">
        기준:{" "}
        <Link href="/settings/calendar" className="text-[var(--accent)]">
          영업일·휴무일
        </Link>{" "}
        ·{" "}
        <Link href="/settings/money-basis?tab=ledger" className="text-[var(--accent)]">
          거래처 청구 기준
        </Link>
      </p>
    </Card>
  );
}
