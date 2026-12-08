// 설정 › 견적 기준 › 판금 단계(테크베이 판금 가이드라인 ver.2, 대표 2026-12-08).
// 단계표·판정 규칙 값·크기 기준 물건. 대표 2026-12-08 "테스트 메뉴를 두고 확인", "외부 API 안쓰고 자체 알고리즘으로":
// 판독은 앱 안의 규칙으로만 하고, 지금은 시험 메뉴에서만 쓴다.
import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { loadGrade, loadLab } from "@/modules/repair/sheet-grade";
import { refsText, tierWonText } from "@/modules/repair/sheet-grade-rules";
import { AssistForm } from "../../_assist";
import { NumberField, TextAreaField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { Badge, Card, ErrorBox, Notice, PageTitle, Panels } from "../../_ui";
import { BasisTabs } from "../_basis-tabs";
import { resetGradeAction, saveGradeAction, saveLabAction } from "./actions";

const RULES = [
  "협의 단계 표시를 하나라도 고르면 → 기타(협의). 금액은 담당자가 범위 안에서 정합니다",
  "한판(중상) 표시를 고르거나, 아래 길이·깊이 기준 이상이면 → 한판(중상)",
  "너비가 퍼티 기준 미만이고 깊이도 미만이면 → 퍼티만. 요청이 이미 판금이면 이 줄은 건너뜁니다",
  "범퍼 부위면 → 범퍼 복원",
  "그 밖은 → 한판(기본)",
];

export default async function SheetGradePage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const owner = can(user, "settings.edit");
  const db = await getDb();
  const [grade, lab] = await Promise.all([loadGrade(db), loadLab(db)]);
  return (
    <>
      <PageTitle help="settings.sheetGrade" std="STD-03" sub="테크베이 판금 가이드라인(ver.2)의 단계·금액과 판독 규칙입니다. 판독은 앱 안에서만 하고(사진을 밖으로 보내지 않음), 지금은 판금 사진 판독(시험)에서만 씁니다.">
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
                    <b>{t.name}</b> <Badge tone={t.won == null ? "warn" : "neutral"}>{tierWonText(t)}</Badge>
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <TextField help="sheetGrade.name" name={`name_${t.k}`} defaultValue={t.name} />
                    <NumberField help="sheetGrade.won" name={`won_${t.k}`} unit="원" min={0} max={5_000_000} defaultValue={t.won} placeholder={t.won == null ? "아직 안 정함" : undefined} />
                    {t.k === "agree" && <NumberField help="sheetGrade.maxWon" name={`max_${t.k}`} unit="원" min={0} max={5_000_000} defaultValue={t.maxWon} />}
                  </div>
                  <TextAreaField help="sheetGrade.signs" name={`signs_${t.k}`} defaultValue={t.signs} rows={3} />
                  {(t.k === "heavy" || t.k === "agree") && <TextAreaField help="sheetGrade.marks" name={`marks_${t.k}`} defaultValue={t.marks.join("\n")} rows={5} />}
                </li>
              ))}
            </ul>
          </Card>
          <Card title="판정 규칙" help={{ kind: "panel", id: "sheetGrade.rules" }}>
            <ol className="mb-3 list-decimal space-y-1 pl-5 text-sm">
              {RULES.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ol>
            <div className="grid gap-2 sm:grid-cols-2">
              <NumberField help="sheetGrade.puttyDepth" name="puttyDepthMm" unit="mm" min={0} max={50} defaultValue={grade.puttyDepthMm} />
              <NumberField help="sheetGrade.puttyWidth" name="puttyWidthCm" unit="cm" min={0} max={100} defaultValue={grade.puttyWidthCm} />
              <NumberField help="sheetGrade.heavyCm" name="heavyFromCm" unit="cm" min={1} max={300} defaultValue={grade.heavyFromCm} placeholder="안 씀(정하지 않음)" />
              <NumberField help="sheetGrade.heavyMm" name="heavyFromMm" unit="mm" min={1} max={100} defaultValue={grade.heavyFromMm} placeholder="안 씀(정하지 않음)" />
            </div>
          </Card>
          <Card title="크기 기준 물건" help={{ kind: "panel", id: "sheetGrade.refs" }}>
            <TextAreaField help="sheetGrade.refs" name="refs" defaultValue={refsText(grade.refs)} rows={5} />
            <p className="mt-2 text-xs text-[var(--muted)]">자(눈금 길이 넣기)와 휠(인치 넣기)은 판독 화면에서 언제나 고를 수 있습니다.</p>
          </Card>
        </Panels>
        <div className="mt-4 flex flex-wrap gap-2">{owner ? <SubmitButton>판금 단계 저장</SubmitButton> : <Notice>판금 단계는 대표가 바꿉니다.</Notice>}</div>
      </AssistForm>
      {owner && (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Card title="사진 판독(시험) 설정" help={{ kind: "panel", id: "sheetGrade.lab" }}>
            <AssistForm id="sheet-lab" action={saveLabAction} className="space-y-3">
              <NumberField help="sheetGrade.photoMax" name="photoMax" unit="장" min={1} max={8} defaultValue={lab.photoMax} />
              <SubmitButton variant="secondary">판독 설정 저장</SubmitButton>
            </AssistForm>
            <p className="mt-3 text-sm">
              <Link className="text-[var(--accent)]" href="/estimates/sheet-lab">
                판금 사진 판독(시험)으로 →
              </Link>
            </p>
          </Card>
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
