// 끝난 공정 칸 작업 시간 다시 재기(대표 2026-12-18 "작업자별 동시작업 공정이 있는데 그걸 제외해야 의미가 있는 것이지").
import type { RecalcState } from "@/modules/repair/cell-recalc";
import { seoulDateTime } from "@/modules/platform/time";
import { SubmitButton } from "../../_submit";
import { Card } from "../../_ui";
import { recalcMinutesAction, revertMinutesAction } from "./actions";

export function RecalcCard({ s, canEdit }: { s: RecalcState; canEdit: boolean }) {
  const kept = Object.keys(s.backup ?? {}).length;
  return (
    <Card title="끝난 칸 작업 시간 다시 재기" help={{ kind: "panel", id: "set.wbRecalc" }}>
      <p className="text-sm">
        {s.at ? `마지막 다시 재기 ${seoulDateTime(new Date(s.at))} · 바뀐 칸 ${s.n ?? 0}개` : "아직 다시 재지 않음"}
        {` · 되돌릴 수 있는 칸 ${kept}개`}
        {s.revertedAt ? ` · 되돌림 ${seoulDateTime(new Date(s.revertedAt))}` : ""}
      </p>
      {canEdit && (
        <div className="mt-2 flex flex-wrap gap-2">
          <form action={recalcMinutesAction}>
            <SubmitButton variant="secondary">지금 다시 재기</SubmitButton>
          </form>
          {kept > 0 && (
            <form action={revertMinutesAction}>
              <SubmitButton variant="secondary">다시 재기 전으로 되돌리기</SubmitButton>
            </form>
          )}
        </div>
      )}
    </Card>
  );
}
