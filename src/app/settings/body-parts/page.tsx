import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { BODY_PARTS, isPart, partLabel, SUB_PARTS } from "@/modules/repair/body-map";
import { loadSubParts, SUB_PART_MAX } from "@/modules/repair/sub-parts";
import { AssistForm } from "../../_assist";
import { TextAreaField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { buttonClass, Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { saveSubPartsAction, settleNewPartAction } from "./actions";
import { listNewParts } from "@/modules/repair/new-parts";
import { SelectField } from "../../_input";
import { seoulDate } from "@/modules/platform/time";
import { loadWords } from "@/modules/partner/techbay-check";
import { BasisTabs } from "../_basis-tabs";

/** 차 부위·세부 부위: 그림의 큰 부위는 고정이고, 그 안의 세부 부품 이름만 공업사가 더한다 */
export default async function BodyPartsPage({ searchParams }: { searchParams: Promise<{ part?: string; error?: string; notice?: string }> }) {
  const { part, error, notice } = await searchParams;
  const user = await requireUser();
  const canEdit = can(user, "diag.confirm");
  const db = await getDb();
  const [extras, words, fresh] = await Promise.all([loadSubParts(db), loadWords(db), listNewParts(db)]);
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
                    <th className="py-1.5 pr-3 font-medium">부위(가장 가까운 부위 › 적은 이름)</th>
                    <th className="py-1.5 pr-3 text-right font-medium">쓴 횟수</th>
                    <th className="py-1.5 pr-3 font-medium">마지막</th>
                    {canEdit && <th className="py-1.5 font-medium">정리</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {fresh.map((r) => (
                    <tr key={`${r.part}:${r.name}`} className="align-top">
                      <td className="py-1.5 pr-3">
                        <b>{partLabel(r.part)}</b> › {r.name}
                        {r.requested && <span className="ml-2 rounded border border-[var(--warn)] px-1 text-xs text-[var(--warn)]">정식 부위 요청함</span>}
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{r.uses}</td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">{r.lastAt ? seoulDate(r.lastAt) : "—"}</td>
                      {canEdit && (
                        <td className="py-1.5">
                          <form action={settleNewPartAction} className="flex flex-wrap items-end gap-1.5">
                            <input type="hidden" name="part" value={r.part} />
                            <input type="hidden" name="name" value={r.name} />
                            <SubmitButton name="action" value="promote">
                              세부 부위로 올리기
                            </SubmitButton>
                            {!r.requested && (
                              <SubmitButton variant="secondary" name="action" value="request">
                                정식 부위 요청
                              </SubmitButton>
                            )}
                            <SubmitButton variant="secondary" name="action" value="keep">
                              그대로 두기
                            </SubmitButton>
                          </form>
                          {r.options.length > 0 && (
                            <form action={settleNewPartAction} className="mt-1 flex flex-wrap items-end gap-1.5">
                              <input type="hidden" name="part" value={r.part} />
                              <input type="hidden" name="name" value={r.name} />
                              <input type="hidden" name="action" value="merge" />
                              <SelectField help="set.newPartTarget" name="target" required placeholder="고르기" options={r.options.map((o) => ({ value: o, label: o }))} />
                              <SubmitButton variant="secondary">합치기</SubmitButton>
                            </form>
                          )}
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
                    <td className="py-1.5 pr-3">{(extras[b.id] ?? []).join(", ")}</td>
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
                <li>차종에 따라 목록에 없는 부품(예: 사이드 가니시, 범퍼 레일)이 자주 나오면 그 부위 줄의 &lsquo;더하기·고치기&rsquo;를 누릅니다.</li>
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
