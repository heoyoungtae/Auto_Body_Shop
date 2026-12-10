// 수리 건 화면 '부품대기 출고' 패널(대표 2026-12-07, 정돈 2026-12-10 시안2).
// 먼저 출고: 기다리는 부품(승인 견적 부품 줄)·가져간 사람·구역. 일반 고객은 승인 견적 금액을 받고 정비명세서(선납 문구)를 먼저 발행.
// 밖에 있을 때: 한 줄(부품 · 사람·구역 · 출고 시각) + 테크베이 차는 '재접수 기다림'/'재접수 들어옴 · 이어 받기', 그 밖은 '↩ n차 입고'.
import { SubmitButton } from "../_submit";
import { Badge, Card } from "../_ui";
import { seoulDateTime } from "@/modules/platform/time";
import type { partsOutView } from "@/modules/repair/parts-out";
import { partTag } from "@/modules/repair/parts-out-rules";
import { RECEIPT_KINDS } from "@/modules/money/rules";
import { backAction, resumeAction } from "./parts-out-actions";
import { PartsOutForm } from "./parts-out-form";

type View = Awaited<ReturnType<typeof partsOutView>>;

export function PartsOutCard({ roId, v, canEdit, techbay, receivers }: { roId: string; v: View; canEdit: boolean; techbay: boolean; receivers: string[] }) {
  const past = v.list.filter((o) => o.backAt);
  const cur = v.cur;
  const waitIds = new Set(cur?.lines ?? []);
  const arrived = cur ? v.parts.filter((p) => waitIds.has(p.id) && p.state === "in").map((p) => p.name) : [];
  const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
  return (
    <div>
      <Card title="부품대기 출고" help={{ kind: "panel", id: "ro.partsOut" }} fold={cur ? "open" : "closed"} afterHelp={cur ? <Badge tone="warn">{v.days}일째</Badge> : null}>
        <div className="space-y-2 text-sm">
          {cur ? (
            <>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <b>{cur.note}</b>
                {cur.receiver && <span className="text-[var(--muted)]">· {cur.receiver}</span>}
                <span className="text-[var(--muted)]">· {seoulDateTime(cur.outAt)} 출고</span>
                {canEdit && (
                  <span className="ml-auto">
                    {techbay ? (
                      v.again ? (
                        <form action={resumeAction} className="inline">
                          <input type="hidden" name="consultId" value={v.again.id} />
                          <input type="hidden" name="roId" value={roId} />
                          <input type="hidden" name="back" value={`/repairs/${roId}#parts-out`} />
                          <SubmitButton small>재접수 들어옴 · 이어 받기</SubmitButton>
                        </form>
                      ) : (
                        <span className="text-[var(--muted)]">재접수 기다림</span>
                      )
                    ) : (
                      <form action={backAction} className="inline">
                        <input type="hidden" name="roId" value={roId} />
                        <SubmitButton variant="secondary" small>
                          ↩ {v.visit + 1}차 입고
                        </SubmitButton>
                      </form>
                    )}
                  </span>
                )}
              </div>
              {(arrived.length > 0 || cur.prepaid) && (
                <p className="text-xs text-[var(--muted)]">
                  {arrived.length > 0 && <span className="font-semibold text-[var(--ok)]">들어옴: {arrived.join(", ")}</span>}
                  {arrived.length > 0 && cur.prepaid && " · "}
                  {cur.prepaid && `${cur.prepaid.method === "receivable" ? "미수" : `선납 ${won(cur.prepaid.amountWon)}`} · 정비명세서 ${cur.prepaid.statementNo}`}
                </p>
              )}
            </>
          ) : (
            v.status === "working" &&
            v.left.length > 0 &&
            canEdit && (
              <PartsOutForm
                roId={roId}
                parts={v.parts.map((p) => ({ id: p.id, name: p.name, state: p.state, tag: partTag(p) }))}
                receivers={receivers}
                general={v.general}
                remain={v.remain}
                receiptKinds={Object.entries(RECEIPT_KINDS)
                  .filter(([k]) => k !== "card_slip")
                  .map(([value, label]) => ({ value, label }))}
              />
            )
          )}
          {past.length > 0 && (
            <ul className="space-y-0.5 text-xs text-[var(--muted)]">
              {past.map((o, i) => (
                <li key={o.outAt}>
                  {i + 1}차 → {i + 2}차: {seoulDateTime(o.outAt)} 출고 · {o.backAt ? seoulDateTime(o.backAt) : ""} 재입고 · {o.note}
                  {o.orderNo && ` · 상품화 주문 ${o.orderNo}`}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </div>
  );
}
