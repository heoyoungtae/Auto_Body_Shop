// 매입처 원장(한 업체)의 '지급 결의할 것': 아직 결의 안 한 채무를 골라 지급 결의서 한 장으로(대표 2026-12-04 한 업체 화면을 원장 조회 하나로)
import type { supplierLedger } from "@/modules/money/payable";
import { EXP_CATEGORIES, PAYABLE_KINDS } from "@/modules/money/rules";
import { CheckGroup } from "../../../_input";
import { Badge, buttonClass, Card, Empty } from "../../../_ui";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

export function SettleCard({ r, draft, today }: { r: NonNullable<Awaited<ReturnType<typeof supplierLedger>>>; draft: boolean; today: string }) {
  const dueIds = r.open.filter((x) => x.dueOn <= today || x.dueOn.slice(0, 7) === today.slice(0, 7)).map((x) => x.id);
  return (
    <Card title="지급 결의할 것" help={{ kind: "panel", id: "pay.settle" }}>
      {r.open.length ? (
        draft ? (
          <form action="/money/expenses/new" method="get" className="space-y-3">
            <input type="hidden" name="src" value={`settle:${r.s.id}`} />
            <CheckGroup
              help="pay.items"
              name="p"
              defaultChecked={dueIds.length ? dueIds : r.open.map((x) => x.id)}
              options={r.open.map((x) => ({
                value: x.id,
                label: `${x.sourceNo} ${won(x.amountWon)} · ${PAYABLE_KINDS[x.kind as keyof typeof PAYABLE_KINDS]}(${EXP_CATEGORIES[x.category as keyof typeof EXP_CATEGORIES] ?? x.category}) · 기한 ${x.dueOn}${x.dueOn < today ? " 지남" : ""}`,
              }))}
            />
            <button type="submit" className={buttonClass()}>
              고른 것으로 지급 결의서 쓰기
            </button>
          </form>
        ) : (
          <ul className="text-sm">
            {r.open.map((x) => (
              <li key={x.id}>
                {x.sourceNo} {won(x.amountWon)} · 기한 {x.dueOn}
              </li>
            ))}
          </ul>
        )
      ) : (
        <Empty>아직 결의하지 않은 외상이 없습니다.</Empty>
      )}
      {r.inSettle.length > 0 && (
        <p className="mt-3 text-xs text-[var(--muted)]">
          결의·지급 중:{" "}
          {[...new Set(r.inSettle.map((x) => x.settleNo))].map((no) => (
            <Badge key={no} tone="accent">
              {no}
            </Badge>
          ))}
        </p>
      )}
    </Card>
  );
}
