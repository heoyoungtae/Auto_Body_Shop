import Link from "@/app/_link";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { customer, estimate, estimateLine, roDamage } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { partLabel } from "@/modules/repair/body-map";
import { mirrorPart } from "@/modules/repair/detach-rules";
import { DEFAULT_WHEN, isLineCategory, isRuleWhen, LINE_CATEGORIES, lineKeyOf, RULE_WHEN } from "@/modules/repair/estimate-rules";
import { ruleHistory } from "@/modules/repair/estimate";
import { isPart } from "@/modules/repair/body-map";
import { CheckGroup, TextField } from "../../../_input";
import { requireUser } from "../../../_lib/session";
import { SubmitButton } from "../../../_submit";
import { buttonClass, Card, ErrorBox, PageTitle } from "../../../_ui";
import { saveFromEstimateAction } from "./actions";
import { josa } from "@/modules/platform/josa";

type Q = { line?: string; back?: string; paint?: string; when?: string; code?: string; name?: string; cat?: string; won?: string; rate?: string; error?: string };

/** 견적에서 바로 규칙으로 저장(대표 결정 2026-12-07): 손으로 더한 줄(또는 배운 줄)을 견적 자동 규칙으로. 대표는 바로, 다른 직원은 요청 */
export default async function RuleFromEstimatePage({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  let paint = q.paint ?? "";
  let when: string[] = (q.when ?? "").split(",").filter(isRuleWhen);
  let item = { code: q.code || null, name: q.name ?? "", cat: q.cat && isLineCategory(q.cat) ? q.cat : "detach", won: Number(q.won) || 0 };
  let rate: string | null = q.rate || null;
  let back = q.back && q.back.startsWith("/") ? q.back : "/settings/estimate-rules";
  if (q.line) {
    const [l] = await db.select().from(estimateLine).where(eq(estimateLine.id, q.line));
    const [d] = l?.damageId ? await db.select().from(roDamage).where(eq(roDamage.id, l.damageId)) : [];
    const [e] = l ? await db.select().from(estimate).where(eq(estimate.id, l.estimateId)) : [];
    if (l && d && e) {
      paint = d.part;
      when = isRuleWhen(d.method) ? [d.method] : [];
      item = { code: l.laborCode, name: l.name, cat: isLineCategory(l.category) && l.category !== "part" ? l.category : "etc", won: l.laborWon };
      rate = e.rateCustomerId;
      back = `/repairs/${e.repairOrderId}/estimate/${e.id}#line-${l.id}`;
    }
  }
  if (!when.length) when = DEFAULT_WHEN;
  const [rc] = rate ? await db.select({ name: customer.name }).from(customer).where(eq(customer.id, rate)) : [];
  const ok = isPart(paint) && !!item.name;
  const hist = ok ? await ruleHistory(db, { paint, when, key: lineKeyOf({ laborCode: item.code, name: item.name }), rate }) : null;
  const mirror = ok ? mirrorPart(paint) : null;
  const owner = can(user, "settings.edit");
  return (
    <>
      <PageTitle help="settings.estimateRuleNew" crumbs={[{ label: "견적 자동 규칙", href: "/settings/estimate-rules" }]} sub="견적에서 손으로 더한 줄을 다음 견적부터 저절로 들어가게 합니다.">
        규칙으로 저장
      </PageTitle>
      <div className="mb-3">
        <ErrorBox message={q.error} />
      </div>
      {!ok ? (
        <Card title="규칙으로 만들 줄이 없습니다" help={{ kind: "panel", id: "set.ruleNew" }}>
          <p className="text-sm text-[var(--muted)]">진단 번호가 붙은 견적 줄에서 &lsquo;규칙으로&rsquo;를 눌러 오세요.</p>
        </Card>
      ) : (
        <Card title="규칙으로 저장" help={{ kind: "panel", id: "set.ruleNew" }}>
          <form action={saveFromEstimateAction} className="max-w-2xl space-y-3">
            <input type="hidden" name="paint" value={paint} />
            <input type="hidden" name="code" value={item.code ?? ""} />
            <input type="hidden" name="cat" value={item.cat} />
            <input type="hidden" name="won" value={String(item.won)} />
            <input type="hidden" name="rateId" value={rate ?? ""} />
            <input type="hidden" name="back" value={back} />
            <p className="text-sm">
              <b>{partLabel(paint)}</b>{josa(partLabel(paint), "을")} 아래 작업으로 고칠 때 → <b>{LINE_CATEGORIES[item.cat as keyof typeof LINE_CATEGORIES]}</b> 줄을 넣습니다
              {item.code ? <span className="text-[var(--muted)]"> (단가표 코드 {item.code}, 금액은 그 견적의 단가표대로)</span> : <span className="text-[var(--muted)]"> (단가표에 없는 줄이라 {item.won.toLocaleString("ko-KR")}원으로 넣음)</span>}.
            </p>
            <TextField help="set.ruleItemName" name="name" required defaultValue={item.name} maxLength={80} />
            <CheckGroup help="set.detachWhen" name="when" options={Object.entries(RULE_WHEN).map(([value, label]) => ({ value, label }))} defaultChecked={when} />
            <CheckGroup
              help="set.ruleOptions"
              name="opt"
              options={[
                { value: "spot", label: "부분 도장일 때도 넣기" },
                ...(mirror ? [{ value: "mirror", label: `반대쪽(${partLabel(mirror)})도 같이` }] : []),
                ...(rate ? [{ value: "rate", label: `${rc?.name ?? "이 업체"} 단가표 견적에서만` }] : []),
              ]}
              defaultChecked={["spot", ...(rate ? ["rate"] : [])]}
            />
            {hist && (
              <p className="rounded-md border border-[var(--line)] px-3 py-2 text-sm">
                지난 기록: {hist.cases ? <>이 부위를 이 작업으로 고친 견적 <b>{hist.cases}번</b> 가운데 <b>{hist.withLine}번</b> 이 줄이 들어갔습니다.</> : "이 부위를 이 작업으로 고친 지난 견적이 아직 없습니다."}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <SubmitButton>{owner ? "규칙으로 저장" : "대표에게 요청"}</SubmitButton>
              <Link href={back} className={buttonClass("secondary")}>
                돌아가기
              </Link>
            </div>
            {!owner && <p className="text-xs text-[var(--muted)]">규칙은 대표가 정합니다. 요청하면 대표에게 알림이 가고, 대표가 설정 › 견적 자동 규칙에서 받아들이면 다음 견적부터 들어갑니다.</p>}
          </form>
        </Card>
      )}
    </>
  );
}
