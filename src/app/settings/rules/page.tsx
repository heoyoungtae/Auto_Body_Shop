// 규칙 한눈에(대표 2026-12-04 "내장된 기준은 알 수 없으므로 모든 규칙은 설정에서 관리"): 앱이 따르는 규칙이 어디서 정해지는지 한 목록으로.
// 초록=설정에서 고침, 회색=아직 앱 안에 박힘(옮길 묶음), 보라=보기만(법령·차 그림에 묶임). 견적 기준은 처음 값에서 바꿨는지도 보인다.
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { isDefaultBasis, loadBasis } from "@/modules/repair/estimate-basis-store";
import { loadDetachRules } from "@/modules/repair/detach-rules";
import { isDefaultWork, loadWorkBasis } from "@/modules/repair/work-basis-store";
import { isDefaultMoney, loadMoneyBasis } from "@/modules/purchase/money-basis-store";
import { isDefaultPeople, loadPeopleBasis } from "@/modules/staff/people-basis-store";
import { isDefaultQuality, loadQualityBasis } from "@/modules/quality/quality-basis-store";
import { RULE_BUNDLES, RULE_GROUPS, RULE_STATES, RULES, ruleCounts, type RuleGroup } from "@/modules/platform/rule-index";
import { requireUser } from "../../_lib/session";
import { Badge, buttonClass, Card, PageTitle } from "../../_ui";

export default async function RulesPage({ searchParams }: { searchParams: Promise<{ g?: string }> }) {
  const q = await searchParams;
  await requireUser();
  const g = q.g && q.g in RULE_GROUPS ? (q.g as RuleGroup) : null;
  const db = await getDb();
  const [basis, detach, wb, mb, pb, qb] = await Promise.all([loadBasis(db), loadDetachRules(db), loadWorkBasis(db), loadMoneyBasis(db), loadPeopleBasis(db), loadQualityBasis(db)]);
  const changed: Record<string, boolean> = {
    partOrder: !isDefaultBasis(basis, "partOrder"),
    catOrder: !isDefaultBasis(basis, "catOrder"),
    calc: !isDefaultBasis(basis, "calc"),
    detach: detach.saved,
    procChecks: !isDefaultWork(wb, "procs"),
    inspect: !isDefaultWork(wb, "inspect"),
    intake: !isDefaultWork(wb, "bodyNotes") || !isDefaultWork(wb, "devices"),
    bankWords: !isDefaultMoney(mb, "bankWords"),
    smsWords: !isDefaultMoney(mb, "smsWords"),
    receipt: !isDefaultMoney(mb, "receipt"),
    evalItems: !isDefaultMoney(mb, "evalItems"),
    tradeWords: !isDefaultMoney(mb, "tradeWords"),
    assign: !isDefaultPeople(pb, "processSkill") || !isDefaultPeople(pb, "assignPool") || !isDefaultPeople(pb, "assignOrder"),
    onboard: !isDefaultPeople(pb, "onboard"),
    reviewItems: !isDefaultPeople(pb, "review") || !isDefaultPeople(pb, "exit"),
    lineCat: !isDefaultBasis(basis, "catWords"),
    lineCatRules: !isDefaultBasis(basis, "catRules"),
    codeCat: !isDefaultBasis(basis, "codeCats"),
    bodyType: !isDefaultBasis(basis, "bodyWords"),
    fiveS: !isDefaultQuality(qb, "zones") || !isDefaultQuality(qb, "daily"),
    survey: !isDefaultQuality(qb, "survey"),
    ppe: !isDefaultQuality(qb, "ppe"),
  };
  const list = g ? RULES.filter((r) => r.g === g) : RULES;
  const n = ruleCounts();
  return (
    <>
      <PageTitle
        help="settings.rules"
        sub="앱이 따르는 규칙이 어디서 정해지는지 한눈에 봅니다. 대표 원칙(2026-12-04): 앱 안에 박힌 기준은 알 수 없으므로 모든 규칙은 설정에서 관리합니다."
        actions={
          <a href="/api/rules-index" className={buttonClass("secondary")} download>
            엑셀로 받기
          </a>
        }
      >
        규칙 한눈에
      </PageTitle>
      <nav className="no-print mb-3 flex flex-wrap gap-1.5" aria-label="분야">
        <Link href="/settings/rules" className={buttonClass(g ? "secondary" : "primary")} aria-current={g ? undefined : "page"}>
          전체
        </Link>
        {Object.entries(RULE_GROUPS).map(([k, label]) => (
          <Link key={k} href={`/settings/rules?g=${k}`} className={buttonClass(g === k ? "primary" : "secondary")} aria-current={g === k ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <Card title="규칙 목록" help={{ kind: "panel", id: "set.ruleIndex" }}>
        <p className="mb-2 text-xs text-[var(--muted)]">
          설정에서 고침 {n.settings} · 앱 안에 박힘 {n.builtin}(묶음 차례로 설정에 옮김) · 보기만 {n.view}. 상태 글자(종류 이름)·단계 이름처럼 규칙이 아닌 이름은 넣지 않았습니다.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                <th className="py-1.5 pr-3 font-medium">분야</th>
                <th className="py-1.5 pr-3 font-medium">규칙</th>
                <th className="py-1.5 pr-3 font-medium">지금</th>
                <th className="py-1.5 pr-3 font-medium">고치는 곳</th>
                <th className="py-1.5 font-medium whitespace-nowrap">옮길 묶음</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {list.map((r) => {
                const st = RULE_STATES[r.state];
                const where = r.href ? (
                  <Link href={r.href} className="text-[var(--accent)] hover:underline">
                    {r.where}
                  </Link>
                ) : (
                  <span className="text-[var(--muted)]">{r.where}</span>
                );
                return (
                  <tr key={r.k} className="align-top">
                    <td className="py-1.5 pr-3 whitespace-nowrap text-[var(--muted)]">{RULE_GROUPS[r.g]}</td>
                    <td className="py-1.5 pr-3">
                      {r.name}
                      {changed[r.k] && <span className="ml-1.5 text-xs text-[var(--warn)]">처음 값에서 바꿈</span>}
                      {r.note && <div className="text-xs text-[var(--muted)]">{r.note}</div>}
                    </td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </td>
                    <td className="py-1.5 pr-3">{where}</td>
                    <td className="py-1.5 whitespace-nowrap" title={r.bundle ? RULE_BUNDLES[r.bundle] : undefined}>
                      {r.bundle && r.state === "builtin" ? `${r.bundle} · ${RULE_BUNDLES[r.bundle]}` : r.bundle ? `${r.bundle}` : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
