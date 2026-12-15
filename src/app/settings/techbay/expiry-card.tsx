// 설정 › 테크베이 › 연결 '로그인 만료 대비'(대표 2026-12-15)
import { EXPIRY_ROLE_LABEL, EXPIRY_ROLES, type loginExpiryInfo } from "@/modules/partner/login-expiry";
import { seoulDateTime } from "@/modules/platform/time";
import { CheckGroup, NumberField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { Card } from "../../_ui";
import { loginExpiryAction } from "./actions";

type Info = Awaited<ReturnType<typeof loginExpiryInfo>>;

export function ExpiryCard({ info, spExp, canEdit }: { info: Info; spExp: string | null; canEdit: boolean }) {
  const c = info.conf;
  const last = info.state.rscLast;
  return (
    <Card title="로그인 만료 대비" help={{ kind: "panel", id: "set.tbExpiry" }}>
      <div className="space-y-2 text-sm">
        <p>
          상품화 앱 로그인 만료: <b>{spExp ? seoulDateTime(spExp) : "모름(다음 로그인 때 받음)"}</b> · 관제 토큰 만료: <b>{info.rscExp ? seoulDateTime(info.rscExp) : "모름"}</b>
          {last && <span className="ml-2 text-xs text-[var(--muted)]">관제 마지막 다시 로그인 {seoulDateTime(last.at)} {last.ok ? "성공" : `실패(${last.msg ?? ""})`}</span>}
        </p>
        {canEdit ? (
          <form action={loginExpiryAction} className="space-y-2">
            <div className="flex flex-wrap items-start gap-3">
              <NumberField help="tbExpiry.spDays" name="spDays" unit="일 전부터" min={1} max={30} defaultValue={c.spDays} />
              <TextField help="tbExpiry.spAt" name="spAt" defaultValue={c.spAt} />
              <CheckGroup help="tbExpiry.spTo" name="spTo" options={EXPIRY_ROLES.map((k) => ({ value: k, label: EXPIRY_ROLE_LABEL[k] }))} defaultChecked={c.spTo} />
            </div>
            <div className="flex flex-wrap items-start gap-3">
              <CheckGroup help="tbExpiry.rscOn" name="rscOn" options={[{ value: "1", label: "관제 토큰 만료 전 스스로 다시 로그인" }]} defaultChecked={c.rscOn ? ["1"] : []} />
              <NumberField help="tbExpiry.rscDays" name="rscDays" unit="일 전" min={1} max={20} defaultValue={c.rscDays} />
              <TextField help="tbExpiry.rscAt" name="rscAt" defaultValue={c.rscAt} />
              <NumberField help="tbExpiry.rscTokenDays" name="rscTokenDays" unit="일" min={1} max={365} defaultValue={c.rscTokenDays} />
            </div>
            <SubmitButton variant="secondary">저장</SubmitButton>
          </form>
        ) : (
          <p className="text-xs text-[var(--muted)]">
            상품화: 만료 {c.spDays}일 전부터 매일 {c.spAt}에 {c.spTo.map((k) => EXPIRY_ROLE_LABEL[k]).join("·")}에게 알림 · 관제: {c.rscOn ? `만료 ${c.rscDays}일 전 ${c.rscAt}에 다시 로그인` : "끔"} · 바꾸기는 대표가 합니다.
          </p>
        )}
      </div>
    </Card>
  );
}
