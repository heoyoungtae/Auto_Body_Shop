import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { PORTAL_STEPS } from "@/modules/money/credit-rules";
import { seoulDateTime } from "@/modules/platform/time";
import {
  liveOf,
  portalCustomers,
  portalOrders,
  techbayIntakeOrders,
  techbayStatus,
  techbayWaitingCount,
  techbayWatchInfo,
} from "@/modules/partner/service";
import type { TechbayOrder } from "@/modules/partner/techbay";
import {
  techbayOrderPreviews,
  techbayPreview,
  type TechbayPreview,
} from "@/modules/partner/techbay-preview";
import { koMoney } from "../_format";
import { AssistForm } from "../_assist";
import { CheckGroup, RadioRow, SelectField, Shell, TextField } from "../_input";
import {
  partnerApproveOn,
  partnerAwaiting,
} from "@/modules/repair/estimate-approval";
import { PARTNER_CHANNELS } from "@/modules/repair/estimate-rules";
import { requireUser, userMessage } from "../_lib/session";
import { SubmitButton } from "../_submit";
import {
  Badge,
  buttonClass,
  Card,
  Empty,
  ErrorBox,
  Notice,
  PageTitle,
} from "../_ui";
import { importAction, partnerApproveAction } from "./actions";
import { PortalSteps, TechbayCells } from "./portal-steps";
import { ListSearch } from "./list-search";
import { WaitingCount } from "./waiting-count";
import { RefreshStates } from "./refresh-states";

type Q = {
  customer?: string;
  load?: string;
  src?: string;
  error?: string;
  notice?: string;
};

/** 테크베이 상품화 접수(대표 지시 2026-12-02·12-03): 상품화접수(입고 전) 주문을 상담으로 불러오고, 입고 시작 때 그쪽 앱에도 입고완료를 보낸다.
 *  상품화 앱에서 누가 먼저 입고완료를 눌러 상품화접수 목록에서 빠진 건(놓친 건)도 같은 단추로 함께 읽는다.
 *  예전 '업체 주문 앱(입고완료 주문 읽어 오기)' 메뉴는 없앴고(대표 2026-12-03), 그 이력도 이 화면 목록에 함께 보인다. ?src 는 옛 주소라 무시한다 */
export default async function PortalOrdersPage({
  searchParams,
}: {
  searchParams: Promise<Q>;
}) {
  const q = await searchParams;
  const user = await requireUser();
  if (!can(user, "portal.order"))
    return (
      <p className="text-sm text-[var(--muted)]">
        테크베이 상품화 접수는 대표·공장장·상담원이 씁니다.
      </p>
    );
  const db = await getDb();
  const [st, custs, list, partnerOn, watch] = await Promise.all([
    techbayStatus(db),
    portalCustomers(db),
    portalOrders(db),
    partnerApproveOn(db),
    techbayWatchInfo(db),
  ]);
  // 간소화 '업체 고객 담당자 승인 기록'을 켰을 때만: 승인 기다리는 업체 견적을 여러 대 한 번에 기록(대표 2026-12-03)
  const awaiting = partnerOn ? await partnerAwaiting(db) : [];
  const techbayCusts = custs.filter((c) => c.portal === "techbay");
  const custId =
    q.customer && techbayCusts.some((c) => c.id === q.customer)
      ? q.customer
      : (techbayCusts[0]?.id ?? "");
  let loaded: Awaited<ReturnType<typeof techbayIntakeOrders>> | null = null;
  let loadError = "";
  let orderPreviews = new Map<string, TechbayPreview>();
  if (q.load && st.connected && custId) {
    try {
      loaded = await techbayIntakeOrders(db, user);
      // 읽기 전 목록에도 예상 견적(대표 2026-12-07 '입고할 차만 골라 읽기'). 저장하지 않는다
      if (loaded.connected)
        orderPreviews = await techbayOrderPreviews(
          db,
          custId,
          loaded.requested,
        ).catch(() => new Map());
    } catch (e) {
      loadError = userMessage(e);
    }
  }
  // 들어올 때마다 건수를 새로 읽는다(번호만, 읽어 온 목록을 보고 있을 때는 그 목록이 곧 건수라 생략)
  const waiting =
    st.connected && custId && !loaded
      ? await techbayWaitingCount(db, user)
      : null;
  // 마지막으로 상품화 앱을 읽은 시각(주문마다 남긴 것 가운데 가장 늦은 것)
  const lastLive = list.reduce<string | null>((m, o) => {
    const a = liveOf(o.o)?.at ?? null;
    return a && (!m || a > m) ? a : m;
  }, null);
  // 입고 전(RO 없음)이 위(불러온 차례 그대로), 그다음 RO 번호 큰 것부터
  const sorted = [...list].sort(
    (a, b) =>
      (a.ro ? 1 : 0) - (b.ro ? 1 : 0) ||
      (b.ro?.docNo ?? "").localeCompare(a.ro?.docNo ?? ""),
  );
  // 입고 전 테크베이 주문의 예상 견적 합계(대표 2026-12-07, 저장 안 함)
  const previews = new Map<string, number>();
  for (const o of sorted) {
    if (o.ro || o.o.platform !== "techbay" || !o.o.consultationId) continue;
    const p = await techbayPreview(db, o.o.consultationId).catch(() => null);
    if (p) previews.set(o.o.id, p.total);
  }
  const back = `/portal-orders${custId ? `?customer=${custId}` : ""}`;
  const label = (r: TechbayOrder) =>
    `${r.plateNo || "번호 없음"} ${[r.make, r.model, r.year && `${r.year}년`, r.mileage && `${r.mileage.toLocaleString("ko-KR")}km`].filter(Boolean).join(" ")} · ${
      r.items.length
        ? r.items
            .map((i) => i.content)
            .join(", ")
            .slice(0, 80)
        : "항목 없음"
    }${r.requestedAt ? ` · 요청 ${r.requestedAt.slice(0, 10)}` : ""}`;
  return (
    <>
      <PageTitle
        help="portal"
        sub="테크베이 상품화 앱의 '상품화접수'(차가 오기 전) 주문을 읽어 와 상담으로 만듭니다. 차가 와서 '입고 시작'을 누르면 상품화 앱의 그 건도 자동으로 입고완료가 됩니다. 상품화 앱에서 먼저 입고완료된 건(놓친 건)도 함께 읽어 옵니다."
        actions={
          <a
            href={st.url}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonClass("secondary")}
          >
            테크베이 열기 ↗
          </a>
        }
      >
        테크베이 상품화 접수
      </PageTitle>
      <ErrorBox message={q.error || loadError} />
      {q.notice && <Notice>{q.notice}</Notice>}
      <div className="grid gap-4 xl:grid-cols-3 xl:items-start">
        <div className="space-y-4 xl:col-span-2">
          <Card
            title="상품화 접수 불러오기"
            help={{ kind: "panel", id: "portal.import" }}
          >
            {!techbayCusts.length ? (
              <Empty
                action={
                  <Link href="/customers/new" className={buttonClass()}>
                    업체 고객 등록
                  </Link>
                }
              >
                테크베이로 주문하는 업체 고객이 없습니다. 업체 고객을 등록하고
                '주문 앱'을 테크베이로 고르세요.
              </Empty>
            ) : !st.connected ? (
              <p className="text-sm text-[var(--muted)]">
                먼저 오른쪽 '테크베이 연결'에서 설정 › 테크베이로 가 인증번호로
                로그인하세요.
              </p>
            ) : (
              <div className="space-y-3">
                <form method="get" className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="load" value="1" />
                  <div className="min-w-56">
                    <SelectField
                      help="portal.customer"
                      name="customer"
                      required
                      defaultValue={custId}
                      options={techbayCusts.map((c) => ({
                        value: c.id,
                        label: c.name,
                      }))}
                    />
                  </div>
                  <button className={buttonClass()}>
                    상품화 접수 읽어 오기
                  </button>
                  {waiting && <WaitingCount initial={waiting} />}
                </form>
                {loaded && !loaded.connected && (
                  <p className="text-sm text-[var(--danger)]">
                    테크베이 연결이 끝났습니다. 설정 › 테크베이에서 인증번호로
                    다시 로그인하세요.
                  </p>
                )}
                {loaded?.connected && (
                  <>
                    {/* 대표 2026-12-03: 단추는 하나, 무엇을 읽어 왔는지는 나눠 보인다(입고완료는 있을 때만) */}
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                      <Badge
                        tone={
                          loaded.requested.length + loaded.missed.length
                            ? "warn"
                            : "neutral"
                        }
                      >
                        읽어 온 {loaded.requested.length + loaded.missed.length}
                        건
                      </Badge>
                      <span className="text-xs text-[var(--muted)]">
                        테크베이 상품화접수 {loaded.requested.length}건
                        {loaded.missed.length
                          ? ` · 입고완료 ${loaded.missed.length}건(상품화 앱에서 먼저, ${loaded.since} 이후 요청)`
                          : ""}
                      </span>
                    </p>
                    {loaded.requested.length || loaded.missed.length ? (
                      <AssistForm
                        id="portal-import"
                        action={importAction}
                        className="space-y-3"
                      >
                        <input type="hidden" name="customerId" value={custId} />
                        {loaded.requested.length > 0 && (
                          <div className="space-y-1">
                            {/* 대표 2026-12-07: 실제 들어온 차만 골라 읽는다(처음엔 아무것도 안 고름). 줄마다 예상 금액, '입고'는 그 차만 읽고 작업 내용 확인으로 */}
                            <Shell
                              id="portal-orders-a"
                              helpKey="portal.orders"
                              label={`A. 상품화접수 ${loaded.requested.length}건 · 입고 전`}
                            >
                              <ul className="divide-y divide-[var(--line)] rounded-md border border-[var(--line)]">
                                {loaded.requested.map((r) => {
                                  const pv = orderPreviews.get(r.hashId);
                                  return (
                                    <li
                                      key={r.hashId}
                                      className="flex flex-wrap items-center gap-2 px-2.5 py-1.5 text-sm"
                                    >
                                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5">
                                        <input
                                          type="checkbox"
                                          name="order"
                                          value={r.hashId}
                                          data-assist="group"
                                          className="size-4 shrink-0"
                                        />
                                        <span className="min-w-0">
                                          {label(r)}
                                        </span>
                                      </label>
                                      {pv && (
                                        <span
                                          className="whitespace-nowrap text-xs tabular-nums"
                                          title={[
                                            `예상 견적(${pv.rateLabel}, 부가세 포함, 저장 안 함)`,
                                            ...pv.reqs.map(
                                              (q) =>
                                                `요${q.no} ${q.text}: ${q.skip ? "기타 요구" : q.why ? `확인 필요(${q.why})` : `${q.won.toLocaleString("ko-KR")}원`}`,
                                            ),
                                          ].join("\n")}
                                        >
                                          예상 <b>{koMoney(pv.total)}</b>
                                          {pv.open > 0 && (
                                            <span className="text-[var(--warn)]">
                                              {" "}
                                              · 확인 필요 {pv.open}
                                            </span>
                                          )}
                                          {pv.parts > 0 && (
                                            <span className="text-[var(--muted)]">
                                              {" "}
                                              · 부품값 별도
                                            </span>
                                          )}
                                        </span>
                                      )}
                                      <SubmitButton
                                        variant="secondary"
                                        name="one"
                                        value={r.hashId}
                                      >
                                        입고
                                      </SubmitButton>
                                    </li>
                                  );
                                })}
                              </ul>
                            </Shell>
                            <p className="text-xs text-[var(--muted)]">
                              들어온 차의 &apos;입고&apos;를 누르면 그 차만
                              상담으로 읽고 작업 내용 확인으로 갑니다. 확인을
                              마치면 입고되고 상품화 앱에 입고완료가 갑니다.
                              예상 금액은 오늘 업체 단가로 계산한 것이며
                              저장하지 않습니다(마우스를 올리면 줄마다).
                            </p>
                          </div>
                        )}
                        {loaded.missed.length > 0 && (
                          <div className="space-y-1">
                            <p className="text-sm font-medium">
                              B. 입고완료 {loaded.missed.length}건 · 상품화
                              앱에서 먼저 입고완료된 놓친 건(입고완료는 다시
                              보내지 않음)
                            </p>
                            <CheckGroup
                              help="portal.missed"
                              name="missed"
                              defaultChecked={loaded.missed.map(
                                (r) => r.hashId,
                              )}
                              options={loaded.missed.map((r) => ({
                                value: r.hashId,
                                label: label(r),
                              }))}
                            />
                          </div>
                        )}
                        <div className="flex flex-wrap gap-2">
                          <SubmitButton>
                            고른 주문을 상담으로 만들기
                          </SubmitButton>
                          {loaded.missed.length > 0 && (
                            <SubmitButton
                              variant="secondary"
                              name="intent"
                              value="skip"
                            >
                              고른 입고완료 건은 불러오지 않음(목록에서 빼기)
                            </SubmitButton>
                          )}
                        </div>
                      </AssistForm>
                    ) : (
                      <Empty>
                        새로 불러올 주문이 없습니다(이미 불러온 주문은 빼고
                        보입니다).
                      </Empty>
                    )}
                  </>
                )}
              </div>
            )}
          </Card>

          {partnerOn && (
            <div id="partner-approve">
              <Card
                title={`승인 기다리는 업체 견적 ${awaiting.length}건`}
                help={{ kind: "panel", id: "portal.partnerApprove" }}
              >
                {awaiting.length ? (
                  <AssistForm
                    id="partner-approve"
                    action={partnerApproveAction}
                    className="space-y-3"
                  >
                    <input type="hidden" name="back" value={back} />
                    <CheckGroup
                      help="portal.approveIds"
                      name="est"
                      options={awaiting.map((a) => ({
                        value: a.id,
                        label: `${a.plateNo} ${a.model ?? ""} · ${a.customerName} · ${a.docNo} · ${a.total.toLocaleString("ko-KR")}원${a.issuedOn ? ` · 발급 ${a.issuedOn.slice(5)}` : ""}`,
                      }))}
                    />
                    <RadioRow
                      help="approve.channel"
                      name="channel"
                      required
                      options={Object.entries(PARTNER_CHANNELS).map(
                        ([value, label]) => ({ value, label }),
                      )}
                    />
                    <TextField
                      help="approve.partnerName"
                      name="approverName"
                      required
                      defaultValue={awaiting[0].customerName}
                      from="고객 기록"
                    />
                    <TextField help="approve.partnerNote" name="partnerNote" />
                    <SubmitButton>고른 견적 승인 기록</SubmitButton>
                  </AssistForm>
                ) : (
                  <Empty>승인을 기다리는 업체 견적이 없습니다.</Empty>
                )}
              </Card>
            </div>
          )}

          <Card
            title={`불러온 주문 ${list.length}건`}
            help={{ kind: "panel", id: "portal.todo" }}
            actions={
              <span className="flex flex-wrap items-center gap-2">
                {list.length > 0 && (
                  <ListSearch target="portal-list" total={list.length} />
                )}
                {st.connected &&
                  list.some((o) => o.o.platform === "techbay") && (
                    <RefreshStates last={lastLive} />
                  )}
              </span>
            }
          >
            {list.length ? (
              // 대표 2026-12-04 "정렬하고": 칸을 세로로 맞춘 표. 입고 전(RO 없음)이 위, 그다음 RO 번호 큰 것부터
              // 폭이 좁으면(Ctrl+ 확대 등, 대표 2026-12-06) 일시·업체·단계 글이 두 줄로 접혀 패널 안에 들고, 그래도 넓으면 표만 옆으로 밀어 본다
              <div id="portal-list" className="overflow-x-auto">
                <table className="text-sm">
                  {/* 열 제목(대표 2026-12-06 "열 제목도 추가") */}
                  <thead>
                    <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                      {[
                        "불러온 일시",
                        "번호판",
                        "업체",
                        "주문 번호",
                        "수리 건",
                      ].map((h) => (
                        <th
                          key={h}
                          scope="col"
                          className="pb-1.5 pr-3 font-medium"
                        >
                          {h}
                        </th>
                      ))}
                      {list.every((o) => o.o.platform === "techbay") ? (
                        [
                          "상품화접수",
                          "입고완료",
                          "결과보고서",
                          "상품화 완료",
                        ].map((h) => (
                          <th
                            key={h}
                            scope="col"
                            className="pb-1.5 pr-2 font-medium"
                          >
                            {h}
                          </th>
                        ))
                      ) : (
                        <th
                          scope="col"
                          colSpan={4}
                          className="whitespace-nowrap pb-1.5 font-medium"
                        >
                          진행 단계
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {sorted.map((o) => {
                      const live = liveOf(o.o);
                      const q = [
                        seoulDateTime(o.o.createdAt.toISOString()).slice(5),
                        o.o.plateNo,
                        o.customerName,
                        o.o.extNo ?? o.o.extId,
                        o.ro?.docNo ?? "상담 입고 전",
                        live?.label,
                      ]
                        .filter(Boolean)
                        .join(" ");
                      return (
                        <tr key={o.o.id} data-q={q}>
                          {/* 대표 2026-12-05 "불러온 일시를 앞에" */}
                          <td
                            className="py-1.5 pr-3 text-xs tabular-nums text-[var(--muted)]"
                            title="이 앱으로 불러온 일시"
                          >
                            {seoulDateTime(o.o.createdAt.toISOString()).slice(
                              5,
                            )}
                          </td>
                          <td className="whitespace-nowrap py-1.5 pr-3 font-semibold">
                            {o.o.plateNo ?? "-"}
                          </td>
                          <td className="py-1.5 pr-3">{o.customerName}</td>
                          <td className="break-all py-1.5 pr-3 text-xs text-[var(--muted)]">
                            {o.o.extNo ?? o.o.extId}
                          </td>
                          <td className="whitespace-nowrap py-1.5 pr-3">
                            {o.ro ? (
                              <Link
                                href={`/repairs/${o.ro.id}#portal`}
                                className="text-[var(--accent)] hover:underline"
                              >
                                {o.ro.docNo}
                              </Link>
                            ) : (
                              o.o.consultationId && (
                                <Link
                                  href={`/consults/${o.o.consultationId}${previews.has(o.o.id) ? "#estimate-preview" : ""}`}
                                  className="text-[var(--accent)] hover:underline"
                                  title={
                                    previews.has(o.o.id)
                                      ? "업체 단가표로 미리 계산한 예상 견적(부가세 포함, 부품값 별도). 누르면 줄마다 봅니다"
                                      : undefined
                                  }
                                >
                                  상담(입고 전)
                                  {previews.has(o.o.id) && (
                                    <span className="ml-1 text-xs tabular-nums">
                                      · 예상 {koMoney(previews.get(o.o.id)!)}
                                    </span>
                                  )}
                                </Link>
                              )
                            )}
                          </td>
                          {o.o.platform === "techbay" ? (
                            <TechbayCells v={o} back={back} />
                          ) : (
                            <td colSpan={4} className="py-1.5">
                              <span className="flex flex-wrap items-center gap-2">
                                {o.todo.length ? (
                                  <Badge tone="warn">
                                    등록할 것:{" "}
                                    {o.todo
                                      .map((s) => PORTAL_STEPS[s])
                                      .join("·")}
                                  </Badge>
                                ) : o.posted.length ? (
                                  <Badge tone="ok">등록 끝</Badge>
                                ) : null}
                                {o.todo.length > 0 && (
                                  <PortalSteps v={o} back={back} />
                                )}
                              </span>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty>아직 불러온·이은 주문이 없습니다.</Empty>
            )}
          </Card>
        </div>

        <Card
          title="테크베이 연결"
          help={{ kind: "panel", id: "portal.connect" }}
        >
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={st.connected ? "ok" : "danger"}>
              {st.connected ? "연결됨" : "연결 안 됨"}
            </Badge>
            {st.connected && (
              <span className="text-xs text-[var(--muted)]">
                {st.shop} · {st.at ? seoulDateTime(st.at) : ""} 로그인
              </span>
            )}
            {watch.on && (
              <Badge tone={watch.error ? "danger" : "ok"}>
                {watch.error === "login"
                  ? "감시: 로그인 끊김"
                  : watch.error
                    ? "감시: 읽기 실패"
                    : `감시 켜짐 ${watch.from}~${watch.to}`}
              </Badge>
            )}
          </p>
          {/* 테크베이 설정은 설정 › 테크베이 한 화면에 모았다(대표 결정 2026-12-03) */}
          <Link
            href={`/settings/techbay${st.connected ? "" : "?tab=connect"}`}
            className={`${buttonClass(st.connected ? "secondary" : "primary")} mt-2`}
          >
            {st.connected ? "설정 › 테크베이" : "설정 › 테크베이에서 로그인"}
          </Link>
        </Card>
      </div>
    </>
  );
}
