import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { BODY_PARTS, partLabel } from "@/modules/repair/body-map";
import { DETACH_RULE_MAX, loadDetachRules } from "@/modules/repair/detach-rules";
import { paintable } from "@/modules/repair/estimate-rules";
import { CheckGroup, SelectField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { buttonClass, Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { BasisTabs } from "../_basis-tabs";
import { detachRuleOpAction, saveDetachRuleAction } from "./actions";

/** 견적 자동 규칙(대표 2026-12-04 "모든 규칙은 설정에서 관리"): 진단 → 견적 줄을 만들 때 쓰는 규칙을 보고 고친다. 지금은 '도장할 때 함께 떼는 부품' */
export default async function EstimateRulesPage({ searchParams }: { searchParams: Promise<{ edit?: string; error?: string; notice?: string }> }) {
  const { edit, error, notice } = await searchParams;
  const user = await requireUser();
  const canEdit = can(user, "settings.edit");
  const { rules, saved } = await loadDetachRules(await getDb());
  const editing = canEdit ? (edit === "new" ? "new" : rules.find((r) => r.id === edit) ?? null) : null;
  const cur = editing && editing !== "new" ? editing : null;
  const paintOpts = BODY_PARTS.filter((b) => paintable(b.id)).map((b) => ({ value: b.id, label: partLabel(b.id) }));
  const partOpts = BODY_PARTS.map((b) => ({ value: b.id, label: partLabel(b.id) }));
  const listTitle = `도장할 때 함께 떼는 부품 ${rules.filter((r) => r.on).length}/${rules.length}`;
  return (
    <>
      <PageTitle help="settings.estimateRules" std="STD-03 4절" sub="진단에서 견적 줄을 저절로 만들 때 쓰는 규칙입니다. 앱에 숨은 기준 없이 여기서 보고 고칩니다.">
        견적 자동 규칙
      </PageTitle>
      <BasisTabs on="detach" />
      <div className="mb-4 space-y-2">
        <ErrorBox message={error} />
        {notice && <Notice>{notice}</Notice>}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] xl:items-start">
        <Card title={listTitle} help={{ kind: "panel", id: "set.detachRules" }}>
          {!saved && <p className="mb-2 text-sm text-[var(--muted)]">처음 규칙입니다(대표 2026-12-04). 하나라도 바꾸면 그때부터 바꾼 규칙을 씁니다.</p>}
          {rules.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                    <th className="py-1.5 pr-3 font-medium">도장하는 부위</th>
                    <th className="py-1.5 pr-3 font-medium">함께 떼는 부위(탈부착 줄)</th>
                    <th className="py-1.5 pr-3 font-medium">부분 도장</th>
                    <th className="py-1.5 pr-3 font-medium">상태</th>
                    {canEdit && <th className="py-1.5" />}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {rules.map((r) => (
                    <tr key={r.id} className={`${cur?.id === r.id ? "bg-[var(--accent-soft)]" : ""} ${r.on ? "" : "text-[var(--muted)]"}`}>
                      <td className="py-1.5 pr-3 font-medium whitespace-nowrap">{partLabel(r.paint)}</td>
                      <td className="py-1.5 pr-3">{r.detach.map(partLabel).join(", ")}</td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">{r.spot ? "넣음" : "안 넣음"}</td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">{r.on ? "켜짐" : "꺼짐"}</td>
                      {canEdit && (
                        <td className="py-1.5 text-right whitespace-nowrap">
                          <form action={detachRuleOpAction} className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <input type="hidden" name="id" value={r.id} />
                            <Link href={`/settings/estimate-rules?edit=${r.id}#edit`} className="text-[var(--accent)] hover:underline">
                              고치기
                            </Link>
                            <SubmitButton variant="secondary" name="op" value="toggle">
                              {r.on ? "끄기" : "켜기"}
                            </SubmitButton>
                            <SubmitButton variant="secondary" name="op" value="remove">
                              지우기
                            </SubmitButton>
                          </form>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-[var(--muted)]">규칙이 없습니다. 도장할 때 탈부착 줄이 저절로 들어가지 않습니다.</p>
          )}
          {canEdit && (
            <div className="mt-3 flex flex-wrap gap-2">
              {rules.length < DETACH_RULE_MAX && (
                <Link href="/settings/estimate-rules?edit=new#edit" className={buttonClass()}>
                  규칙 더하기
                </Link>
              )}
              {saved && (
                <form action={detachRuleOpAction}>
                  <SubmitButton variant="secondary" name="op" value="reset">
                    처음 규칙으로 되돌리기
                  </SubmitButton>
                </form>
              )}
            </div>
          )}
          {!canEdit && <p className="mt-2 text-sm">바꾸는 것은 대표가 합니다.</p>}
        </Card>
        <div id="edit">
          {editing ? (
            <Card title={cur ? "규칙 고치기" : "규칙 더하기"} help={{ kind: "panel", id: "set.detachRules" }}>
              <form action={saveDetachRuleAction} className="space-y-3">
                {cur && <input type="hidden" name="id" value={cur.id} />}
                <SelectField help="set.detachPaint" name="paint" required placeholder="고르기" defaultValue={cur?.paint} options={paintOpts} />
                <CheckGroup help="set.detachParts" name="detach" options={partOpts} defaultChecked={cur?.detach ?? []} />
                <CheckGroup help="set.detachSpot" name="spot" options={[{ value: "on", label: "부분 도장일 때도 넣기" }]} defaultChecked={!cur || cur.spot ? ["on"] : []} />
                <div className="flex flex-wrap gap-2">
                  <SubmitButton>저장</SubmitButton>
                  <Link href="/settings/estimate-rules" className={buttonClass("secondary")}>
                    닫기
                  </Link>
                </div>
              </form>
            </Card>
          ) : (
            <Card title="이렇게 쓰입니다" help={{ kind: "panel", id: "set.detachRules" }}>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-[var(--muted)]">
                <li>진단에서 그 부위를 판금+도장·도장만·교환+도장으로 고르면, 견적을 만들 때 함께 떼는 부위의 &lsquo;탈부착·재조립&rsquo; 줄이 저절로 들어갑니다.</li>
                <li>이미 그 부위를 떼는 줄이 있으면(탈부착 함께·탈부착 번호·교환) 한 번만 넣습니다.</li>
                <li>금액은 공임 기준표(업체 고객은 업체 단가표)의 &lsquo;탈부착(도장할 때)&rsquo; 단가입니다.</li>
                <li>필요 없는 차는 견적에서 그 줄을 지우면 됩니다. 규칙을 바꾸면 다음에 만드는 견적부터 씁니다.</li>
              </ol>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
