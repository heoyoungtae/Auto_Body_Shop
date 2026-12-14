import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { creditLines } from "@/modules/money/credit";
import { tradeStatement } from "@/modules/money/trade-statement";
import { AssistForm } from "../../../../_assist";
import { CheckGroup, TextAreaField, TextField } from "../../../../_input";
import { requireUser, userMessage } from "../../../../_lib/session";
import { SubmitButton } from "../../../../_submit";
import {
  buttonClass,
  Card,
  Empty,
  ErrorBox,
  Notice,
  PageTitle,
} from "../../../../_ui";
import {
  createBillAction,
  tradeHeadAction,
  tradeWorkAction,
} from "../../actions";
import { TradeSheet } from "../../trade-sheet";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const FROM = {
  techbay: "테크베이 작업 요청",
  statement: "견적 내용(정비명세서 내역)",
  edited: undefined,
} as const;

/** 거래명세서(업체가 정한 양식): 고른 외상 출고 건을 한 장에 10대씩. 인쇄·PDF·엑셀·정비명세서 한꺼번에 인쇄 */
export default async function TradePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    st?: string | string[];
    bill?: string;
    error?: string;
    notice?: string;
  }>;
}) {
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  if (!can(user, "money.view"))
    return (
      <p className="text-sm text-[var(--muted)]">
        거래명세서는 상담원·공장장·회계 담당·대표가 봅니다.
      </p>
    );
  const db = await getDb();
  const picked = (Array.isArray(q.st) ? q.st : q.st ? [q.st] : []).filter(
    Boolean,
  );
  let view;
  try {
    view = await tradeStatement(db, id, {
      billId: q.bill || null,
      statementIds: picked,
    });
  } catch (e) {
    return <ErrorBox message={userMessage(e)} />;
  }
  const lines = await creditLines(db, id);
  const unbilled = lines.filter((l) => !l.billId && l.remain > 0);
  const qs = new URLSearchParams();
  if (view.billId) qs.set("bill", view.billId);
  else for (const r of view.rows) qs.append("st", r.statementId);
  const query = qs.toString();
  const here = `/money/accounts/${id}/trade${query ? `?${query}` : ""}`;
  const canBill =
    can(user, "money.close_month") &&
    !view.billId &&
    view.rows.length > 0 &&
    view.rows.every((r) => !r.billNo);

  return (
    <>
      <div className="print:hidden">
        <PageTitle
          help="credit.trade"
          sub={
            <>
              <Link
                href={
                  view.billId
                    ? `/money/accounts/bills/${view.billId}`
                    : `/money/accounts/${id}`
                }
                className="text-[var(--accent)]"
              >
                {view.billId
                  ? `청구서 ${view.billNo}`
                  : `${view.customer.name} 거래처 원장`}
              </Link>{" "}
              · {view.rows.length}대 · 합계 {won(view.total)} · 출고일·금액은
              정비명세서에서, 차종·작업내용은{" "}
              {view.customer.portal === "techbay"
                ? "테크베이 주문"
                : "업체 주문·정비명세서"}
              에서 불러옴
            </>
          }
          actions={
            <div className="flex flex-wrap gap-2">
              {view.rows.length > 0 && (
                <>
                  <Link
                    href={`/money/accounts/${id}/trade/print${query ? `?${query}` : ""}`}
                    className={buttonClass("primary")}
                  >
                    거래명세서 인쇄
                  </Link>
                  <a
                    href={`/api/trade-statement/${id}${query ? `?${query}` : ""}`}
                    className={buttonClass("secondary")}
                  >
                    엑셀로 받기
                  </a>
                  <Link
                    href={`/money/accounts/${id}/statements${query ? `?${query}` : ""}`}
                    target="_blank"
                    className={buttonClass("secondary")}
                  >
                    정비명세서 한꺼번에 인쇄
                  </Link>
                  <Link
                    href={`/money/accounts/${id}/trade/category${query ? `?${query}` : ""}`}
                    className={buttonClass("secondary")}
                    title="항목별 금액이 잘못 나뉘었으면 견적 줄의 항목 구분을 한꺼번에 다시 분류합니다(금액은 그대로)"
                  >
                    항목 구분 다시 분류
                  </Link>
                </>
              )}
            </div>
          }
        >
          {view.customer.name} 거래명세서
        </PageTitle>
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}

        <div className="mb-5 grid gap-4 lg:grid-cols-2 lg:items-start">
          <Card title="뽑을 차" help={{ kind: "panel", id: "trade.pick" }}>
            {view.billId ? (
              <div className="space-y-2 text-sm">
                <p>
                  청구서 {view.billNo}에 묶인 {view.rows.length}대입니다.
                  청구일자는 청구서 발행일입니다.
                </p>
                <Link
                  href={`/money/accounts/${id}/trade`}
                  className="text-[var(--accent)]"
                >
                  청구 안 한 차로 뽑기 →
                </Link>
              </div>
            ) : unbilled.length ? (
              <>
                <form
                  method="get"
                  action={`/money/accounts/${id}/trade`}
                  className="space-y-3"
                >
                  <CheckGroup
                    help="trade.items"
                    name="st"
                    allLabel="모두 고르기"
                    defaultChecked={view.rows.map((r) => r.statementId)}
                    options={unbilled.map((l) => ({
                      value: l.statementId,
                      label: `${l.deliveredOn.slice(5)} ${l.plateNo} ${won(l.totalWon)}`,
                    }))}
                  />
                  <button type="submit" className={buttonClass("secondary")}>
                    고른 차로 다시 보기
                  </button>
                </form>
                {canBill && (
                  <AssistForm
                    id={`trade-bill-${id}`}
                    action={createBillAction}
                    bar={false}
                    guard={false}
                    className="mt-3 border-t border-[var(--line)] pt-3"
                  >
                    <input type="hidden" name="customerId" value={id} />
                    {view.rows.map((r) => (
                      <input
                        key={r.statementId}
                        type="hidden"
                        name="st"
                        value={r.statementId}
                      />
                    ))}
                    <p className="mb-2 text-xs text-[var(--muted)]">
                      보이는 {view.rows.length}대 그대로 청구서를 만들면 청구서
                      화면에서도 이 거래명세서를 다시 뽑을 수 있습니다.
                    </p>
                    <SubmitButton>이 차들로 청구서 만들기</SubmitButton>
                  </AssistForm>
                )}
              </>
            ) : (
              <Empty>
                청구 안 한 외상 출고가 없습니다. 지난 청구서의 거래명세서는
                청구서 화면에서 뽑습니다.
              </Empty>
            )}
          </Card>

          <Card title="머리 칸" help={{ kind: "panel", id: "trade.head" }}>
            <AssistForm
              id={`trade-head-${id}`}
              action={tradeHeadAction}
              className="space-y-3"
            >
              <input type="hidden" name="customerId" value={id} />
              <input type="hidden" name="back" value={here} />
              <TextField
                help="trade.from"
                name="tradeFrom"
                defaultValue={view.head.from}
                from={
                  view.head.fromAuto && view.head.from
                    ? view.customer.portal === "techbay"
                      ? "테크베이 연결 정보"
                      : "사업장 정보"
                    : undefined
                }
              />
              <TextField
                help="trade.to"
                name="tradeTo"
                defaultValue={view.head.to}
                from={view.head.toAuto ? "업체 이름" : undefined}
              />
              {/* 새 양식(2026-12)에는 '구분' 칸이 없다. 적어 둔 값은 그대로 둔다 */}
              <input
                type="hidden"
                name="tradeKind"
                value={view.head.kindAuto ? "" : view.head.kind}
              />
              <SubmitButton variant="secondary">머리 칸 적어 두기</SubmitButton>
            </AssistForm>
          </Card>

          <div className="lg:col-span-2">
            <Card
              title="작업내용 고치기"
              help={{ kind: "panel", id: "trade.work" }}
            >
              {view.rows.length ? (
                <AssistForm
                  id={`trade-work-${id}`}
                  action={tradeWorkAction}
                  className="space-y-3"
                >
                  <input type="hidden" name="customerId" value={id} />
                  <input type="hidden" name="back" value={here} />
                  <div className="grid gap-3 xl:grid-cols-2">
                    {view.rows.map((r) => (
                      <div key={r.statementId}>
                        <input type="hidden" name="sid" value={r.statementId} />
                        <TextAreaField
                          help="trade.work"
                          name={`work_${r.statementId}`}
                          label={`${r.plateNo} ${r.carName}`.trim()}
                          defaultValue={r.work.join("\n")}
                          from={FROM[r.workFrom]}
                          rows={Math.min(6, Math.max(2, r.work.length + 1))}
                        />
                      </div>
                    ))}
                  </div>
                  {view.rows.some((r) => r.confirmed) && (
                    <TextField
                      help="trade.reviseReason"
                      name="reviseReason"
                    />
                  )}
                  <SubmitButton variant="secondary">작업내용 저장</SubmitButton>
                </AssistForm>
              ) : (
                <Empty>고른 차가 없습니다.</Empty>
              )}
            </Card>
          </div>
        </div>
      </div>

      {/* 미리 보기(인쇄는 '거래명세서 인쇄' 화면에서, 견적서·정비명세서처럼) */}
      {view.rows.length > 0 && (
        <div className="print:hidden">
          <h2 className="mb-2 text-sm font-semibold text-[var(--muted)]">
            미리 보기
          </h2>
          <div className="rounded-md border border-[var(--line)]">
            <TradeSheet view={view} />
          </div>
        </div>
      )}
    </>
  );
}
