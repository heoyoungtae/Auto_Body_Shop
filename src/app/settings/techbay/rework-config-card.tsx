// 설정 › 테크베이 › 재접수·보증(대표 2026-12-07 "규칙은 설정에서"): 알림 켬, 재접수로 볼 메모 낱말, 흠 종류
import { CheckGroup, NumberField, TextAreaField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { Card } from "../../_ui";
import { defectWordsText, type ReworkConfig } from "@/modules/repair/rework-rules";
import { reworkConfigAction, reworkNcSweepAction } from "./actions";

export function ReworkConfigCard({ cfg, canEdit, warrantyMonths }: { cfg: ReworkConfig; canEdit: boolean; warrantyMonths: number }) {
  return (
    <Card title="재접수·보증 재작업" help={{ kind: "panel", id: "set.tbRework" }}>
      <ul className="mb-3 list-disc space-y-0.5 pl-5 text-sm">
        <li>불러올 때·입고 전 확인에서 메모 낱말이나 같은 차의 보증 기간({warrantyMonths}개월, 설정 › 정책값) 안 수리 건이 있으면 알립니다(막지 않음)</li>
        <li>보증을 고르면 요청 줄마다 견적 줄이 0원(보증)으로 만들어지고 불만 처리부에 자동 접수됩니다</li>
        <li>0원 줄은 보증 줄만 쓸 수 있습니다(원래 금액은 손해액으로 따로 셈)</li>
        <li>메모 &lsquo;불량N&rsquo; 줄은 요청 줄로, &lsquo;사유N&rsquo; 글은 재접수 까닭·흠 종류(아래 낱말)로 읽습니다</li>
        <li>재접수 불량이면 부적합 대책 보고서(F-Q-10)를 수리 건마다 한 장 자동으로 만들고, 메모 원문·지난 수리 공정과 작업자·검사·사진을 근거로 채웁니다(원인·시정 조치는 사람이 적음)</li>
      </ul>
      {canEdit ? (
        <form action={reworkConfigAction} className="space-y-2">
          <CheckGroup help="rw.on" name="on" options={[{ value: "on", label: "재접수일 수 있으면 알리기" }]} defaultChecked={cfg.on ? ["on"] : []} />
          <TextAreaField help="rw.words" name="words" defaultValue={cfg.words.join(", ")} rows={2} />
          <TextAreaField help="rw.defects" name="defects" defaultValue={cfg.defects.join(", ")} rows={2} />
          <TextAreaField help="rw.defectWords" name="defectWords" defaultValue={defectWordsText(cfg.defectWords)} rows={5} />
          <CheckGroup
            help="rw.nc"
            name="nc"
            options={[
              { value: "nc", label: "부적합 대책 보고서 자동 만들기" },
              { value: "ncMemo", label: "보증 재작업으로 정하기 전이라도 메모에 '불량N'이 있으면 만들기" },
            ]}
            defaultChecked={[...(cfg.nc ? ["nc"] : []), ...(cfg.ncMemo ? ["ncMemo"] : [])]}
          />
          <NumberField help="rw.ncDueDays" name="ncDueDays" defaultValue={cfg.ncDueDays} unit="일" min={1} max={60} />
          <SubmitButton variant="secondary">저장</SubmitButton>
        </form>
      ) : (
        <p className="text-sm">
          알림 {cfg.on ? "켬" : "끔"} · 낱말: {cfg.words.join(", ")} · 흠 종류: {cfg.defects.join(", ")}
          <span className="block whitespace-pre-line">흠 종류 낱말:{"\n"}{defectWordsText(cfg.defectWords)}</span>
          <span className="block">부적합 대책 보고서 자동: {cfg.nc ? `켬(${cfg.ncMemo ? "메모 '불량N'만 있어도" : "보증 재작업일 때만"}, 처리 기한 ${cfg.ncDueDays}일)` : "끔"}</span>
          <span className="block text-xs text-[var(--muted)]">고치기는 공장장·대표가 합니다.</span>
        </p>
      )}
      {canEdit && cfg.nc && (
        <form action={reworkNcSweepAction} className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-3 text-sm">
          <span>지난 재접수 건에 보고서가 없으면 지금 만듭니다(이미 있는 건은 그대로, 매일 밤에도 저절로 확인).</span>
          <SubmitButton variant="secondary">지난 건 소급해 만들기</SubmitButton>
        </form>
      )}
    </Card>
  );
}
