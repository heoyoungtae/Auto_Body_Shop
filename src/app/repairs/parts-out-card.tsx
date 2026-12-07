// 수리 건 화면 '부품대기 출고' 패널(대표 2026-12-07 "부품대기가 늦어지면 출고했다가 부품이 오면 다시 상품화 접수·재입고").
// 먼저 출고: 정비명세서 없이 내보내기만 기록, 남은 공정 표시. 재입고: 불러온 주문에서 '이어 받기'(또는 여기서 바로). 견적·명세서·청구는 끝난 뒤 한 번.
import { TextField } from "../_input";
import { SubmitButton } from "../_submit";
import { Badge, Card } from "../_ui";
import { seoulDateTime } from "@/modules/platform/time";
import type { partsOutView } from "@/modules/repair/parts-out";
import { backAction, sendOutAction } from "./parts-out-actions";

type View = Awaited<ReturnType<typeof partsOutView>>;

export function PartsOutCard({ roId, v, canEdit }: { roId: string; v: View; canEdit: boolean }) {
  const past = v.list.filter((o) => o.backAt);
  return (
    <div id="parts-out" className="scroll-mt-20 pointer-fine:lg:scroll-mt-40">
      <Card title="부품대기 출고" help={{ kind: "panel", id: "ro.partsOut" }} fold={v.cur || past.length ? "open" : undefined}>
        <div className="space-y-3 text-sm">
          {v.cur ? (
            <>
              <p className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2">
                <Badge tone="warn">밖에 있음 · {v.days}일째</Badge> 기다리는 부품: <b>{v.cur.note}</b>
                {v.cur.receiver && <span className="text-[var(--muted)]"> · 가져간 사람 {v.cur.receiver}</span>}
                <span className="text-[var(--muted)]"> · {seoulDateTime(v.cur.outAt)} 출고</span>
              </p>
              <p className="text-[var(--muted)]">부품이 오면 업체가 다시 상품화 접수합니다. 차가 들어오면 테크베이 상품화 접수에서 그 주문의 '이어 받기'를 누르세요. 업체 접수 없이 받으면 아래 단추를 누릅니다.</p>
              {canEdit && (
                <form action={backAction}>
                  <input type="hidden" name="roId" value={roId} />
                  <SubmitButton variant="secondary">{v.visit + 1}차 입고로 다시 받기</SubmitButton>
                </form>
              )}
            </>
          ) : (
            v.status === "working" &&
            v.left.length > 0 &&
            canEdit && (
              <form action={sendOutAction} className="space-y-2">
                <input type="hidden" name="roId" value={roId} />
                <p className="text-[var(--muted)]">부품이 늦어 차를 먼저 내보낼 때만 씁니다. 정비명세서·인수 서명·청구는 하지 않고, 남은 공정 {v.left.length}개({v.left.map((s) => s.name).join(", ").slice(0, 80)})는 재입고 때 이어 합니다.</p>
                <div className="grid gap-2 md:grid-cols-2">
                  <TextField help="pout.note" name="note" required />
                  <TextField help="pout.receiver" name="receiver" />
                </div>
                <SubmitButton variant="secondary">부품대기로 먼저 출고</SubmitButton>
              </form>
            )
          )}
          {(past.length > 0 || v.orders.length > 0) && (
            <ul className="space-y-1">
              {past.map((o, i) => (
                <li key={o.outAt} className="text-[var(--muted)]">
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
