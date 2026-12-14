// 수리 건 화면 '보증 재작업' 패널(대표 2026-12-07 "테크베이 재접수 처리 방법과 해결책"; RO-2612-0044 바로잡기).
// 정하기·고치기, 견적을 보증으로 맞추기(손으로 넣은 줄 지우고 요청 줄마다 0원 보증 줄), 흠 종류, 지난 수리 건 작업자·검사(원인 찾기).
import Link from "@/app/_link";
import { CheckGroup, MiniSelect, TextField } from "../_input";
import { SubmitButton } from "../_submit";
import { Badge, Card } from "../_ui";
import { seoulDateTime } from "@/modules/platform/time";
import { priorLabel, REWORK_MODES, REWORK_VIA, type Rework } from "@/modules/repair/rework-rules";
import type { reworkView } from "@/modules/repair/rework-store";
import { CP_STATUS } from "@/modules/cs/rules";
import { ReworkFields } from "./rework-fields";
import { clearReworkAction, reworkDefectsAction, reworkEstimateAction, setReworkAction } from "./rework-actions";

type View = NonNullable<Awaited<ReturnType<typeof reworkView>>>;
type Line = { id: string; fromLineId: string | null; damageId: string | null; name: string; qty: number; unitWon: number; laborWon: number; category: string; warrantyWon: number | null };

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

export function ReworkCard({ roId, v, lines, estimateNo, damages, canEdit, canClear, loss }: { roId: string; v: View; lines: Line[]; estimateNo: string | null; damages: { id: string; label: string }[]; canEdit: boolean; canClear: boolean; loss: number }) {
  const w = v.rework as Rework | null;
  const priors = v.ros.map((p) => ({ value: p.id, label: priorLabel(p) }));
  const manual = lines.filter((l) => !l.damageId);
  const notWarranty = lines.filter((l) => l.warrantyWon == null);
  const fixNeeded = !!w && (manual.length > 0 || (w.mode === "all" && notWarranty.length > 0) || lines.length === 0);
  return (
    <div id="rework" className="scroll-mt-20 pointer-fine:lg:scroll-mt-40">
      <Card title="보증 재작업" help={{ kind: "panel", id: "ro.rework" }}>
        {!w ? (
          <>
            <p className="mb-2 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">⚠ 재접수일 수 있습니다: {v.hint?.text}</p>
            {canEdit && (
              <form action={setReworkAction} className="space-y-2">
                <input type="hidden" name="roId" value={roId} />
                <ReworkFields priors={priors} d={{ priorRoId: v.hint?.prior[0]?.id ?? null }} />
                <SubmitButton variant="secondary">보증 재작업으로 정하기</SubmitButton>
              </form>
            )}
          </>
        ) : (
          <div className="space-y-3 text-sm">
            <dl className="-my-1 divide-y divide-[var(--line)]">
              <Row k="방식">
                <Badge tone="warn">{REWORK_MODES[w.mode]}</Badge>
                {loss > 0 && <span className="ml-2 text-[var(--muted)]">받지 않는 금액 {won(loss)}(부가세 별도)</span>}
              </Row>
              <Row k="지난 수리">{w.priorRoId ? <Link href={`/repairs/${w.priorRoId}`} className="text-[var(--accent)] hover:underline">{w.priorDocNo}</Link> : <span className="text-[var(--muted)]">모름</span>}</Row>
              <Row k="재접수 까닭">
                {w.reason ? (
                  <span className="whitespace-pre-line">{w.reason}</span>
                ) : v.memo.reason ? (
                  // 메모 '사유N'에 까닭이 있으면 한 번에 채운다(대표 2026-12-10)
                  <form action={setReworkAction} className="space-y-1">
                    <input type="hidden" name="roId" value={roId} />
                    <input type="hidden" name="rw_mode" value={w.mode} />
                    <input type="hidden" name="rw_prior" value={w.priorRoId ?? ""} />
                    <input type="hidden" name="rw_reason" value={v.memo.reason} />
                    <input type="hidden" name="rw_via" value={w.via ?? "app"} />
                    <input type="hidden" name="rw_from" value={w.from ?? ""} />
                    <span className="block whitespace-pre-line">{v.memo.reason}</span>
                    <span className="flex flex-wrap items-center gap-2">
                      <Badge tone="warn">주문 메모 사유 · 저장 전</Badge>
                      {canEdit && <SubmitButton variant="secondary">이대로 까닭 저장</SubmitButton>}
                    </span>
                  </form>
                ) : (
                  <Badge tone="danger">확인 안 됨 — 업체 담당자에게 묻고 적어 주세요</Badge>
                )}
              </Row>
              <Row k="들은 곳">{[w.via ? REWORK_VIA[w.via] : null, w.from].filter(Boolean).join(" · ") || null}</Row>
              <Row k="불만 처리부">
                {v.complaint ? (
                  <Link href={`/complaints/${v.complaint.id}`} className="text-[var(--accent)] hover:underline">
                    {v.complaint.docNo}({CP_STATUS[v.complaint.status as keyof typeof CP_STATUS]})
                  </Link>
                ) : null}
              </Row>
              <Row k="정함">{[v.byName, seoulDateTime(w.at)].filter(Boolean).join(" · ")}</Row>
            </dl>

            {canEdit && (
              <details>
                <summary className="cursor-pointer text-[var(--accent)]">까닭·방식 고치기</summary>
                <form action={setReworkAction} className="mt-2 space-y-2">
                  <input type="hidden" name="roId" value={roId} />
                  <ReworkFields priors={priors} d={{ ...w, reason: w.reason ?? v.memo.reason, via: w.via ?? (v.memo.reason ? "app" : null) }} />
                  <SubmitButton variant="secondary">저장</SubmitButton>
                </form>
              </details>
            )}

            {canEdit && fixNeeded && (
              <form action={reworkEstimateAction} className="space-y-2 rounded-md border border-[var(--line)] p-3">
                <input type="hidden" name="roId" value={roId} />
                <p className="font-semibold">견적을 보증으로 맞추기{estimateNo ? ` (${estimateNo})` : ""}</p>
                <p className="text-xs text-[var(--muted)]">
                  요청 줄(진단 번호)마다 빠진 견적 줄을 만들고{w.mode === "all" ? " 모든 줄을 0원(보증)으로 바꿉니다" : ", 보증 줄은 견적 화면에서 줄마다 고릅니다"}. 이미 승인한 견적이면 새 차수(변경 견적)로 만들고, 업체 승인을 다시 기록한 뒤 작업이 이어집니다.
                </p>
                {manual.length > 0 && (
                  <CheckGroup
                    help="rw.drop"
                    name="drop"
                    options={manual.map((l) => ({ value: l.fromLineId ?? l.id, label: `${l.name} ${won(l.laborWon + l.qty * l.unitWon)}` }))}
                    defaultChecked={manual.map((l) => l.fromLineId ?? l.id)}
                  />
                )}
                <SubmitButton>견적을 보증으로 맞추기</SubmitButton>
              </form>
            )}

            {damages.length > 0 && canEdit && (
              <form action={reworkDefectsAction} className="space-y-1">
                <input type="hidden" name="roId" value={roId} />
                <p className="font-semibold">부위마다 흠 종류</p>
                <ul className="grid gap-1 sm:grid-cols-2">
                  {damages.map((d) => (
                    <li key={d.id} className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate">{d.label}</span>
                      <MiniSelect help="rw.defect" name={`df_${d.id}`} defaultValue={w.defects?.[d.id] ?? v.memo.defect ?? ""} options={v.defectList.map((x) => ({ value: x, label: x }))} placeholder="모름" />
                    </li>
                  ))}
                </ul>
                <SubmitButton variant="secondary">흠 종류 저장</SubmitButton>
              </form>
            )}

            {v.prior && (
              <details open={!w.reason}>
                <summary className="cursor-pointer font-semibold">지난 수리 {w.priorDocNo}에서 한 일(원인 찾기)</summary>
                <ul className="mt-1 divide-y divide-[var(--line)]">
                  {v.prior.work.map((x, i) => (
                    <li key={i} className="flex flex-wrap gap-x-2 py-1">
                      <span className="font-medium">{x.what}</span>
                      <span>{x.who}</span>
                      {x.at && <span className="text-[var(--muted)]">{seoulDateTime(x.at)}</span>}
                      {x.where && <span className="text-[var(--muted)]">{x.where}</span>}
                      {x.note && <span className="text-xs text-[var(--muted)]">{x.note}</span>}
                    </li>
                  ))}
                  {v.prior.inspections.map((x, i) => (
                    <li key={`i${i}`} className="flex flex-wrap gap-x-2 py-1">
                      <span className="font-medium">최종 검사 {x.round}차</span>
                      <span>{x.who}</span>
                      <span>{x.result === "pass" ? "합격" : x.result === "fail" ? "불합격" : (x.result ?? "—")}</span>
                      {x.at && <span className="text-[var(--muted)]">{seoulDateTime(x.at)}</span>}
                    </li>
                  ))}
                  {!v.prior.work.length && !v.prior.inspections.length && <li className="py-1 text-[var(--muted)]">남은 작업 기록이 없습니다.</li>}
                </ul>
                <p className="mt-1 text-xs text-[var(--muted)]">{v.prior.fromRsc ? "테크베이 관제 기록에서 읽었습니다. " : ""}원인이 정해지면 불만 처리부에서 판정하고, 다시 생길 일이면 부적합 보고서(원인 분석)를 엽니다.</p>
              </details>
            )}

            {canClear && (
              <details>
                <summary className="cursor-pointer text-xs text-[var(--muted)]">보증 재작업 아님(취소)</summary>
                <form action={clearReworkAction} className="mt-2 space-y-2">
                  <input type="hidden" name="roId" value={roId} />
                  <TextField help="rw.clearWhy" name="why" required maxLength={200} />
                  <SubmitButton variant="secondary">보증 재작업 취소</SubmitButton>
                  <p className="text-xs text-[var(--muted)]">0원 줄은 견적 화면에서 줄마다 &lsquo;유상&rsquo;으로 되돌립니다.</p>
                </form>
              </details>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-baseline gap-x-3 py-1">
      <dt className="text-[var(--muted)]">{k}</dt>
      <dd className="min-w-0">{children ?? <span className="text-[var(--muted)]">—</span>}</dd>
    </div>
  );
}
