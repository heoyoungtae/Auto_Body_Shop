// 설정 › 견적 기준 › 판금 단계(테크베이 판금 가이드라인 ver.2, 대표 2026-12-08).
// 대표 2026-12-09: 테크베이 견적 판금 줄에서 단계를 고르면 이 금액이 들어간다. 업체 단가표 판금 칸 범위도 이 표에서 읽는다.
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { loadGrade } from "@/modules/repair/sheet-grade";
import { sheetRange, tierWonText } from "@/modules/repair/sheet-grade-rules";
import { AssistForm } from "../../_assist";
import { NumberField, TextAreaField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { Badge, Card, ErrorBox, Notice, PageTitle, Panels } from "../../_ui";
import { BasisTabs } from "../_basis-tabs";
import { resetGradeAction, saveGradeAction } from "./actions";

export default async function SheetGradePage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const owner = can(user, "settings.edit");
  const grade = await loadGrade(await getDb());
  const [lo, hi] = sheetRange(grade);
  return (
    <>
      <PageTitle help="settings.sheetGrade" std="STD-03" sub={`테크베이 판금 가이드라인(ver.2)의 단계·금액입니다. 견적 판금 줄에서 단계를 고르면 이 금액이 들어가고, 업체 단가표 판금 칸은 ${lo.toLocaleString("ko-KR")}~${hi.toLocaleString("ko-KR")}원 안에서 정합니다.`}>
        판금 단계
      </PageTitle>
      <BasisTabs on="sheetgrade" />
      <div className="mb-4 space-y-2">
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
      </div>
      <AssistForm id="sheet-grade" action={saveGradeAction}>
        <Panels min="26rem">
          <Card title="판금 단계표(테크베이)" help={{ kind: "panel", id: "sheetGrade.tiers" }} wide>
            <ul className="grid gap-3 lg:grid-cols-2">
              {grade.tiers.map((t) => (
                <li key={t.k} className="space-y-2 rounded-md border border-[var(--line)] p-3">
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <b>{t.name}</b> <Badge>{tierWonText(t)}</Badge>
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <TextField help="sheetGrade.name" name={`name_${t.k}`} defaultValue={t.name} />
                    <NumberField help="sheetGrade.won" name={`won_${t.k}`} unit="원" min={1} max={5_000_000} defaultValue={t.won} />
                    {t.k === "heavy" && <NumberField help="sheetGrade.maxWon" name={`max_${t.k}`} unit="원" min={0} max={5_000_000} defaultValue={t.maxWon} />}
                  </div>
                  <TextAreaField help="sheetGrade.signs" name={`signs_${t.k}`} defaultValue={t.signs} rows={3} />
                </li>
              ))}
            </ul>
          </Card>
        </Panels>
        <div className="mt-4 flex flex-wrap gap-2">{owner ? <SubmitButton>판금 단계 저장</SubmitButton> : <Notice>판금 단계는 대표가 바꿉니다.</Notice>}</div>
      </AssistForm>
      {owner && (
        <div className="mt-4">
          <Card title="처음 값" help={{ kind: "panel", id: "sheetGrade.reset" }}>
            <form action={resetGradeAction}>
              <SubmitButton variant="secondary">가이드라인 처음 값으로</SubmitButton>
            </form>
          </Card>
        </div>
      )}
    </>
  );
}
