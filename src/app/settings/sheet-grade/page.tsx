// 설정 › 견적 기준 › 판금 단계(테크베이 판금 가이드라인 ver.2, 대표 2026-12-08).
// 단계표와 사진 판독(시험) 설정. 대표 2026-12-08 "아직 직접 적용하지 말고 테스트 메뉴를 두고 확인": 지금은 시험 메뉴에서만 쓴다.
import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { loadGrade, loadLab, loadRuns } from "@/modules/repair/sheet-grade";
import { LAB_MODELS, monthRuns, tierWonText } from "@/modules/repair/sheet-grade-rules";
import { seoulDate } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import { CheckGroup, NumberField, SelectField, TextAreaField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { Badge, Card, ErrorBox, Notice, PageTitle, Panels } from "../../_ui";
import { BasisTabs } from "../_basis-tabs";
import { resetGradeAction, saveGradeAction, saveLabAction } from "./actions";

export default async function SheetGradePage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const owner = can(user, "settings.edit");
  const db = await getDb();
  const [grade, lab, runs] = await Promise.all([loadGrade(db), loadLab(db), loadRuns(db)]);
  const used = monthRuns(runs, seoulDate().slice(0, 7));
  return (
    <>
      <PageTitle help="settings.sheetGrade" std="STD-03" sub="테크베이 판금 가이드라인(ver.2)의 단계와 금액입니다. 지금은 판금 사진 판독(시험)에서만 쓰고, 견적·진단에는 넣지 않습니다.">
        판금 단계
      </PageTitle>
      <BasisTabs on="sheetgrade" />
      <div className="mb-4 space-y-2">
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
      </div>
      <Panels min="26rem">
        <Card title="판금 단계표(테크베이)" help={{ kind: "panel", id: "sheetGrade.tiers" }} wide>
          <AssistForm id="sheet-grade" action={saveGradeAction} className="space-y-4">
            <ul className="grid gap-3 lg:grid-cols-2">
              {grade.tiers.map((t) => (
                <li key={t.k} className="space-y-2 rounded-md border border-[var(--line)] p-3">
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <b>{t.name}</b> <Badge tone={t.won == null ? "warn" : "neutral"}>{tierWonText(t)}</Badge>
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <TextField help="sheetGrade.name" name={`name_${t.k}`} defaultValue={t.name} disabled={!owner} />
                    <NumberField help="sheetGrade.won" name={`won_${t.k}`} unit="원" min={0} max={5_000_000} defaultValue={t.won} placeholder={t.won == null ? "아직 안 정함" : undefined} />
                    {t.k === "agree" && <NumberField help="sheetGrade.maxWon" name={`max_${t.k}`} unit="원" min={0} max={5_000_000} defaultValue={t.maxWon} />}
                  </div>
                  <TextAreaField help="sheetGrade.signs" name={`signs_${t.k}`} defaultValue={t.signs} rows={3} />
                </li>
              ))}
            </ul>
            <div className="grid gap-2 sm:grid-cols-2">
              <NumberField help="sheetGrade.puttyDepth" name="puttyDepthMm" unit="mm" min={0} max={50} defaultValue={grade.puttyDepthMm} />
              <NumberField help="sheetGrade.puttyWidth" name="puttyWidthCm" unit="cm" min={0} max={100} defaultValue={grade.puttyWidthCm} />
            </div>
            {owner ? <SubmitButton>단계표 저장</SubmitButton> : <Notice>판금 단계표는 대표가 바꿉니다.</Notice>}
          </AssistForm>
          {owner && (
            <form action={resetGradeAction} className="mt-3">
              <SubmitButton variant="secondary">가이드라인 처음 값으로</SubmitButton>
            </form>
          )}
        </Card>
        <Card title="사진 판독(시험) 설정" help={{ kind: "panel", id: "sheetGrade.lab" }}>
          <p className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            {lab.on ? <Badge tone="ok">켜짐</Badge> : <Badge>꺼짐</Badge>}
            {lab.hasKey ? <Badge tone="ok">키 있음</Badge> : <Badge tone="warn">키 없음</Badge>}
            <span>
              이번 달 {used} / {lab.monthMax}번
            </span>
            <Link className="text-[var(--accent)]" href="/estimates/sheet-lab">
              시험 메뉴로 →
            </Link>
          </p>
          {owner ? (
            <AssistForm id="sheet-lab" action={saveLabAction} className="space-y-3">
              <CheckGroup help="sheetGrade.on" name="on" options={[{ value: "1", label: "사진 판독 시험 켜기" }]} defaultChecked={lab.on ? ["1"] : []} />
              <TextField help="sheetGrade.apiKey" name="apiKey" type="password" autoComplete="off" spellCheck={false} placeholder={lab.hasKey ? "넣어 둔 키 그대로(바꿀 때만 넣기, 지우려면 -)" : "sk-ant-…"} />
              <SelectField help="sheetGrade.model" name="model" defaultValue={lab.model} options={Object.entries(LAB_MODELS).map(([value, m]) => ({ value, label: m.label }))} />
              <div className="grid gap-2 sm:grid-cols-3">
                <NumberField help="sheetGrade.monthMax" name="monthMax" unit="번" min={0} max={10_000} defaultValue={lab.monthMax} />
                <NumberField help="sheetGrade.photoMax" name="photoMax" unit="장" min={1} max={8} defaultValue={lab.photoMax} />
                <NumberField help="sheetGrade.usdKrw" name="usdKrw" unit="원" min={500} max={5000} defaultValue={lab.usdKrw} />
              </div>
              <SubmitButton>판독 설정 저장</SubmitButton>
            </AssistForm>
          ) : (
            <Notice>사진 판독 설정은 대표가 바꿉니다.</Notice>
          )}
          <p className="mt-3 text-xs text-[var(--muted)]">
            사진은 판독할 때 Anthropic(미국)으로 보냅니다. 번호판·사람 얼굴이 나오지 않게 손상 부위를 가까이 찍어 주세요.{" "}
            <Link className="text-[var(--accent)]" href="/settings/rules">
              규칙 한눈에
            </Link>
          </p>
        </Card>
      </Panels>
    </>
  );
}
