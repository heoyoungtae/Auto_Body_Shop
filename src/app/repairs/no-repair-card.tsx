// 수리 건 화면 '수리 없이 출고' 패널(대표 2026-12-10 "부품비가 너무 높아 수리하지 않고 출고", 시안3: 까닭·업체 확인 두 줄).
// 정리하는 것(견적·작업 지시서·발주·재고)은 ? 도움말로. 끝난 뒤에는 기록과 상품화 앱 결과보고서에 붙여 넣을 글.
import { RadioRow, TextField } from "../_input";
import { SubmitButton } from "../_submit";
import { Card } from "../_ui";
import { CopyButton } from "../money/bank/copy-button";
import { seoulDateTime } from "@/modules/platform/time";
import { NO_REPAIR_VIA, resultMemo, type NoRepair } from "@/modules/repair/no-repair-rules";
import { noRepairAction } from "./no-repair-actions";

type Props = { roId: string; done: NoRepair | null; reasons: string[]; started: string[]; sentPos: string[]; techbay: boolean; canEdit: boolean };

export function NoRepairCard({ roId, done, reasons, started, sentPos, techbay, canEdit }: Props) {
  if (done) {
    const tidy = [
      done.estimates.length ? `견적 ${done.estimates.join(", ")} 승인 안 함` : "",
      done.cancelledPos.length ? `발주 ${done.cancelledPos.join(", ")} 취소` : "",
      done.returned.length ? `재고로 되돌림 ${done.returned.map((x) => `${x.item} ${x.qty}`).join(", ")}` : "",
      done.sentPos.length ? `업체에 보낸 발주 ${done.sentPos.join(", ")}(공장장 취소 연락)` : "",
    ].filter(Boolean);
    return (
      <div id="no-repair" className="scroll-mt-20">
        <Card title="수리 없이 출고" help={{ kind: "panel", id: "ro.noRepair" }} fold="open">
          <div className="space-y-2 text-sm">
            <p>
              <b>{done.reason}</b>
              {done.confirmName && ` · ${done.confirmName}${done.confirmVia ? `(${NO_REPAIR_VIA[done.confirmVia]})` : ""} 확인`}
              <span className="text-[var(--muted)]"> · {seoulDateTime(done.at)} · 거래명세서·청구서에 안 올라감</span>
            </p>
            {tidy.length > 0 && <p className="text-[var(--muted)]">{tidy.join(" · ")}</p>}
            {techbay && (
              <div className="flex flex-wrap items-center gap-2 rounded-md bg-[var(--surface-2)] px-3 py-2">
                <span className="min-w-0 flex-1">
                  상품화 앱 결과보고서: 모든 항목 <b>작업불가</b> · 특이사항 &ldquo;{resultMemo(done.reason)}&rdquo;
                </span>
                <CopyButton text={resultMemo(done.reason)} label="특이사항 복사" />
              </div>
            )}
          </div>
        </Card>
      </div>
    );
  }
  if (!canEdit) return null;
  const warn = [started.length ? `시작한 공정 ${started.length}개 · 다시 달았는지 확인` : "", sentPos.length ? `업체에 보낸 발주 ${sentPos.length}장 · 공장장이 취소 연락` : ""].filter(Boolean);
  return (
    <div id="no-repair" className="scroll-mt-20">
      <Card title="수리 없이 출고" help={{ kind: "panel", id: "ro.noRepair" }} fold="closed">
        <form action={noRepairAction} className="space-y-2">
          <input type="hidden" name="roId" value={roId} />
          <RadioRow help="nr.reason" name="reason" required options={reasons.map((r) => ({ value: r, label: r }))} />
          <div className="flex flex-wrap items-end gap-2">
            <TextField help="nr.confirmName" name="confirmName" />
            <RadioRow help="nr.via" name="confirmVia" options={Object.entries(NO_REPAIR_VIA).map(([value, label]) => ({ value, label }))} />
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-2">
            <span className="min-w-0 flex-1 text-xs text-[var(--muted)]">
              거래명세서·청구서에 안 올라감 · 견적·공정·발주 함께 정리{warn.length ? ` · ⚠ ${warn.join(" · ")}` : ""}
            </span>
            <SubmitButton variant="danger">수리 없이 출고</SubmitButton>
          </div>
        </form>
      </Card>
    </div>
  );
}
