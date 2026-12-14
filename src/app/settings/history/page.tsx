// 설정 › 바꾼 이력(대표 2026-12-09 "앱의 모든 설정을 이력관리하고 롤백"): 회사 설정을 누가·언제·무엇을 바꿨는지 한 화면에서 보고,
// 한 건씩 또는 특정 시점(보관 시점)으로 되돌린다. 되돌리기는 대표만, 되돌린 것도 기록에 남는다.
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { AREA_GROUPS, listMarks, listSettingChanges, pointPlan, revertPreview, trackRules, UNDO_MINUTES, type AreaGroup } from "@/modules/platform/setting-history";
import { seoulDateTime } from "@/modules/platform/time";
import { CheckGroup, DateRangeField, PasswordField, SelectField, TextField } from "../../_input";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Badge, buttonClass, Card, ErrorBox, Notice, PageTitle, Panels } from "../../_ui";
import { addMarkAction, revertChangeAction, revertPointAction, undoRevertAction } from "./actions";
import { pointTime } from "./point";

type Q = { g?: string; area?: string; key?: string; q?: string; from?: string; to?: string; point?: string; revert?: string; undo?: string; error?: string; notice?: string };

export default async function SettingHistoryPage({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const user = await requireUser(["owner", "plant_manager"]);
  const owner = user.roles.includes("owner");
  const db = await getDb();
  const g = q.g && q.g in AREA_GROUPS ? (q.g as AreaGroup) : null;
  const at = q.point ? await pointTime(db, q.point) : null;
  const revertId = owner && /^\d+$/.test(q.revert ?? "") ? Number(q.revert) : null;
  const undoIds = owner && /^\d+(,\d+)*$/.test(q.undo ?? "") ? q.undo! : null;
  const [rows, marks, plan, rules, pv] = await Promise.all([
    listSettingChanges(db, { group: g, area: q.area || null, key: q.key || null, q: q.q || null, from: q.from || null, to: q.to || null }),
    listMarks(db),
    at ? pointPlan(db, at) : Promise.resolve(null),
    trackRules(db),
    revertId ? revertPreview(db, revertId) : Promise.resolve(null),
  ]);
  const listTitle = `바꾼 기록 (${rows.length < 300 ? `${rows.length}건` : "최근 300건"})`;
  const here = `/settings/history${q.g ? `?g=${q.g}` : ""}`;
  const link = (gg: AreaGroup | null) => `/settings/history${gg ? `?g=${gg}` : ""}`;
  const askLink = (id: number) => `${here}${here.includes("?") ? "&" : "?"}revert=${id}#revert`;
  return (
    <>
      <PageTitle help="settings.history" sub="회사 설정을 누가·언제·무엇을 바꿨는지 봅니다. 잘못 바꿨으면 한 건씩, 또는 보관 시점으로 한꺼번에 되돌립니다(대표).">
        바꾼 이력
      </PageTitle>
      <ErrorBox message={q.error} />
      {q.notice && <Notice>{q.notice}</Notice>}
      {q.notice && undoIds && (
        <form action={undoRevertAction} className="no-print -mt-2 mb-4 flex flex-wrap items-center gap-2 text-sm">
          <input type="hidden" name="ids" value={undoIds} />
          <SubmitButton variant="secondary">↶ 방금 되돌린 것 취소</SubmitButton>
          <span className="text-xs text-[var(--muted)]">잘못 눌렀으면 {UNDO_MINUTES}분 안에 여기서 되돌리기 전 값으로 돌려놓습니다</span>
        </form>
      )}
      {pv && (
        <div className="mb-4" id="revert">
          <Card wide noFold title={`#${pv.id} 바꿈 되돌리기 확인`} help={{ kind: "panel", id: "set.historyRevert" }}>
            {pv.cannot ? (
              <p className="text-sm text-[var(--muted)]">{pv.cannot}</p>
            ) : (
              <form action={revertChangeAction} className="space-y-3">
                <input type="hidden" name="id" value={pv.id} />
                <input type="hidden" name="back" value={here} />
                <p className="text-sm">
                  <span className="font-medium">{pv.href ? <Link href={pv.href} className="hover:underline">{pv.label}</Link> : pv.label}</span>
                  <span className="ml-2 text-xs text-[var(--muted)]">
                    {seoulDateTime(pv.at)} · {pv.who} 바꿈
                  </span>
                </p>
                <Changes list={pv.changes} more={pv.more} arrow="지금 → 되돌린 뒤" />
                {pv.later.length > 0 && (
                  <>
                    <p className="rounded-md border border-[var(--danger)] bg-[var(--danger-soft)] px-3 py-2 text-sm">
                      이 바꿈 뒤에 같은 설정을 {pv.later.length}번 더 바꿨습니다({pv.later.slice(-3).map((l) => `#${l.id} ${seoulDateTime(l.at)} ${l.who}`).join(", ")}
                      {pv.later.length > 3 ? " 등" : ""}). 되돌리면 그 바꿈도 함께 없어집니다. 여러 번 바꾼 설정은 &lsquo;시점으로 되돌리기&rsquo;가 알기 쉽습니다.
                    </p>
                    <CheckGroup help="setHistory.ackLater" name="ackLater" options={[{ value: "yes", label: `뒤에 바꾼 ${pv.later.length}번도 함께 없어지는 것을 압니다` }]} />
                  </>
                )}
                <TextField help="setHistory.reason" name="reason" required />
                <div className="flex flex-wrap gap-2">
                  <SubmitButton variant="danger">되돌리기 확정</SubmitButton>
                  <Link href={here} className={buttonClass("secondary")}>
                    그만두기
                  </Link>
                </div>
              </form>
            )}
          </Card>
        </div>
      )}
      <nav className="no-print mb-3 flex flex-wrap gap-1.5" aria-label="설정 종류">
        <Link href={link(null)} className={buttonClass(g ? "secondary" : "primary")} aria-current={g ? undefined : "page"}>
          전체
        </Link>
        {(Object.keys(AREA_GROUPS) as AreaGroup[]).map((k) => (
          <Link key={k} href={link(k)} className={buttonClass(g === k ? "primary" : "secondary")} aria-current={g === k ? "page" : undefined}>
            {AREA_GROUPS[k]}
          </Link>
        ))}
      </nav>
      {plan && (
        <div className="mb-4">
          <Card wide title={`그때로 되돌릴 설정 (${seoulDateTime(at!)} 뒤에 바뀐 것)`} help={{ kind: "panel", id: "set.historyPoint" }}>
            {plan.length ? (
              <form action={revertPointAction} className="space-y-3">
                <input type="hidden" name="point" value={q.point} />
                <ul className="divide-y divide-[var(--line)] text-sm">
                  {plan.map((p) => (
                    <li key={`${p.area}|${p.key}`} className="py-1.5">
                      <span className="font-medium">{p.href ? <Link href={p.href} className="hover:underline">{p.label}</Link> : p.label}</span>
                      <span className="ml-2 text-xs text-[var(--muted)]">
                        {p.count}번 바뀜 · 마지막 {seoulDateTime(p.lastAt)}
                      </span>
                      {p.cannot && <span className="ml-2"><Badge tone="warn">{p.cannot}</Badge></span>}
                      <Changes list={p.changes} more={0} arrow="지금 → 그때" />
                    </li>
                  ))}
                </ul>
                {owner ? (
                  <>
                    <CheckGroup
                      help="setHistory.picks"
                      name="pick"
                      allLabel="모두 고르기"
                      options={plan.filter((p) => !p.cannot).map((p) => ({ value: `${p.area}|${p.key}`, label: p.label }))}
                      defaultChecked={plan.filter((p) => !p.cannot).map((p) => `${p.area}|${p.key}`)}
                    />
                    <TextField help="setHistory.reason" name="reason" required />
                    <PasswordField help="setHistory.password" name="appPassword" required autoComplete="current-password" />
                    <div className="flex flex-wrap gap-2">
                      <SubmitButton variant="danger">고른 설정을 그때 값으로 되돌리기</SubmitButton>
                      <Link href={here} className={buttonClass("secondary")}>
                        그만두기
                      </Link>
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-[var(--muted)]">되돌리기는 대표가 합니다.</p>
                )}
              </form>
            ) : (
              <p className="text-sm text-[var(--muted)]">그 뒤로 바뀐 설정이 없습니다(지금 값이 그때 값과 같습니다).</p>
            )}
          </Card>
        </div>
      )}
      <Panels>
        <Card title="찾기" help={{ kind: "panel", id: "set.historyFind" }}>
          <form className="space-y-2">
            {g && <input type="hidden" name="g" value={g} />}
            <TextField help="setHistory.q" name="q" defaultValue={q.q} />
            <DateRangeField help="setHistory.range" fromName="from" toName="to" from={q.from} to={q.to} />
            <div className="flex flex-wrap gap-2">
              <SubmitButton variant="secondary">찾기</SubmitButton>
              {(q.q || q.from || q.to || q.key) && (
                <Link href={link(g)} className={buttonClass("secondary")}>
                  모두 보기
                </Link>
              )}
            </div>
          </form>
        </Card>
        <Card title="시점으로 되돌리기" help={{ kind: "panel", id: "set.historyPointPick" }}>
          <form className="space-y-2">
            {marks.length > 0 && (
              <SelectField
                help="setHistory.mark"
                name="point"
                placeholder="보관 시점 고르기"
                options={marks.map((m) => ({ value: `mark:${m.id}`, label: `${seoulDateTime(m.at)} ${m.name}` }))}
                defaultValue={q.point?.startsWith("mark:") ? q.point : undefined}
              />
            )}
            <SubmitButton variant="secondary">이 시점 뒤에 바뀐 것 보기</SubmitButton>
          </form>
          <form className="mt-3 space-y-2">
            <TextField help="setHistory.at" name="point" type="datetime-local" defaultValue={q.point && !q.point.startsWith("mark:") ? q.point : undefined} required />
            <SubmitButton variant="secondary">이 시각 뒤에 바뀐 것 보기</SubmitButton>
          </form>
        </Card>
        <Card title="보관 시점" help={{ kind: "panel", id: "set.historyMarks" }}>
          {marks.length ? (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {marks.slice(0, 8).map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <span>
                    <span className="text-[var(--muted)] tabular-nums">{seoulDateTime(m.at)}</span> {m.name}
                    {m.who && <span className="text-xs text-[var(--muted)]"> · {m.who}</span>}
                  </span>
                  <Link href={`/settings/history?point=mark:${m.id}`} className="text-sm text-[var(--accent)] hover:underline">
                    그때로 보기
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-[var(--muted)]">아직 없습니다.</p>
          )}
          {(owner || can(user, "settings.edit")) && (
            <form action={addMarkAction} className="mt-3 space-y-2">
              <TextField help="setHistory.markName" name="name" required />
              <SubmitButton variant="secondary">지금을 보관 시점으로</SubmitButton>
            </form>
          )}
        </Card>
        <Card wide title={listTitle} help={{ kind: "panel", id: "set.historyList" }}>
          {rows.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                    <th className="py-1.5 pr-3 font-medium">번호·때</th>
                    <th className="py-1.5 pr-3 font-medium">누가</th>
                    <th className="py-1.5 pr-3 font-medium">설정</th>
                    <th className="py-1.5 pr-3 font-medium">바뀐 것(전 → 후)</th>
                    {owner && <th className="py-1.5 font-medium" />}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-b border-[var(--line)] align-top">
                      <td className="py-1.5 pr-3 whitespace-nowrap tabular-nums">
                        <span className="text-xs text-[var(--muted)]">#{r.id}</span> {seoulDateTime(r.at)}
                      </td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">
                        {r.who}
                        {r.guessedWho && <span className="text-xs text-[var(--muted)]" title="이 표는 바꾼 사람 칸이 없어 같은 때의 감사 기록으로 짐작했습니다"> (짐작)</span>}
                      </td>
                      <td className="py-1.5 pr-3">
                        {r.href ? (
                          <Link href={r.href} className="hover:underline">
                            {r.label}
                          </Link>
                        ) : (
                          r.label
                        )}
                        {r.kind === "revert" && (
                          <span className="ml-1">
                            <Badge tone="accent">되돌림{r.revertOf ? ` #${r.revertOf}` : ""}</Badge>
                          </span>
                        )}
                        {typeof r.meta?.revertReason === "string" && <div className="text-xs text-[var(--muted)]">이유: {r.meta.revertReason}</div>}
                        {typeof r.meta?.from === "string" && <div className="text-xs text-[var(--muted)]">시행 {r.meta.from}{typeof r.meta.reason === "string" && r.meta.reason ? ` · ${r.meta.reason}` : ""}</div>}
                      </td>
                      <td className="py-1.5 pr-3">
                        <Changes list={r.changes} more={r.more} />
                      </td>
                      {owner && (
                        <td className="py-1.5 whitespace-nowrap">
                          {r.cannot ? (
                            <span className="text-xs text-[var(--muted)]">{r.cannot}</span>
                          ) : (
                            <Link href={askLink(r.id)} className={buttonClass("secondary")} aria-current={revertId === r.id ? "true" : undefined}>
                              되돌리기…
                            </Link>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-[var(--muted)]">아직 바꾼 기록이 없습니다. 이 화면을 만든 뒤(2026-12-09)부터 바꾼 것이 쌓입니다.</p>
          )}
        </Card>
        <Card wide fold="closed" title="기록하지 않는 것" help={{ kind: "panel", id: "set.historySkip" }}>
          <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            {rules
              .filter((r) => r.mode === "skip" || r.keep.length || r.ignore.some((x) => x !== "history") || r.secret.length)
              .map((r) => (
                <li key={r.pattern}>
                  <span className="text-[var(--muted)]">{r.mode === "skip" ? "남기지 않음" : r.secret.length ? "비밀 값은 지문만" : "상태 칸은 뺌"}</span> · {r.note}
                </li>
              ))}
          </ul>
        </Card>
      </Panels>
    </>
  );
}

function Changes({ list, more, arrow }: { list: { path: string; before: string; after: string }[]; more: number; arrow?: string }) {
  return (
    <ul className="mt-0.5 space-y-0.5 text-xs">
      {arrow && <li className="text-[var(--muted)]">{arrow}</li>}
      {list.map((c, i) => (
        <li key={i} className="break-keep">
          <span className="text-[var(--muted)]">{c.path}</span> <span className="line-through decoration-[var(--muted)]">{c.before}</span> → <span className="font-medium">{c.after}</span>
        </li>
      ))}
      {more > 0 && <li className="text-[var(--muted)]">그 밖에 {more}곳</li>}
    </ul>
  );
}
