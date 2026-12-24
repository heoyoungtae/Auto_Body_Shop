import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { BODY_PARTS, partLabel } from "@/modules/repair/body-map";
import { inArray } from "drizzle-orm";
import { appUser, customer } from "@/db/schema";
import { defaultState, DETACH_RULE_MAX, isDefaultRule, loadDetachRules, loadRuleRequests, PICK_ITEM_CODES, resetPreview, subsText, whenText } from "@/modules/repair/detach-rules";
import { laborCatalog } from "@/modules/repair/labor-store";
import { lineNameOf } from "@/modules/repair/labor";
import { seoulDateTime } from "@/modules/platform/time";
import { BUILTIN_FIXED, BUILTIN_RULES, DEFAULT_DETACH_RULES, RULE_WHEN, whenOf } from "@/modules/repair/estimate-rules";
import { CheckGroup, PartPairPick, SelectField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { buttonClass, Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { BasisTabs } from "../_basis-tabs";
import { builtinAction, decideRuleAction, detachRuleOpAction, learnedOpAction, pairOnceAction, saveDetachRuleAction } from "./actions";
import { LEARNED_DROP_OFF, loadLearned } from "@/modules/repair/learned-lines";

/** 견적 자동 규칙(대표 2026-12-04 "모든 규칙은 설정에서 관리"): 진단 → 견적 줄을 만들 때 쓰는 규칙을 보고 고친다. 지금은 '작업할 때 함께 떼는 부품'(규칙마다 판금+도장·도장만·교환·탈부착만 중 고름) */
export default async function EstimateRulesPage({ searchParams }: { searchParams: Promise<{ edit?: string; reset?: string; error?: string; notice?: string }> }) {
  const { edit, reset, error, notice } = await searchParams;
  const user = await requireUser();
  const canEdit = can(user, "settings.edit");
  const db = await getDb();
  const [{ rules, saved, pairOnce, builtin }, reqs, catalog, learned] = await Promise.all([loadDetachRules(db), loadRuleRequests(db), laborCatalog(db), loadLearned(db)]);
  // 함께 넣는 세트·작은 부품(공임 기준표 항목, 대표 2026-12-16 "세트로 설정에")
  const pickOpts = PICK_ITEM_CODES.map((code) => catalog.find((d) => d.code === code)).filter((d): d is NonNullable<typeof d> => !!d).map((d) => ({ value: d.code, label: `${lineNameOf(d)}${d.kind === "price" ? ` ${d.value.toLocaleString("ko-KR")}원` : ""}` }));
  // 업체 규칙·요청한 사람 이름
  const rateIds = [...new Set(rules.map((r) => r.rate).filter((x): x is string => !!x))];
  const rateName = new Map((rateIds.length ? await db.select({ id: customer.id, name: customer.name }).from(customer).where(inArray(customer.id, rateIds)) : []).map((c) => [c.id, c.name]));
  const byIds = [...new Set(reqs.map((q) => q.by))];
  const byName = new Map((byIds.length ? await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, byIds)) : []).map((u) => [u.id, u.name]));
  const editing = canEdit ? (edit === "new" ? "new" : rules.find((r) => r.id === edit) ?? null) : null;
  const cur = editing && editing !== "new" ? editing : null;
  const paintOpts = BODY_PARTS.map((b) => ({ value: b.id, label: partLabel(b.id) }));
  // 함께 떼는 부위 고르기: 가운데 부위는 칩 한 줄, 좌우 부위는 운전석·조수석 나란히(대표 2026-12-04 "규칙 더하기 정돈"). 탈부착에 자주 쓰는 램프·펜더부터
  const center = BODY_PARTS.filter((b) => !/^[lr]_/.test(b.id)).map((b) => ({ value: b.id, label: partLabel(b.id) }));
  const PAIR_FIRST = ["headlamp", "taillamp", "f_fender", "quarter", "mirror", "f_door", "r_door", "sill"];
  const pairs = BODY_PARTS.filter((b) => b.id.startsWith("l_"))
    .map((b) => ({ key: b.id.slice(2), label: b.label.replace(/^왼쪽\s*/, ""), l: b.id, r: `r_${b.id.slice(2)}` }))
    .sort((a, b) => (PAIR_FIRST.indexOf(a.key) + 1 || 99) - (PAIR_FIRST.indexOf(b.key) + 1 || 99));
  const ICON = "inline-flex size-8 items-center justify-center rounded-md hover:bg-[var(--accent-soft)]";
  // 처음 값으로 되돌리기(대표 2026-12-16 "각 규칙에, 현재 설정과 기본설정을 보여주고 확인받아야"): 바로 바꾸지 않고 견준 표를 보인 뒤 한 번 더 누름
  const builtinNames = Object.fromEntries(BUILTIN_RULES.map((b) => [b.key, `${b.paint} ${b.when} → ${b.adds}`])) as Record<(typeof BUILTIN_RULES)[number]["key"], string>;
  const resetId = canEdit && reset && (reset === "all" || DEFAULT_DETACH_RULES.some((d) => d.id === reset)) ? reset : null;
  const resetRows = resetId ? resetPreview(rules, builtin, resetId, builtinNames) : [];
  const KIND = { same: "그대로", changed: "바뀜", add: "다시 넣음", drop: "빠짐" } as const;
  const learnedTitle = `차종별 배운 줄 ${learned.filter((l) => l.on).length}/${learned.length}`;
  const listTitle = `작업할 때 함께 떼는 부품 ${rules.filter((r) => r.on).length}/${rules.length}`;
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
                    <th className="py-1.5 pr-3 font-medium">작업 부위</th>
                    <th className="py-1.5 pr-3 font-medium">작업</th>
                    <th className="py-1.5 pr-3 font-medium">함께 떼는 부위·넣는 작업</th>
                    {canEdit && <th className="py-1.5" />}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {rules.map((r) => (
                    <tr key={r.id} className={`${cur?.id === r.id ? "bg-[var(--accent-soft)]" : ""} ${r.on ? "" : "text-[var(--muted)]"}`}>
                      <td className="py-1.5 pr-3 font-medium whitespace-nowrap">
                        {r.models?.length ? <span className="mr-1 rounded border border-[var(--accent)] px-1 text-xs font-normal text-[var(--accent)]">{r.models.join("·")}만</span> : null}
                        {partLabel(r.paint)}
                        {subsText(r)}
                        {!r.on && <span className="ml-1 rounded border border-[var(--line)] px-1 text-xs font-normal">꺼짐</span>}
                      </td>
                      <td className="py-1.5 pr-3">
                        {whenText(r)}
                        {!r.spot && <span className="text-xs text-[var(--muted)]"> (부분 도장 빼고)</span>}
                      </td>
                      <td className="py-1.5 pr-3">
                        {[r.detach.length ? `${r.detach.map(partLabel).join(", ")} 탈부착` : "", ...(r.items ?? []).map((i) => `'${i.name}'`)].filter(Boolean).join(", ")}
                        {r.rate && <span className="ml-1 rounded border border-[var(--line)] px-1 text-xs text-[var(--muted)]">{rateName.get(r.rate) ?? "업체"} 견적만</span>}
                      </td>
                      {canEdit && (
                        <td className="py-1.5 text-right whitespace-nowrap">
                          {/* 글자 단추 대신 아이콘(대표 선호), 마우스를 올리면 리본으로 뜻을 보인다 */}
                          <form action={detachRuleOpAction} className="inline-flex items-center justify-end gap-0.5">
                            <input type="hidden" name="id" value={r.id} />
                            <Link href={`/settings/estimate-rules?edit=${r.id}#edit`} aria-label="고치기" data-tip="고치기" className={ICON}>
                              ✎
                            </Link>
                            {saved && defaultState(rules, r.id) === "changed" && (
                              <Link href={`/settings/estimate-rules?reset=${r.id}#reset`} aria-label="처음 값으로" data-tip="처음 값으로(지금과 견줘 보고 되돌림)" className={ICON}>
                                ↺
                              </Link>
                            )}
                            <button type="submit" name="op" value="toggle" aria-label={r.on ? "끄기" : "켜기"} data-tip={r.on ? "끄기(지우지 않고 잠시 쓰지 않음)" : "다시 켜기"} className={`${ICON} ${r.on ? "text-[var(--ok)]" : "text-[var(--muted)]"}`}>
                              {r.on ? "●" : "○"}
                            </button>
                            {/* 처음 규칙은 지우기 없음(대표 2026-12-16 "기본 항목은 삭제가 없어야"), 끄기·처음 값으로만 */}
                            {isDefaultRule(r.id) ? (
                              <span aria-hidden className={ICON} />
                            ) : (
                              <button type="submit" name="op" value="remove" aria-label="지우기" data-tip="지우기" className={`${ICON} text-[var(--danger)]`}>
                                ✕
                              </button>
                            )}
                          </form>
                        </td>
                      )}
                    </tr>
                  ))}
                  {/* 앱 기본(대표 2026-12-16 "앱에 박혀 있으면 무엇이 작동하는지 모르고 또 중복될 수 있다"): 견적에 저절로 들어가는 것은 모두 이 표에 보인다 */}
                  {BUILTIN_RULES.map((b) => (
                    <tr key={b.key} className={builtin[b.key] ? "" : "text-[var(--muted)]"}>
                      <td className="py-1.5 pr-3 font-medium whitespace-nowrap">
                        <span className="mr-1 rounded border border-[var(--line)] px-1 text-xs font-normal text-[var(--muted)]">앱 기본</span>
                        {b.paint}
                        {!builtin[b.key] && <span className="ml-1 rounded border border-[var(--line)] px-1 text-xs font-normal">꺼짐</span>}
                      </td>
                      <td className="py-1.5 pr-3">{b.when}</td>
                      <td className="py-1.5 pr-3">{b.adds}</td>
                      {canEdit && (
                        <td className="py-1.5 text-right whitespace-nowrap">
                          <form action={builtinAction} className="inline-flex items-center justify-end gap-0.5">
                            <input type="hidden" name="key" value={b.key} />
                            <button type="submit" aria-label={builtin[b.key] ? "끄기" : "켜기"} data-tip={builtin[b.key] ? "끄기" : "다시 켜기"} className={`${ICON} ${builtin[b.key] ? "text-[var(--ok)]" : "text-[var(--muted)]"}`}>
                              {builtin[b.key] ? "●" : "○"}
                            </button>
                          </form>
                        </td>
                      )}
                    </tr>
                  ))}
                  {BUILTIN_FIXED.map((b) => (
                    <tr key={b.when}>
                      <td className="py-1.5 pr-3 font-medium whitespace-nowrap">
                        <span className="mr-1 rounded border border-[var(--line)] px-1 text-xs font-normal text-[var(--muted)]">앱 기본</span>
                        {b.paint}
                      </td>
                      <td className="py-1.5 pr-3">{b.when}</td>
                      <td className="py-1.5 pr-3">
                        {b.adds}
                        <span className="ml-1 text-xs text-[var(--muted)]">(진단에서 고름)</span>
                      </td>
                      {canEdit && <td />}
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
                <Link href="/settings/estimate-rules?reset=all#reset" className={buttonClass("secondary")}>
                  처음 규칙으로 되돌리기
                </Link>
              )}
            </div>
          )}
          {/* 좌우 램프 한 값(대표 2026-12-04 "한쪽이든 양쪽이든 3만원") */}
          <form action={pairOnceAction} className="mt-3 flex flex-wrap items-end gap-2 border-t border-[var(--line)] pt-3">
            <CheckGroup help="set.detachPairOnce" name="on" options={[{ value: "on", label: "좌우 램프는 한쪽이든 양쪽이든 한 줄·한 값" }]} defaultChecked={pairOnce ? ["on"] : []} />
            {canEdit && <SubmitButton variant="secondary">저장</SubmitButton>}
          </form>
          {!canEdit && <p className="mt-2 text-sm">바꾸는 것은 대표가 합니다.</p>}
        </Card>
        {/* 차종별 배운 줄(대표 2026-12-24 '바로 넣고 배운 줄 딱지') */}
        <div id="learned" className="scroll-mt-20 xl:col-span-2">
          <Card title={learnedTitle} help={{ kind: "panel", id: "set.learnedLines" }}>
            {learned.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                      <th className="py-1.5 pr-3 font-medium">차종</th>
                      <th className="py-1.5 pr-3 font-medium">작업 부위·작업</th>
                      <th className="py-1.5 pr-3 font-medium">넣는 줄</th>
                      <th className="py-1.5 pr-3 font-medium">배운 견적</th>
                      <th className="py-1.5 pr-3 font-medium">지움</th>
                      {canEdit && <th className="py-1.5" />}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {[...learned].sort((a, b) => a.model.localeCompare(b.model, "ko") || a.part.localeCompare(b.part)).map((l) => (
                      <tr key={l.id} className={l.on ? "" : "text-[var(--muted)]"}>
                        <td className="py-1.5 pr-3 font-medium whitespace-nowrap">
                          {l.model}
                          {!l.on && <span className="ml-1 rounded border border-[var(--line)] px-1 text-xs font-normal">{l.off === "auto" ? "두 번 지워 꺼짐" : "꺼짐"}</span>}
                        </td>
                        <td className="py-1.5 pr-3">
                          {partLabel(l.part)}
                          {l.sub ? `(${l.sub})` : ""} {RULE_WHEN[l.when]}
                        </td>
                        <td className="py-1.5 pr-3">
                          {l.item.name} {l.item.won.toLocaleString("ko-KR")}원
                        </td>
                        <td className="py-1.5 pr-3 whitespace-nowrap">{l.from}</td>
                        <td className="py-1.5 pr-3 whitespace-nowrap">
                          {l.drops.length}/{LEARNED_DROP_OFF}
                        </td>
                        {canEdit && (
                          <td className="py-1.5 text-right whitespace-nowrap">
                            <form action={learnedOpAction} className="inline-flex items-center justify-end gap-0.5">
                              <input type="hidden" name="id" value={l.id} />
                              <button type="submit" name="op" value="toggle" aria-label={l.on ? "끄기" : "켜기"} data-tip={l.on ? "끄기" : "다시 켜기(지운 횟수는 0부터)"} className={`${ICON} ${l.on ? "text-[var(--ok)]" : "text-[var(--muted)]"}`}>
                                {l.on ? "●" : "○"}
                              </button>
                              <button type="submit" name="op" value="remove" aria-label="지우기" data-tip="지우기" className={`${ICON} text-[var(--danger)]`}>
                                ✕
                              </button>
                            </form>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-[var(--muted)]">아직 배운 줄이 없습니다. 견적을 발급할 때 손으로 더한 탈부착 줄이 있으면 그 차종으로 배웁니다.</p>
            )}
          </Card>
        </div>
        {reqs.length > 0 && (
          <div id="requests" className="scroll-mt-20 xl:col-span-2">
            <Card title={`직원이 요청한 규칙 ${reqs.length}`} help={{ kind: "panel", id: "set.ruleRequests" }}>
              <ul className="divide-y divide-[var(--line)] text-sm">
                {reqs.map((q) => (
                  <li key={q.id} className="flex flex-wrap items-center gap-2 py-1.5">
                    <span className="min-w-0 flex-1">
                      {q.text}
                      <span className="block text-xs text-[var(--muted)]">
                        {byName.get(q.by) ?? "직원"} · {seoulDateTime(new Date(q.at))}
                        {q.link && (
                          <>
                            {" · "}
                            <Link href={q.link} className="text-[var(--accent)] hover:underline">
                              그 견적
                            </Link>
                          </>
                        )}
                      </span>
                    </span>
                    {canEdit && (
                      <form action={decideRuleAction} className="inline-flex gap-1.5">
                        <input type="hidden" name="id" value={q.id} />
                        <SubmitButton name="ok" value="1">
                          받아들이기
                        </SubmitButton>
                        <SubmitButton name="ok" value="0" variant="secondary">
                          물리기
                        </SubmitButton>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        )}
        {resetId && (
          <div id="reset" className="scroll-mt-20 xl:col-span-2">
            <Card title={resetId === "all" ? "처음 규칙으로 되돌리기: 지금과 견주기" : "처음 값으로 되돌리기: 지금과 견주기"} help={{ kind: "panel", id: "set.detachRules" }}>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                      <th className="py-1.5 pr-3 font-medium">규칙</th>
                      <th className="py-1.5 pr-3 font-medium">지금 설정</th>
                      <th className="py-1.5 pr-3 font-medium">처음 값</th>
                      <th className="py-1.5 font-medium">되돌리면</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {resetRows.map((x, i) => (
                      <tr key={i} className={x.kind === "same" ? "text-[var(--muted)]" : ""}>
                        <td className="py-1.5 pr-3 font-medium whitespace-nowrap">{x.what}</td>
                        <td className="py-1.5 pr-3">{x.now}</td>
                        <td className="py-1.5 pr-3">{x.first}</td>
                        <td className={`py-1.5 whitespace-nowrap ${x.kind === "drop" ? "text-[var(--danger)]" : x.kind === "same" ? "" : "font-medium text-[var(--accent)]"}`}>{KIND[x.kind]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <form action={detachRuleOpAction} className="mt-3 flex flex-wrap items-center gap-2">
                <input type="hidden" name="id" value={resetId} />
                <SubmitButton name="op" value={resetId === "all" ? "reset" : "reset1"}>
                  {resetId === "all" ? "모두 처음 값으로 되돌리기" : "이 규칙 처음 값으로 되돌리기"}
                </SubmitButton>
                <Link href="/settings/estimate-rules" className={buttonClass("secondary")}>
                  닫기
                </Link>
                {resetId === "all" && resetRows.some((x) => x.kind === "drop") && <span className="text-xs text-[var(--danger)]">&lsquo;빠짐&rsquo; 줄은 직접 더한 규칙이라 처음 값에 없어 지워집니다.</span>}
              </form>
            </Card>
          </div>
        )}
        <div id="edit" className={editing ? "xl:col-span-2" : undefined}>
          {editing ? (
            <Card title={cur ? "규칙 고치기" : "규칙 더하기"} help={{ kind: "panel", id: "set.detachRules" }}>
              <form action={saveDetachRuleAction} className="space-y-3">
                {cur && <input type="hidden" name="id" value={cur.id} />}
                <SelectField help="set.detachPaint" name="paint" required placeholder="고르기" defaultValue={cur?.paint} options={paintOpts} />
                <CheckGroup help="set.detachWhen" name="when" options={Object.entries(RULE_WHEN).map(([value, label]) => ({ value, label }))} defaultChecked={whenOf(cur ?? {})} />
                <PartPairPick help="set.detachParts" name="detach" center={center} pairs={pairs} defaultChecked={cur?.detach ?? []} />
                <CheckGroup help="set.detachItems" name="pick" options={pickOpts} defaultChecked={(cur?.items ?? []).map((i) => i.code ?? "").filter(Boolean)} />
                {/* 견적에서 '＋규칙으로' 저장한 다른 줄(대표 2026-12-16: 고치기 화면에 안 보여 헷갈림) — 보기만, 빼려면 견적의 '다음부터 안 넣기' 또는 규칙 지우기 */}
                {(() => {
                  const other = (cur?.items ?? []).filter((i) => !(i.code && (PICK_ITEM_CODES as readonly string[]).includes(i.code)));
                  return other.length ? (
                    <p className="rounded-md border border-[var(--line)] px-3 py-2 text-sm">
                      <span className="text-[var(--muted)]">견적에서 저장해 이 규칙이 함께 넣는 줄: </span>
                      {other.map((i) => `'${i.name}'`).join(", ")}
                      <span className="block text-xs text-[var(--muted)]">저장해도 그대로 남습니다. 같은 번호에 그 부위를 떼는 줄(교환 탈부착 등)이 이미 있으면 넣지 않습니다.</span>
                    </p>
                  ) : null;
                })()}
                <TextField help="set.detachModels" name="models" defaultValue={(cur?.models ?? []).join(", ")} maxLength={120} placeholder="예: 포터" />
                <TextField help="set.detachSubs" name="subs" defaultValue={(cur?.subs ?? []).join(", ")} maxLength={120} placeholder="예: 가니시, 클래딩, 스키드" />
                <CheckGroup help="set.detachSpot" name="spot" options={[{ value: "on", label: "부분 도장일 때도 넣기(도장 작업만)" }]} defaultChecked={!cur || cur.spot ? ["on"] : []} />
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
                <li>진단에서 그 부위의 수리 방법이 규칙에서 고른 작업(판금+도장·도장만·교환·탈부착만)이면, 견적을 만들 때 함께 떼는 부위의 &lsquo;탈부착&rsquo; 줄이 저절로 들어갑니다.</li>
                <li>이미 그 부위를 떼는 줄이 있으면(탈부착 함께·탈부착 번호·교환) 한 번만 넣습니다.</li>
                <li>&lsquo;앱 기본&rsquo; 줄도 이 표에 있습니다. 견적에 저절로 들어가는 것은 이 표가 전부입니다.</li>
                <li>세트(캐치/트림 등)를 고르면 그 번호에 세트 한 줄이 들어갑니다. 차종을 적은 규칙은 그 차종에만 씁니다.</li>
                <li>금액은 공임 기준표(업체 고객은 업체 단가표)의 &lsquo;탈부착(도장할 때)&rsquo; 단가입니다.</li>
                <li>필요 없는 차는 견적에서 그 줄을 지우면 됩니다. 규칙을 바꾸면 다음에 만드는 견적부터 씁니다.</li>
                <li>견적에서 손으로 더한 줄은 줄 옆 &lsquo;＋규칙으로&rsquo;로, 자동으로 들어간 줄을 빼고 싶으면 &lsquo;다음부터 안 넣기&rsquo;로 여기에 바로 넣습니다(대표 아닌 직원은 요청 → 위 &lsquo;직원이 요청한 규칙&rsquo;).</li>
              </ol>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
