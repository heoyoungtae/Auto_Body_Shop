import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { BODY_PARTS, isPart, partLabel, SUB_PARTS } from "@/modules/repair/body-map";
import { loadSubParts, SUB_PART_MAX, subPartsOf } from "@/modules/repair/sub-parts";
import { AssistForm } from "../../_assist";
import { TextAreaField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { buttonClass, Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { saveAliasesAction, saveSubPartsAction, settleNewPartAction } from "./actions";
import { loadAliases, namesText, wordsText } from "@/modules/repair/sub-names";
import { listNewParts, listStoppedParts } from "@/modules/repair/new-parts";
import { HelpButton } from "../../_help-drawer";
import { AutoSubmit } from "../../money/accounts/ledger/auto-submit";
import { seoulDate } from "@/modules/platform/time";
import { loadWords } from "@/modules/partner/techbay-check";
import { BasisTabs } from "../_basis-tabs";

/** 새로 적은 부위 줄의 작은 단추(한 줄에 모으려고 기본 단추보다 낮게) */
const MINI = "inline-flex h-8 items-center rounded-md border border-[var(--line-strong)] px-2 text-xs font-medium hover:bg-[var(--surface-2)]";

/** 차 부위·세부 부위: 그림의 큰 부위는 고정이고, 그 안의 세부 부품 이름만 공업사가 더한다 */
export default async function BodyPartsPage({ searchParams }: { searchParams: Promise<{ part?: string; error?: string; notice?: string }> }) {
  const { part, error, notice } = await searchParams;
  const user = await requireUser();
  const canEdit = can(user, "diag.confirm");
  const db = await getDb();
  const [extras, words, fresh, stopped, aliases] = await Promise.all([loadSubParts(db), loadWords(db), listNewParts(db), listStoppedParts(db), loadAliases(db)]);
  const pick = canEdit && part && isPart(part) ? part : null;
  return (
    <>
      <PageTitle help="settings.bodyParts" std="STD-02 5절" sub="차 그림의 큰 부위 안에서 진단·견적에 쓰는 세부 부품 이름입니다. 기본 목록에 없는 부품을 부위별로 더합니다.">
        차 부위·세부 부위
      </PageTitle>
      <BasisTabs on="subparts" />
      <div className="mb-4 space-y-2">
        <ErrorBox message={error} />
        {notice && <Notice>{notice}</Notice>}
      </div>
      <div id="new-parts" className="mb-4">
        <Card title={`새로 적은 부위${fresh.length ? ` ${fresh.length}개` : ""}`} help={{ kind: "panel", id: "set.newParts" }}>
          {fresh.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                    <th className="py-1.5 pr-3 font-medium whitespace-nowrap">부위 › 적은 이름</th>
                    <th className="py-1.5 pr-3 text-right font-medium whitespace-nowrap">횟수</th>
                    <th className="py-1.5 pr-3 font-medium whitespace-nowrap">마지막</th>
                    {canEdit && (
                      <th className="py-1.5 font-medium">
                        <span className="inline-flex items-center gap-1">
                          정리
                          <HelpButton topic={{ kind: "field", id: "set.newPartTarget" }} name="정리" />
                        </span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {fresh.map((r) => (
                    <tr key={`${r.part}:${r.name}`} className="align-middle">
                      <td className="py-1 pr-3">
                        <b>{partLabel(r.part)}</b> › {r.name}
                      </td>
                      <td className="py-1 pr-3 text-right tabular-nums">{r.uses}</td>
                      <td className="py-1 pr-3 whitespace-nowrap">{r.lastAt ? seoulDate(r.lastAt) : "—"}</td>
                      {canEdit && (
                        <td className="py-1">
                          <div className="flex flex-wrap items-center gap-1">
                            <form action={settleNewPartAction} className="flex items-center gap-1">
                              <input type="hidden" name="part" value={r.part} />
                              <input type="hidden" name="name" value={r.name} />
                              <button type="submit" name="action" value="promote" title="세부 부위 목록에 올리기(다음부터 진단 목록에 나옴)" className={`${MINI} border-[var(--accent)] text-[var(--accent)]`}>
                                ＋ 목록에
                              </button>
                              <button type="submit" name="action" value="keep" title="적용 그만하기(이 목록에서만 뺌. 기록은 그대로, 아래에서 되살림)" className={MINI}>
                                그만
                              </button>
                            </form>
                            {r.options.length > 0 && (
                              <form action={settleNewPartAction}>
                                <input type="hidden" name="part" value={r.part} />
                                <input type="hidden" name="name" value={r.name} />
                                <input type="hidden" name="action" value="merge" />
                                <AutoSubmit>
                                  <select data-assist="grid" name="target" defaultValue="" aria-label="합칠 이름" title="같은 부품이면 있는 이름으로 합치기(고르면 바로 합침. 견적 줄 이름·금액은 그대로)" className={`${MINI} w-32 bg-[var(--surface)]`}>
                                    <option value="" disabled>
                                      합치기…
                                    </option>
                                    {r.options.map((o) => (
                                      <option key={o} value={o}>
                                        {o}
                                      </option>
                                    ))}
                                  </select>
                                </AutoSubmit>
                              </form>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-[var(--muted)]">정리할 이름이 없습니다. 견적의 &lsquo;목록에 없는 부위 넣기&rsquo;나 진단 &lsquo;세부 부위&rsquo; 칸에 목록에 없는 이름을 적으면 여기에 모입니다.</p>
          )}
          {!canEdit && fresh.length > 0 && <p className="mt-2 text-sm">정리는 공장장·대표가 합니다.</p>}
          {stopped.length > 0 && (
            <details className="mt-3 border-t border-[var(--line)] pt-2">
              <summary className="cursor-pointer text-sm text-[var(--muted)]">적용 그만한 이름 {stopped.length}개</summary>
              <ul className="mt-1 divide-y divide-[var(--line)] text-sm">
                {stopped.map((r) => (
                  <li key={`${r.part}:${r.name}`} className="flex flex-wrap items-center gap-2 py-1.5">
                    <span className="min-w-0 flex-1">
                      <b>{partLabel(r.part)}</b> › {r.name} <span className="text-xs text-[var(--muted)]">{r.uses}번 · {r.lastAt ? seoulDate(r.lastAt) : "—"}</span>
                    </span>
                    {canEdit && (
                      <form action={settleNewPartAction}>
                        <input type="hidden" name="part" value={r.part} />
                        <input type="hidden" name="name" value={r.name} />
                        <button type="submit" name="action" value="restore" title="'새로 적은 부위' 목록으로 되돌리기" className={MINI}>
                          되살리기
                        </button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Card>
      </div>
      <div id="aliases" className="mb-4">
        <Card title={`다른 말 → 표준 말 ${aliases.names.length + aliases.words.length}줄`} help={{ kind: "panel", id: "set.subAliases" }}>
          {canEdit ? (
            <AssistForm id="sub-aliases" action={saveAliasesAction} className="space-y-3">
              {/* 칸마다 감싼 상자: 칸만 든 상자는 globals.css가 풀어 버려 두 칸이 나란히 서지 않는다 */}
              <div className="grid items-start gap-4 lg:grid-cols-2">
                <div className="min-w-0">
                  <TextAreaField help="set.aliasNames" name="names" rows={8} defaultValue={namesText(aliases.names)} />
                </div>
                <div className="min-w-0">
                  <TextAreaField help="set.aliasWords" name="words" rows={8} defaultValue={wordsText(aliases.words)} />
                </div>
              </div>
              <SubmitButton>저장</SubmitButton>
            </AssistForm>
          ) : (
            <div className="grid gap-2 text-sm lg:grid-cols-2">
              <p className="whitespace-pre-line">{namesText(aliases.names) || "—"}</p>
              <p className="whitespace-pre-line">{wordsText(aliases.words) || "—"}</p>
              <p>바꾸는 것은 공장장·대표가 합니다.</p>
            </div>
          )}
        </Card>
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] xl:items-start">
        <Card title="부위별 세부 부위" help={{ kind: "panel", id: "set.bodyParts" }}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                  <th className="py-1.5 pr-3 font-medium">부위</th>
                  <th className="py-1.5 pr-3 font-medium">기본 목록</th>
                  <th className="py-1.5 pr-3 font-medium">더한 것</th>
                  {canEdit && <th className="py-1.5" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {BODY_PARTS.map((b) => (
                  <tr key={b.id} className={pick === b.id ? "bg-[var(--accent-soft)]" : undefined}>
                    <td className="py-1.5 pr-3 font-medium whitespace-nowrap">{partLabel(b.id)}</td>
                    <td className="py-1.5 pr-3 text-[var(--muted)]">{(SUB_PARTS[b.id] ?? []).join(", ") || "—"}</td>
                    <td className="py-1.5 pr-3">{subPartsOf(extras, b.id).slice((SUB_PARTS[b.id] ?? []).length).join(", ")}</td>
                    {canEdit && (
                      <td className="py-1.5 text-right whitespace-nowrap">
                        <Link href={`/settings/body-parts?part=${b.id}#edit`} className="text-[var(--accent)] hover:underline">
                          더하기·고치기
                        </Link>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <div id="edit" className="space-y-4">
          <div id="tb-words">
            {/* 테크베이 설정은 설정 › 테크베이에 모았다(대표 결정 2026-12-03) */}
            <Card title="테크베이 작업 내용에서 기억한 말" help={{ kind: "panel", id: "set.tbWords" }}>
              <p className="mb-2 text-sm text-[var(--muted)]">{words.length ? `${words.length}개를 기억하고 있습니다.` : "아직 없습니다."} 보기·지우기는 설정 › 테크베이에서 합니다.</p>
              <Link href="/settings/techbay?tab=words" className={buttonClass("secondary")}>
                설정 › 테크베이 › 기억한 말
              </Link>
            </Card>
          </div>
          {pick ? (
            <Card title={`${partLabel(pick)}에 더할 세부 부위`} help={{ kind: "panel", id: "set.bodyParts" }}>
              <p className="mb-3 text-sm text-[var(--muted)]">기본 목록: {(SUB_PARTS[pick] ?? []).join(", ") || "없음"}</p>
              <AssistForm id={`subparts-${pick}`} action={saveSubPartsAction} className="space-y-3">
                <input type="hidden" name="part" value={pick} />
                <TextAreaField help="set.subParts" name="subs" rows={6} defaultValue={(extras[pick] ?? []).join("\n")} />
                <div className="flex flex-wrap gap-2">
                  <SubmitButton>저장</SubmitButton>
                  <Link href="/settings/body-parts" className={buttonClass("secondary")}>
                    닫기
                  </Link>
                </div>
              </AssistForm>
            </Card>
          ) : (
            <Card title="쓰는 법" help={{ kind: "panel", id: "set.bodyParts" }}>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-[var(--muted)]">
                <li>차종에 따라 목록에 없는 부품(예: 가니시, 레일)이 자주 나오면 그 부위 줄의 &lsquo;더하기·고치기&rsquo;를 누릅니다.</li>
                <li>한 줄에 하나씩 적고 저장합니다. 한 부위에 {SUB_PART_MAX}개까지 됩니다.</li>
                <li>진단 화면의 &lsquo;세부 부위&rsquo; 칸 목록에 기본 목록 뒤로 바로 나옵니다.</li>
              </ol>
              {!canEdit && <p className="mt-2 text-sm">바꾸는 것은 공장장·대표가 합니다.</p>}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
