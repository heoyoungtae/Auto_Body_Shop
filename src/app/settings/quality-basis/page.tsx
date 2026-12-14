// 설정 › 품질·안전 기준(대표 2026-12-04 "앱 안에 들어 있는 기준을 모두 설정으로", 5묶음).
// 3정5S 구역 이름·일일 점검 항목, 고객 만족도 설문 문항, 화학물질 분류별 기본 보호구, 품질·안전 숫자 기준(정책값)을 보고 고친다.
// 5S 월간 평가 항목·점수, 불만 분류, 보호구 목록, 공구 점검 결과는 기록·집계와 묶여 있어 보기만 한다.
import Link from "@/app/_link";
import { inArray } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { appUser } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { CATEGORIES, SURVEY_QUESTIONS } from "@/modules/cs/rules";
import { TOOL_CHECK } from "@/modules/equipment/rules";
import { DEFAULT_POLICY, loadPolicy, type PolicyKey } from "@/modules/platform/policy";
import { notUsedYet } from "@/modules/platform/policy-meta";
import { seoulDateTime } from "@/modules/platform/time";
import { DAILY_MAX, DEFAULT_QUALITY_BASIS, type QualityBasis } from "@/modules/quality/quality-basis";
import { isDefaultQuality, loadQualityBasis, qualityBasisHistory } from "@/modules/quality/quality-basis-store";
import { FIVE_S, SCORE_LABEL } from "@/modules/quality/rules";
import { PPE } from "@/modules/safety/rules";
import { AssistForm } from "../../_assist";
import { CheckGroup, TextAreaField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { buttonClass, Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { resetQualityAction, revertQualityAction, saveDailyAction, savePpeAction, saveSurveyAction, saveZonesAction } from "./actions";

const TABS = [
  { k: "", label: "3정5S" },
  { k: "survey", label: "설문 문항" },
  { k: "ppe", label: "기본 보호구" },
  { k: "numbers", label: "숫자 기준" },
  { k: "view", label: "보기만" },
  { k: "history", label: "바꾼 이력" },
] as const;

const NUMBER_GROUPS: { title: string; keys: PolicyKey[] }[] = [
  { title: "부적합", keys: ["nc.due_five_s", "nc.due_inspect", "nc.due_equipment", "nc.quick_repeat", "nc.quick_repeat_days", "nc.decision_hours", "nc.correction_days", "nc.effect_check_days"] },
  { title: "품질목표·문서", keys: ["qms.goal_miss_months", "qms.goal_snapshot_day", "qms.goal_overrun_pct", "qms.doc_review_days", "qms.corr_due_days"] },
  { title: "고객 설문·불만", keys: ["survey.delay_days", "survey.open_days", "survey.complaint_threshold", "survey.repeat_per_quarter", "complaint.ack_business_days", "complaint.reply_days"] },
  { title: "3정5S", keys: ["five_s.nc_threshold", "five_s.cleanup_minutes", "five_s.red_tag_days"] },
  { title: "안전·제안", keys: ["risk.owner_alert_score", "risk.ha_measure_score", "risk.inc_report_hours", "proposal.reply_days"] },
];

export default async function QualityBasisPage({ searchParams }: { searchParams: Promise<{ tab?: string; error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const canEdit = can(user, "settings.edit");
  const qb = await loadQualityBasis(await getDb());
  const tab = TABS.some((t) => t.k === q.tab) ? (q.tab as string) : "";
  return (
    <>
      <PageTitle help="settings.qualityBasis" std="STD-06·08·09" sub={`3정5S 구역·일일 점검 항목, 고객 설문 문항, 화학물질 기본 보호구, 품질·안전 숫자 기준을 보고 고칩니다.${canEdit ? "" : " 바꾸는 것은 대표가 합니다."}`}>
        품질·안전 기준
      </PageTitle>
      <nav className="no-print mb-4 flex flex-wrap gap-1.5" aria-label="품질·안전 기준 탭">
        {TABS.map((t) => (
          <Link key={t.k} href={t.k ? `/settings/quality-basis?tab=${t.k}` : "/settings/quality-basis"} className={buttonClass(t.k === tab ? "primary" : "secondary")} aria-current={t.k === tab ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
      <div className="mb-3 space-y-2">
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
      </div>
      {tab === "" && <FiveSCards qb={qb} canEdit={canEdit} />}
      {tab === "survey" && <SurveyCard qb={qb} canEdit={canEdit} />}
      {tab === "ppe" && <PpeCard qb={qb} canEdit={canEdit} />}
      {tab === "numbers" && <NumbersCard canEdit={canEdit} />}
      {tab === "view" && <ViewCards />}
      {tab === "history" && <HistoryCard canEdit={canEdit} />}
    </>
  );
}

function ResetForm({ which, label }: { which: string; label: string }) {
  return (
    <form action={resetQualityAction} className="mt-2">
      <input type="hidden" name="which" value={which} />
      <SubmitButton variant="secondary">{label}</SubmitButton>
    </form>
  );
}

function FiveSCards({ qb, canEdit }: { qb: QualityBasis; canEdit: boolean }) {
  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <Card title="구역 이름" help={{ kind: "panel", id: "set.qbZones" }}>
        <p className="mb-2 text-xs text-[var(--muted)]">기호(A~H)는 점검 기록·설비 자리와 묶여 있어 그대로이고 이름만 고칩니다. 5S·설비·사고 보고 화면이 같은 이름을 씁니다.</p>
        {canEdit ? (
          <AssistForm id="qb-zones" action={saveZonesAction} className="space-y-2">
            <div className="fld-half">
              {Object.entries(qb.zones).map(([k, v]) => (
                <TextField key={k} help="qb.zone" name={`zone_${k}`} label={`${k} 구역`} required maxLength={20} defaultValue={v} placeholder={DEFAULT_QUALITY_BASIS.zones[k as keyof QualityBasis["zones"]]} />
              ))}
            </div>
            <SubmitButton>구역 이름 저장</SubmitButton>
          </AssistForm>
        ) : (
          <p className="text-sm">{Object.entries(qb.zones).map(([k, v]) => `${k} ${v}`).join(" · ")}</p>
        )}
        {canEdit && !isDefaultQuality(qb, "zones") && <ResetForm which="zones" label="구역 이름을 처음 값으로" />}
      </Card>
      <Card title="일일 점검 항목(F-08-05)" help={{ kind: "panel", id: "set.qbDaily" }}>
        <p className="mb-2 text-xs text-[var(--muted)]">구역 담당이 매일 작업 끝에 ○·×로 확인하는 항목입니다. 한 줄에 하나, {DAILY_MAX}개까지. 지난 점검은 그때 항목 그대로 남습니다.</p>
        {canEdit ? (
          <AssistForm id="qb-daily" action={saveDailyAction} className="space-y-2">
            <TextAreaField help="qb.daily" name="daily" required rows={Math.min(DAILY_MAX, qb.daily.length + 1)} defaultValue={qb.daily.join("\n")} />
            <SubmitButton>점검 항목 저장</SubmitButton>
          </AssistForm>
        ) : (
          <ol className="list-decimal pl-5 text-sm">
            {qb.daily.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ol>
        )}
        {canEdit && !isDefaultQuality(qb, "daily") && <ResetForm which="daily" label="점검 항목을 처음 값으로" />}
      </Card>
    </div>
  );
}

function SurveyCard({ qb, canEdit }: { qb: QualityBasis; canEdit: boolean }) {
  return (
    <div className="max-w-4xl">
      <Card title="만족도 설문 문항(F-06-01)" help={{ kind: "panel", id: "set.qbSurvey" }}>
        <p className="mb-2 text-xs text-[var(--muted)]">문항 수와 낮은 점수 때 접수하는 불만 분류는 월간 평균·불만 집계와 묶여 있어 그대로이고 글만 고칩니다. 같은 뜻을 다르게 묻도록 고치면 지난 달과 비교가 어긋나니 말만 다듬으세요.</p>
        {canEdit ? (
          <AssistForm id="qb-survey" action={saveSurveyAction} className="space-y-2">
            {qb.survey.map((t, i) => (
              <TextField key={i} help="qb.surveyQ" name={`q${i}`} label={`${i + 1}. 낮으면 '${CATEGORIES[SURVEY_QUESTIONS[i].category]}' 불만`} required maxLength={80} defaultValue={t} />
            ))}
            <SubmitButton>설문 문항 저장</SubmitButton>
          </AssistForm>
        ) : (
          <ol className="list-decimal pl-5 text-sm">
            {qb.survey.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ol>
        )}
        {canEdit && !isDefaultQuality(qb, "survey") && <ResetForm which="survey" label="설문 문항을 처음 값으로" />}
      </Card>
    </div>
  );
}

function PpeCard({ qb, canEdit }: { qb: QualityBasis; canEdit: boolean }) {
  const cats = Object.keys(qb.ppe);
  return (
    <div>
      <Card title="화학물질 분류별 기본 보호구" help={{ kind: "panel", id: "set.qbPpe" }}>
        <p className="mb-2 text-xs text-[var(--muted)]">화학물질을 등록할 때 분류를 고르면 이 보호구가 미리 체크됩니다(그 물질에서 더하거나 뺄 수 있음). 이미 등록한 물질은 그대로입니다.</p>
        {canEdit ? (
          <AssistForm id="qb-ppe" action={savePpeAction} className="space-y-3">
            <div className="grid gap-x-4 md:grid-cols-2 2xl:grid-cols-3">
              {cats.map((c, i) => (
                <CheckGroup key={c} help="qb.ppe" name={`ppe_${i}`} label={c} options={PPE.map((p) => ({ value: p, label: p }))} defaultChecked={qb.ppe[c]} />
              ))}
            </div>
            <SubmitButton>기본 보호구 저장</SubmitButton>
          </AssistForm>
        ) : (
          <ul className="divide-y divide-[var(--line)] text-sm">
            {cats.map((c) => (
              <li key={c} className="py-1">
                <b>{c}</b> <span className="text-[var(--muted)]">{qb.ppe[c].join(", ") || "없음"}</span>
              </li>
            ))}
          </ul>
        )}
        {canEdit && !isDefaultQuality(qb, "ppe") && <ResetForm which="ppe" label="기본 보호구를 처음 값으로" />}
      </Card>
    </div>
  );
}

async function NumbersCard({ canEdit }: { canEdit: boolean }) {
  const p = await loadPolicy(await getDb());
  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      {NUMBER_GROUPS.map((g) => (
        <Card key={g.title} title={`${g.title} 숫자 기준`} help={{ kind: "panel", id: "set.qbNumbers" }}>
          <ul className="divide-y divide-[var(--line)] text-sm">
            {g.keys.map((k) => {
              const d = DEFAULT_POLICY[k];
              return (
                <li key={k} className="flex items-center justify-between gap-2 py-1.5">
                  <span className="min-w-0">
                    {d.label}
                    {p[k] !== d.value && <span className="ml-1 text-xs text-[var(--muted)]">(처음 {d.value})</span>}
                    {notUsedYet(k) && <span className="ml-1 text-xs text-[var(--muted)]" title="바꿔도 앱의 계산·알림이 달라지지 않습니다">· 앱이 아직 안 씀</span>}
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <b className="tabular-nums">
                      {p[k].toLocaleString("ko-KR")}
                      <span className="ml-0.5 font-normal text-[var(--muted)]">{d.unit}</span>
                    </b>
                    {canEdit && (
                      <Link href={`/settings/policies?key=${k}`} className={buttonClass("secondary")} aria-label={`${d.label} 고치기`} title="정책값에서 고치기">
                        ✎
                      </Link>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
      <p className="text-xs text-[var(--muted)] xl:col-span-2">숫자 기준은 정책값에 있어 바꾸면 시행일·이력이 남습니다. 품질목표 목표값은 <Link href="/qms/goals" className="underline">품질목표</Link> 화면에서 정합니다.</p>
    </div>
  );
}

function ViewCards() {
  return (
    <div className="grid items-start gap-4 md:grid-cols-2">
      <Card title="5S 월간 평가 항목·점수" help={{ kind: "panel", id: "set.qbView" }}>
        <p className="text-sm">{FIVE_S.map((f) => f.label).join(" · ")}</p>
        <p className="mt-1 text-xs text-[var(--muted)]">항목마다 {Object.values(SCORE_LABEL).join(" / ")}, 합 100점. 품질목표 '3정5S 점수'와 부적합 기준(숫자 기준 탭)이 이 합계를 씁니다.</p>
      </Card>
      <Card title="불만 분류·보호구·공구 점검 결과" help={{ kind: "panel", id: "set.qbView" }}>
        <p className="text-sm">불만: {Object.values(CATEGORIES).join(" · ")}</p>
        <p className="mt-1 text-sm">보호구: {PPE.join(" · ")}</p>
        <p className="mt-1 text-sm">공구 점검: {Object.values(TOOL_CHECK).join(" · ")}</p>
        <p className="mt-2 text-xs text-[var(--muted)]">불만 집계·경영 검토, 화학물질 기록(MSDS), 공구 대장과 묶여 있어 보기만 합니다.</p>
      </Card>
    </div>
  );
}

async function HistoryCard({ canEdit }: { canEdit: boolean }) {
  const db = await getDb();
  const hs = await qualityBasisHistory(db);
  const ids = [...new Set(hs.map((h) => h.by))];
  const names = new Map((ids.length ? await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, ids)) : []).map((u) => [u.id, u.name]));
  return (
    <div className="max-w-3xl">
      <Card title="품질·안전 기준 바꾼 이력" help={{ kind: "panel", id: "set.qbHistory" }}>
        {hs.length ? (
          <ul className="divide-y divide-[var(--line)] text-sm">
            {hs.map((h) => (
              <li key={h.at} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span>
                  <span className="text-[var(--muted)] tabular-nums">{seoulDateTime(h.at)}</span> {names.get(h.by) ?? ""} · {h.what}
                </span>
                {canEdit && (
                  <form action={revertQualityAction}>
                    <input type="hidden" name="at" value={h.at} />
                    <SubmitButton variant="secondary">이 바꿈 되돌리기</SubmitButton>
                  </form>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--muted)]">아직 바꾼 적이 없습니다(처음 값 그대로). 숫자 기준을 바꾼 이력은 정책값 화면에 있습니다.</p>
        )}
      </Card>
    </div>
  );
}
