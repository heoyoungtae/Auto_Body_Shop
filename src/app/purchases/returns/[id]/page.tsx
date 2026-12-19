import { Plate } from "@/app/_plate";
import Link from "@/app/_link";
import { notFound } from "next/navigation";
import { Fragment } from "react";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { ROLE_LABEL, type Role } from "@/modules/auth/roles";
import { poTotals, RETURN_STATUS, RETURN_TONE, RETURN_VIA, type ReturnStatus } from "@/modules/purchase/rules";
import { getReturn } from "@/modules/purchase/return";
import { seoulDate } from "@/modules/platform/time";
import { AssistForm } from "../../../_assist";
import { CheckGroup, DateField, NumberField, RadioRow, TextField } from "../../../_input";
import { requireUser } from "../../../_lib/session";
import { SubmitButton } from "../../../_submit";
import { Badge, Card, ErrorBox, fmtTime, Notice, PageTitle } from "../../../_ui";
import { HelpButton } from "../../../_help-drawer";
import { returnAction } from "../../return-actions";

const STEPS: ReturnStatus[] = ["draft", "review", "approved", "sent", "done"];
const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

/** 반품 전표(대표 2026-12-17): 작성 → 승인 → 업체에 보냄(외상매입금·원가·재고 반영) → 업체 확인 */
export default async function ReturnPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { id } = await params;
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const g = await getReturn(db, id).catch(() => null);
  if (!g) notFound();
  const { r, o, supplier: sup, ro, left, poLines, payable: pay, names } = g;
  const status = r.status as ReturnStatus;
  const order = can(user, "purchase.order");
  const draft = status === "draft" && order;
  const today = seoulDate();
  const nm = (u: string | null) => (u ? (names.get(u) ?? "-") : "-");
  const role = r.approverRole as Role | null;
  const canApprove = status === "review" && role && (user.roles.includes(role) || user.roles.includes("owner")) && (r.createdBy !== user.id || user.roles.includes("owner"));
  const canDone = status === "sent" && (order || can(user, "purchase.invoice"));
  // 작성 중에는 발주 줄마다(이 전표가 잡은 것 + 아직 남은 것) 고칠 수 있게 보인다
  const mine = (poLineId: string, bad: boolean) => r.lines.filter((x) => x.poLineId === poLineId && x.bad === bad).reduce((a, x) => a + x.qty, 0);
  const editIds = [...new Set([...r.lines.map((x) => x.poLineId), ...[...left.entries()].filter(([, v]) => v.ok + v.bad > 0).map(([k]) => k)])];
  const lineName = new Map(poLines.map((x) => [x.id, x]));
  const row = (k: string, v: React.ReactNode) => (
    <div className="flex gap-2 py-0.5">
      <dt className="w-20 shrink-0 text-[var(--muted)]">{k}</dt>
      <dd className="min-w-0 whitespace-pre-wrap">{v || "-"}</dd>
    </div>
  );
  return (
    <>
      <PageTitle help="purchases.return" sub={`발주서 ${o?.docNo ?? ""}에서 · 만든 때 ${fmtTime(r.createdAt)} · ${nm(r.createdBy)}`}>
        {r.docNo} <Badge tone={RETURN_TONE[status]}>{RETURN_STATUS[status]}</Badge>
      </PageTitle>
      <ErrorBox message={q.error} />
      {q.notice && <Notice>{q.notice}</Notice>}
      {/* 단계·다음 할 일·취소 한 줄 띠(발주서와 같은 모양) */}
      {status !== "cancelled" && (
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-2 shadow-[var(--shadow)]">
          <ol className="flex flex-wrap items-center gap-1 text-xs">
            {STEPS.map((s, i) => {
              const at = STEPS.indexOf(status);
              return (
                <li key={s} className={`rounded-full px-2.5 py-1 ${at === i ? "bg-[var(--accent)] font-semibold text-white" : at > i ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent)]" : "bg-[var(--surface-2)] text-[var(--muted)]"}`}>
                  {at > i || status === "done" ? "✓ " : `${i + 1}. `}
                  {["작성", "승인", "업체에 보냄", "업체 확인", "반품 끝"][i]}
                </li>
              );
            })}
          </ol>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {status === "draft" && (order ? <SubmitButton form={`pr-edit-${id}`} name="then" value="submit">승인 요청</SubmitButton> : <p className="text-sm text-[var(--muted)]">공장장이 작성하고 있습니다.</p>)}
            {status === "review" &&
              (canApprove ? (
                <AssistForm id={`pr-approve-${id}`} action={returnAction} className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={id} />
                  <input type="hidden" name="intent" value="approve" />
                  <span className="text-sm">
                    {won(r.totalWon)} · {sup?.name} · 요청 {fmtTime(r.submittedAt)} {nm(r.createdBy)}
                  </span>
                  <TextField help="pr.decideNote" name="decideNote" />
                  <SubmitButton name="ok" value="1">승인</SubmitButton>
                  <SubmitButton name="ok" value="0" variant="danger" noValidate>
                    되돌리기
                  </SubmitButton>
                </AssistForm>
              ) : (
                <p className="text-sm text-[var(--muted)]">{role ? ROLE_LABEL[role] : "승인자"} 승인을 기다립니다. 승인 전에는 업체에 보낼 수 없습니다.</p>
              ))}
            {status === "approved" &&
              (order ? (
                <AssistForm id={`pr-send-${id}`} action={returnAction} className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={id} />
                  <input type="hidden" name="intent" value="send" />
                  <RadioRow help="pr.via" name="via" required options={Object.entries(RETURN_VIA).map(([value, label]) => ({ value, label }))} />
                  <SubmitButton>보냈음</SubmitButton>
                </AssistForm>
              ) : (
                <p className="text-sm text-[var(--muted)]">승인됐습니다. 공장장이 업체에 돌려보냅니다.</p>
              ))}
            {status === "sent" &&
              (canDone ? (
                <AssistForm id={`pr-done-${id}`} action={returnAction} className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={id} />
                  <input type="hidden" name="intent" value="done" />
                  <DateField help="pr.doneOn" name="doneOn" required defaultValue={today} inlineDay />
                  <TextField help="pr.supplierRef" name="supplierRef" />
                  <SubmitButton>업체 확인</SubmitButton>
                </AssistForm>
              ) : (
                <p className="text-sm text-[var(--muted)]">업체가 받았다고 하면 공장장·회계가 확인을 적습니다.</p>
              ))}
            {order && ["draft", "review", "approved"].includes(status) && (
              <details className="relative">
                <summary className="flex h-9 cursor-pointer list-none items-center gap-1 rounded-md border border-[var(--danger)]/50 px-2.5 text-sm text-[var(--danger)] hover:bg-[var(--danger)]/10" title="반품 취소">
                  <span aria-hidden>✕</span> 취소
                </summary>
                <div className="absolute right-0 z-20 mt-1 w-80 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-3 shadow-[var(--shadow)]">
                  <p className="mb-2 text-sm font-semibold">반품 취소</p>
                  <AssistForm id={`pr-cancel-${id}`} action={returnAction} className="space-y-2">
                    <input type="hidden" name="id" value={id} />
                    <input type="hidden" name="intent" value="cancel" />
                    <TextField help="pr.cancelReason" name="cancelReason" required />
                    <SubmitButton variant="danger">반품 취소</SubmitButton>
                  </AssistForm>
                </div>
              </details>
            )}
          </div>
        </div>
      )}
      <div className="grid gap-4">
        <Card title="반품 전표 머리" help={{ kind: "panel", id: "pr.money" }}>
          <div className="@container">
            <dl className="grid gap-x-6 text-sm @xl:grid-cols-2 @4xl:grid-cols-3">
              {row("매입처", sup ? <Link href={`/suppliers/${sup.id}`} className="text-[var(--accent)]">{sup.name}</Link> : null)}
              {row("발주서", o ? <Link href={`/purchases/${o.id}`} className="text-[var(--accent)]">{o.docNo}</Link> : null)}
              {ro && row("수리 건", <Link href={`/repairs/${ro.id}`} className="text-[var(--accent)]"><Plate v={ro.plateNo} /> {ro.model} · {ro.docNo}</Link>)}
              {!draft && row("반품 이유", r.reason)}
              {r.backNote && status === "draft" && row("되돌림", <span className="text-[var(--danger)]">{r.backNote}</span>)}
              {r.approvedAt && row("승인", `${nm(r.approvedBy)} · ${fmtTime(r.approvedAt)}`)}
              {r.sentAt && row("보냄", `${RETURN_VIA[r.sentVia as keyof typeof RETURN_VIA] ?? "-"} · ${nm(r.sentBy)} · ${fmtTime(r.sentAt)}`)}
              {r.doneAt && row("업체 확인", `${r.doneOn ?? ""} 받음${r.supplierRef ? ` · ${r.supplierRef}` : ""} · ${nm(r.doneBy)}`)}
              {r.cancelReason && row("취소 이유", r.cancelReason)}
              {pay && row("외상매입금", <Link href={`/money/payables/ledger?s=${r.supplierId}`} className="text-[var(--accent)]">{won(pay.amountWon)} ({pay.accruedOn})</Link>)}
            </dl>
          </div>
          {status !== "cancelled" && !pay && r.totalWon > 0 && <p className="mt-2 text-xs text-[var(--muted)]">업체에 보냈다고 누르면 외상매입금이 {won(r.totalWon)} 줄고{ro ? ", 이 차 부품 원가에서 빠집니다" : ", 재고에서 빠집니다"}.</p>}
        </Card>

        <Card title={`돌려보낼 품목 ${r.lines.length}줄`} help={{ kind: "panel", id: "pr.lines" }}>
          {draft ? (
            <AssistForm id={`pr-edit-${id}`} domId={`pr-edit-${id}`} action={returnAction}>
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="intent" value="save" />
              {(() => {
                const max = (pid: string, bad: boolean) => (bad ? left.get(pid)!.bad : left.get(pid)!.ok) + mine(pid, bad);
                const one = editIds.filter((pid) => max(pid, false) === 1);
                const many = editIds.filter((pid) => max(pid, false) > 1 || max(pid, true) > 0);
                const nameOf = (pid: string) => lineName.get(pid)?.name ?? "(발주 줄)";
                return (
                  <>
                    {editIds.map((pid) => <input key={pid} type="hidden" name="poLineId" value={pid} />)}
                    {one.length > 0 && <CheckGroup help="pr.pick" name="pick" defaultChecked={one.filter((pid) => mine(pid, false) > 0)} options={one.map((pid) => ({ value: pid, label: `${nameOf(pid)} · ${won(lineName.get(pid)?.unitWon ?? 0)}` }))} />}
                    {many.length > 0 && (
                      <section className="fld-row mt-1">
                        {many.map((pid) => (
                          <Fragment key={pid}>
                            {max(pid, false) > 1 && <NumberField help="pr.okQty" name={`ok_${pid}`} label={`${nameOf(pid)} 수량`} min={0} max={max(pid, false)} defaultValue={mine(pid, false)} unit="개" />}
                            {max(pid, true) > 0 && <NumberField help="pr.badQty" name={`bad_${pid}`} label={`${nameOf(pid)} 불합격분`} min={0} max={max(pid, true)} defaultValue={mine(pid, true)} unit="개" />}
                          </Fragment>
                        ))}
                      </section>
                    )}
                  </>
                );
              })()}
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <TextField help="pr.reason" name="reason" required defaultValue={r.reason} />
                <SubmitButton variant="secondary">저장</SubmitButton>
              </div>
            </AssistForm>
          ) : (
            <div className="overflow-x-auto">
              <table data-cards-wide="" className="w-full text-sm">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    <th className="w-full min-w-[12rem] py-1.5 pr-3">품명</th>
                    <th className="whitespace-nowrap pr-4">부품 코드</th>
                    <th className="whitespace-nowrap pr-4 text-right">수량</th>
                    <th className="whitespace-nowrap pr-4 text-right">단가</th>
                    <th className="whitespace-nowrap pr-4 text-right">공급가액</th>
                    <th className="whitespace-nowrap pr-4 text-right">부가세</th>
                    <th className="whitespace-nowrap text-right">합계</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {r.lines.map((x, i) => {
                    const t = poTotals([x]);
                    return (
                      <tr key={`${x.poLineId}-${x.bad}-${i}`}>
                        <td className="py-2 pr-3">
                          {x.name}
                          {x.bad && (
                            <span className="ml-1">
                              <Badge tone="warn">불합격분</Badge>
                            </span>
                          )}
                        </td>
                        <td className="pr-4 text-xs">{x.partCode ?? "-"}</td>
                        <td className="pr-4 text-right tabular-nums">{x.qty}</td>
                        <td className="pr-4 text-right tabular-nums">{x.unitWon.toLocaleString("ko-KR")}</td>
                        {x.bad ? (
                          <td colSpan={3} className="text-right text-xs text-[var(--muted)]">
                            외상·재고에 안 들어온 것(금액 없음)
                          </td>
                        ) : (
                          <>
                            <td className="pr-4 text-right tabular-nums">{t.supply.toLocaleString("ko-KR")}</td>
                            <td className="pr-4 text-right tabular-nums">{(t.total - t.supply).toLocaleString("ko-KR")}</td>
                            <td className="text-right tabular-nums">{t.total.toLocaleString("ko-KR")}</td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="border-t-2 border-[var(--line)] font-semibold">
                  <tr>
                    <td colSpan={4} className="py-2 pr-4 text-right">
                      돌려받을 합계 <HelpButton topic={{ kind: "panel", id: "pr.money" }} name="돌려받을 합계" />
                    </td>
                    <td data-label="공급가액" className="pr-4 text-right tabular-nums">{r.supplyWon.toLocaleString("ko-KR")}</td>
                    <td data-label="부가세" className="pr-4 text-right tabular-nums">{(r.totalWon - r.supplyWon).toLocaleString("ko-KR")}</td>
                    <td data-label="합계" className="text-right tabular-nums">{r.totalWon.toLocaleString("ko-KR")}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
