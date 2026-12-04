// 매입처 원장(한 업체)의 '받은 청구서 대조': 입고월별로 모인 채무에 업체 청구서 증빙을 붙이고 금액을 맞춰 확인한다(대표 2026-12-04)
import type { ApBillBoard } from "@/modules/money/ap-bill";
import { AP_KIND } from "@/modules/money/ap-ledger";
import { CheckGroup, DateField, NumberField, TextField } from "../../../_input";
import { SubmitButton } from "../../../_submit";
import { Badge, Card } from "../../../_ui";
import { EvidenceFiles } from "../../evidence-files";
import { cancelApBillAction, checkApBillAction } from "../actions";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

export function ApBillCard({ b, supplierId, draft, today }: { b: ApBillBoard; supplierId: string; draft: boolean; today: string }) {
  if (!b.groups.length && !b.bills.some((x) => !x.settled)) return null;
  return (
    <Card title="받은 청구서 대조" help={{ kind: "panel", id: "ap.billCheck" }}>
      <div className="space-y-3">
        {b.groups.map((g) => (
          <details key={g.ym} open={b.groups.length === 1} className="rounded-lg border border-[var(--line)] p-2.5">
            <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
              <Badge tone="warn">대조 전</Badge>
              <b className="tabular-nums">{g.ym} 입고분</b>
              <span className="text-[var(--muted)]">· {g.items.length}건</span>
              <b className="ml-auto tabular-nums">{won(g.sum)}</b>
            </summary>
            {draft ? (
              <form action={checkApBillAction} className="mt-2 space-y-2">
                <input type="hidden" name="supplierId" value={supplierId} />
                <CheckGroup
                  help="apbill.items"
                  name="p"
                  defaultChecked={g.items.map((x) => x.id)}
                  options={g.items.map((x) => ({ value: x.id, label: `${x.accruedOn.slice(5)} ${x.sourceNo} ${won(x.amountWon)} · ${AP_KIND[x.kind] ?? x.kind}${x.invoiceNo ? ` · 계산서 ${x.invoiceNo}` : ""}` }))}
                />
                <div className="grid gap-2 sm:grid-cols-3">
                  <TextField help="apbill.no" name="billNo" />
                  <DateField help="apbill.on" name="billedOn" required defaultValue={today} quick={["today"]} />
                  <NumberField help="apbill.amount" name="amountWon" required unit="원" suggested={g.sum} />
                </div>
                <TextField help="apbill.note" name="diffNote" />
                <EvidenceFiles help="apbill.files" pickLabel="+ 업체 청구서 사진·PDF 붙이기" />
                <SubmitButton>대조 확인</SubmitButton>
              </form>
            ) : (
              <p className="mt-1 text-xs text-[var(--muted)]">대조 확인은 공장장·회계 담당·대표가 합니다.</p>
            )}
          </details>
        ))}
        {b.bills
          .filter((x) => !x.settled)
          .map((x) => (
            <div key={x.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--line)] p-2.5 text-sm">
              <Badge tone="ok">대조함</Badge>
              <span>
                청구서 {x.billNo ?? "(번호 없음)"} · {x.billedOn} · {x.items.length}건
              </span>
              <b className="tabular-nums">{won(x.amountWon)}</b>
              {x.amountWon !== x.ourWon && <Badge tone="warn">우리 {won(x.ourWon)} · {x.diffNote}</Badge>}
              {x.files.map((f) => (
                <a key={f.path} href={`/api/files/${f.path}`} target="_blank" rel="noreferrer" className="text-xs text-[var(--accent)]">
                  {f.name}
                </a>
              ))}
              {draft && (
                <details className="ml-auto text-xs">
                  <summary className="cursor-pointer text-[var(--muted)]">확인 취소</summary>
                  <form action={cancelApBillAction} className="mt-1 w-64 space-y-1">
                    <input type="hidden" name="supplierId" value={supplierId} />
                    <input type="hidden" name="id" value={x.id} />
                    <TextField help="apbill.cancel" name="reason" required />
                    <SubmitButton variant="secondary">취소</SubmitButton>
                  </form>
                </details>
              )}
            </div>
          ))}
      </div>
    </Card>
  );
}
