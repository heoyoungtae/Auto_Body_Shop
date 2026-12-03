import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { PORTAL_STEPS } from "@/modules/money/credit-rules";
import { seoulDateTime } from "@/modules/platform/time";
import { listStatusOf, portalCustomers, portalOrders, techbayOrders, techbayPartScan, techbayStatus, techbayWaitingCount, techbayWatchInfo, WATCH_ROLES } from "@/modules/partner/service";
import type { TechbayOrder } from "@/modules/partner/techbay";
import { AssistForm } from "../_assist";
import { CheckGroup, NumberField, RadioRow, SelectField, TextField } from "../_input";
import { ROLE_LABEL } from "@/modules/auth/roles";
import { partnerApproveOn, partnerAwaiting } from "@/modules/repair/estimate-approval";
import { PARTNER_CHANNELS } from "@/modules/repair/estimate-rules";
import { requireUser, userMessage } from "../_lib/session";
import { SubmitButton } from "../_submit";
import { Badge, buttonClass, Card, Empty, ErrorBox, Notice, PageTitle } from "../_ui";
import { importAction, partnerApproveAction, techbayAction } from "./actions";
import { PortalSteps } from "./portal-steps";
import { WaitingCount } from "./waiting-count";

type Q = { customer?: string; load?: string; src?: string; parts?: string; error?: string; notice?: string };

/** 업체 주문 앱: 테크베이에 로그인해 주문을 확인·불러오고, 그쪽 앱에 등록할 진행 상태를 챙긴다.
 *  ?src=requested 는 메뉴 '테크베이 상품화 접수'(대표 지시 2026-12-02): 상품화접수(입고 전) 주문을 상담으로 불러오고,
 *  입고 시작 때 그쪽 앱에도 입고완료를 보낸다. 확인될 때까지 현행(입고완료 주문 읽어 오기)과 함께 쓴다 */
export default async function PortalOrdersPage({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const src = listStatusOf(q.src);
  const req = src === "requested";
  const user = await requireUser();
  if (!can(user, "portal.order")) return <p className="text-sm text-[var(--muted)]">업체 주문 앱은 대표·공장장·상담원이 씁니다.</p>;
  const db = await getDb();
  const [st, custs, list, partnerOn, watch] = await Promise.all([techbayStatus(db), portalCustomers(db), portalOrders(db), partnerApproveOn(db), techbayWatchInfo(db)]);
  // 간소화 '업체 고객 담당자 승인 기록'을 켰을 때만: 승인 기다리는 업체 견적을 여러 대 한 번에 기록(대표 2026-12-03)
  const awaiting = partnerOn ? await partnerAwaiting(db) : [];
  const techbayCusts = custs.filter((c) => c.portal === "techbay");
  const custId = q.customer && techbayCusts.some((c) => c.id === q.customer) ? q.customer : (techbayCusts[0]?.id ?? "");
  let loaded: { connected: boolean; rows: TechbayOrder[] } | null = null;
  let loadError = "";
  if (q.load && st.connected && custId) {
    try {
      loaded = await techbayOrders(db, user, undefined, src);
    } catch (e) {
      loadError = userMessage(e);
    }
  }
  // 들어올 때마다 그쪽 탭의 건수를 새로 읽는다(번호만, 읽어 온 목록을 보고 있을 때는 그 목록이 곧 건수라 생략)
  const waiting = st.connected && custId && !loaded ? await techbayWaitingCount(db, user, src) : null;
  let parts: Awaited<ReturnType<typeof techbayPartScan>> | null = null;
  // 임시(대표 2026-12-02): 상품화 앱 입고완료 건 부품 요청 확인. 대표만, 2단계(결과보고 동기화)에서 주문 카드에 저절로 보이면 지운다
  const partsCheck = user.roles.includes("owner");
  if (q.parts && st.connected && partsCheck) {
    try {
      parts = await techbayPartScan(db, user, undefined, q.parts === "done" ? "completed" : "reception_completed");
    } catch (e) {
      loadError = userMessage(e);
    }
  }
  const qs = [req && "src=requested", custId && `customer=${custId}`].filter(Boolean).join("&");
  const back = `/portal-orders${qs ? `?${qs}` : ""}`;
  const todo = list.filter((o) => o.todo.length && o.ro);
  // 상품화 접수 화면: 상품화접수에서 불러온 주문만(입고 전·입고완료 보내기 남은 것 먼저)
  const shown = req ? list.filter((o) => o.autoIntake) : list;
  return (
    <>
      <PageTitle
        help="portal"
        sub={
          req
            ? "테크베이 상품화 앱의 '상품화접수'(차가 오기 전) 주문을 읽어 와 상담으로 만듭니다. 차가 와서 '입고 시작'을 누르면 상품화 앱의 그 건도 자동으로 입고완료가 됩니다."
            : "테크베이처럼 업체 고객이 자기 앱으로 주문하는 경우입니다. 이 화면에서 주문을 읽어 와 상담으로 만들고, 수리가 진행되면 그쪽 앱에 진행 상태를 등록했는지 챙깁니다."
        }
        actions={
          <a href={st.url} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary")}>
            테크베이 열기 ↗
          </a>
        }
      >
        {req ? "테크베이 상품화 접수" : "업체 주문 앱"}
      </PageTitle>
      <ErrorBox message={q.error || loadError} />
      {q.notice && <Notice>{q.notice}</Notice>}
      <div className="grid gap-4 xl:grid-cols-3 xl:items-start">
        <div className="space-y-4 xl:col-span-2">
          <Card title={req ? "상품화 접수 불러오기" : "테크베이 주문 불러오기"} help={{ kind: "panel", id: "portal.import" }}>
            {!techbayCusts.length ? (
              <Empty action={<Link href="/customers/new" className={buttonClass()}>업체 고객 등록</Link>}>테크베이로 주문하는 업체 고객이 없습니다. 업체 고객을 등록하고 '주문 앱'을 테크베이로 고르세요.</Empty>
            ) : !st.connected ? (
              <p className="text-sm text-[var(--muted)]">먼저 오른쪽 '테크베이 연결'에서 인증번호로 로그인하세요.</p>
            ) : (
              <div className="space-y-3">
                <form method="get" className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="load" value="1" />
                  {req && <input type="hidden" name="src" value="requested" />}
                  <div className="min-w-56">
                    <SelectField help="portal.customer" name="customer" required defaultValue={custId} options={techbayCusts.map((c) => ({ value: c.id, label: c.name }))} />
                  </div>
                  <button className={buttonClass()}>{req ? "상품화 접수 읽어 오기" : "입고완료 주문 읽어 오기"}</button>
                  {waiting && <WaitingCount src={src} initial={waiting} label={req ? "상품화접수" : "입고완료"} />}
                </form>
                {loaded && !loaded.connected && <p className="text-sm text-[var(--danger)]">테크베이 연결이 끝났습니다. 인증번호로 다시 로그인하세요.</p>}
                {loaded?.connected &&
                  (loaded.rows.length ? (
                    <AssistForm id="portal-import" action={importAction} className="space-y-3">
                      <input type="hidden" name="customerId" value={custId} />
                      <input type="hidden" name="src" value={src} />
                      <CheckGroup
                        help="portal.orders"
                        name="order"
                        defaultChecked={loaded.rows.map((r) => r.hashId)}
                        options={loaded.rows.map((r) => ({
                          value: r.hashId,
                          label: `${r.plateNo || "번호 없음"} ${[r.make, r.model, r.year && `${r.year}년`, r.mileage && `${r.mileage.toLocaleString("ko-KR")}km`].filter(Boolean).join(" ")} · ${r.items.length ? r.items.map((i) => i.content).join(", ").slice(0, 80) : "항목 없음"}${r.requestedAt ? ` · 요청 ${r.requestedAt.slice(0, 10)}` : ""}`,
                        }))}
                      />
                      <SubmitButton>고른 주문을 상담으로 만들기</SubmitButton>
                    </AssistForm>
                  ) : (
                    <Empty>새로 불러올 주문이 없습니다(이미 불러온 주문은 빼고 보입니다).</Empty>
                  ))}
              </div>
            )}
          </Card>

          {partnerOn && (
            <div id="partner-approve">
              <Card title={`승인 기다리는 업체 견적 ${awaiting.length}건`} help={{ kind: "panel", id: "portal.partnerApprove" }}>
                {awaiting.length ? (
                  <AssistForm id="partner-approve" action={partnerApproveAction} className="space-y-3">
                    <input type="hidden" name="back" value={back} />
                    <CheckGroup
                      help="portal.approveIds"
                      name="est"
                      options={awaiting.map((a) => ({
                        value: a.id,
                        label: `${a.plateNo} ${a.model ?? ""} · ${a.customerName} · ${a.docNo} · ${a.total.toLocaleString("ko-KR")}원${a.issuedOn ? ` · 발급 ${a.issuedOn.slice(5)}` : ""}`,
                      }))}
                    />
                    <RadioRow help="approve.channel" name="channel" required options={Object.entries(PARTNER_CHANNELS).map(([value, label]) => ({ value, label }))} />
                    <TextField help="approve.partnerName" name="approverName" required defaultValue={awaiting[0].customerName} from="고객 기록" />
                    <TextField help="approve.partnerNote" name="partnerNote" />
                    <SubmitButton>고른 견적 승인 기록</SubmitButton>
                  </AssistForm>
                ) : (
                  <Empty>승인을 기다리는 업체 견적이 없습니다.</Empty>
                )}
              </Card>
            </div>
          )}

          {!req && st.connected && partsCheck && (
            <details open={!!q.parts} className="rounded-md border border-dashed border-[var(--line)] text-sm">
              <summary className="cursor-pointer px-3 py-2 text-xs text-[var(--muted)]">임시 확인(대표만, 확인 끝나면 지움): 상품화 앱 부품 요청·반납 위치·결과</summary>
              <div className="space-y-2 border-t border-[var(--line)] p-3">
                <form method="get" className="flex flex-wrap items-center gap-2">
                  {custId && <input type="hidden" name="customer" value={custId} />}
                  <button name="parts" value="1" className={buttonClass("secondary")}>입고완료 건 읽어 보기</button>
                  <button name="parts" value="done" className={buttonClass("secondary")}>상품화완료 건 읽어 보기(최근 5건)</button>
                  <span className="text-xs text-[var(--muted)]">상품화 앱의 입고완료 건을 하나씩 읽기만 합니다(바꾸지 않음)</span>
                </form>
                {parts && !parts.connected && <p className="text-[var(--danger)]">테크베이 연결이 끝났습니다. 인증번호로 다시 로그인하세요.</p>}
                {parts?.connected &&
                  (parts.rows.length ? (
                    <ul className="divide-y divide-[var(--line)]">
                      {parts.rows.map((r) => (
                        <li key={r.hashId} className="py-1.5">
                          <p className="flex flex-wrap items-center gap-2">
                            <b>{r.plateNo || "번호 없음"}</b>
                            <span className="text-xs text-[var(--muted)]">{r.carName}</span>
                            {r.status && <Badge tone="neutral">{r.status}</Badge>}
                            {r.requests ? <Badge tone="warn">부품 요청 {r.requests}건</Badge> : <Badge tone="neutral">부품 요청 없음</Badge>}
                            {r.waiting.length > 0 && <Badge tone="warn">부품대기 {r.waiting.length}</Badge>}
                          </p>
                          {r.waiting.length > 0 && <p className="text-xs text-[var(--muted)]">부품대기: {r.waiting.join(", ")}</p>}
                          {r.keys.length > 0 && <p className="text-xs text-[var(--muted)]">찾은 곳: {r.keys.join(", ")}</p>}
                          <p className="text-xs text-[var(--muted)]">반납 위치: {r.spots.length ? r.spots.join(", ") : "찾지 못함"}</p>
                          {r.options && (
                            <details className="text-xs">
                              <summary className="cursor-pointer text-[var(--accent)]">고를 수 있는 반납 구역</summary>
                              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-[var(--panel-2,transparent)] p-2">{r.options}</pre>
                            </details>
                          )}
                          {r.result && (
                            <details className="text-xs">
                              <summary className="cursor-pointer text-[var(--accent)]">결과(주문 상세 result) 원문</summary>
                              <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded bg-[var(--panel-2,transparent)] p-2">{r.result}</pre>
                            </details>
                          )}
                          {r.groups && (
                            <details className="text-xs">
                              <summary className="cursor-pointer text-[var(--accent)]">결과보고서: 요청 항목별 결과·사진(주문 상세 groups) 원문</summary>
                              <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded bg-[var(--panel-2,transparent)] p-2">{r.groups}</pre>
                            </details>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <Empty>{q.parts === "done" ? "상품화완료" : "입고완료"} 건이 없습니다.</Empty>
                  ))}
              </div>
            </details>
          )}

          <Card title={req ? `상품화 접수에서 불러온 주문 ${shown.length}건` : `그쪽 앱에 등록할 진행 상태 ${todo.length}건`} help={{ kind: "panel", id: "portal.todo" }}>
            {shown.length ? (
              <ul className="divide-y divide-[var(--line)] text-sm">
                {shown.map((o) => (
                  <li key={o.o.id} className="space-y-1 py-2">
                    <p className="flex flex-wrap items-center gap-2">
                      <b>{o.o.plateNo ?? "-"}</b>
                      <span>{o.customerName}</span>
                      <span className="text-xs text-[var(--muted)]">주문 {o.o.extNo ?? o.o.extId}</span>
                      {o.ro ? (
                        <Link href={`/repairs/${o.ro.id}#portal`} className="text-[var(--accent)] hover:underline">
                          {o.ro.docNo}
                        </Link>
                      ) : (
                        o.o.consultationId && (
                          <Link href={`/consults/${o.o.consultationId}`} className="text-[var(--accent)] hover:underline">
                            상담(입고 전)
                          </Link>
                        )
                      )}
                      {o.todo.length ? <Badge tone="warn">등록할 것: {o.todo.map((s) => PORTAL_STEPS[s]).join("·")}</Badge> : o.posted.length ? <Badge tone="ok">등록 끝</Badge> : null}
                    </p>
                    {(o.todo.length > 0 || (req && o.posted.length > 0)) && <PortalSteps v={o} back={back} />}
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>아직 불러온·이은 주문이 없습니다.</Empty>
            )}
          </Card>
        </div>

        <Card title="테크베이 연결" help={{ kind: "panel", id: "portal.connect" }}>
          <div className="space-y-3 text-sm">
            <p className="flex flex-wrap items-center gap-2">
              <Badge tone={st.connected ? "ok" : "neutral"}>{st.connected ? "연결됨" : "연결 안 됨"}</Badge>
              {st.connected && (
                <span className="text-xs text-[var(--muted)]">
                  {st.shop} · {st.phone} · {st.at ? seoulDateTime(st.at) : ""} 로그인
                </span>
              )}
            </p>
            {st.connected ? (
              <form action={techbayAction}>
                <input type="hidden" name="intent" value="logout" />
                <input type="hidden" name="back" value={back} />
                <SubmitButton variant="secondary">연결 끊기</SubmitButton>
              </form>
            ) : (
              <>
                <AssistForm id="tb-code" action={techbayAction} className="space-y-2" guard={false}>
                  <input type="hidden" name="intent" value="code" />
                  <input type="hidden" name="back" value={back} />
                  <TextField help="portal.phone" name="phone" required inputMode="tel" defaultValue={st.savedPhone} from={st.savedPhone ? "연결 설정" : undefined} />
                  <SubmitButton variant="secondary">인증번호 받기</SubmitButton>
                </AssistForm>
                {st.waitingCode && (
                  <AssistForm id="tb-login" action={techbayAction} className="space-y-2" guard={false}>
                    <input type="hidden" name="intent" value="login" />
                    <input type="hidden" name="back" value={back} />
                    <TextField help="portal.code" name="code" required inputMode="numeric" autoComplete="one-time-code" />
                    <SubmitButton>로그인</SubmitButton>
                  </AssistForm>
                )}
              </>
            )}
            <details className="rounded-md border border-[var(--line)]">
              <summary className="cursor-pointer px-3 py-2 text-xs text-[var(--accent)]">연결 설정(웹 주소·로그인 휴대폰)</summary>
              <AssistForm id="tb-settings" action={techbayAction} className="space-y-2 border-t border-[var(--line)] p-3">
                <input type="hidden" name="intent" value="settings" />
                <input type="hidden" name="back" value={back} />
                <TextField help="portal.url" name="url" type="url" defaultValue={st.url} />
                <TextField help="portal.phone" name="phone" inputMode="tel" defaultValue={st.savedPhone} />
                <SubmitButton variant="secondary">설정 저장</SubmitButton>
              </AssistForm>
            </details>
          </div>
        </Card>

        <Card title="상품화 접수 감시" help={{ kind: "panel", id: "portal.watch" }}>
          <div className="space-y-3 text-sm">
            <p className="flex flex-wrap items-center gap-2">
              <Badge tone={!watch.on ? "neutral" : watch.error ? "danger" : "ok"}>{!watch.on ? "꺼짐" : watch.error === "login" ? "로그인 끊김" : watch.error ? "읽기 실패" : "켜짐"}</Badge>
              {watch.on && (
                <span className="text-xs text-[var(--muted)]">
                  영업일 {watch.from}~{watch.to}, {watch.every}분마다
                  {watch.lastOk ? ` · 마지막 확인 ${seoulDateTime(watch.lastOk)}` : " · 아직 읽지 않음"}
                </span>
              )}
            </p>
            <AssistForm id="tb-watch" action={techbayAction} className="space-y-2">
              <input type="hidden" name="intent" value="watch" />
              <input type="hidden" name="back" value={back} />
              <RadioRow help="portal.watchOn" name="on" defaultValue={watch.on ? "1" : "0"} options={[{ value: "1", label: "켜기", tone: "ok" }, { value: "0", label: "끄기" }]} />
              <CheckGroup help="portal.watchRoles" name="roles" options={WATCH_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }))} defaultChecked={watch.roles} />
              <TextField help="portal.watchFrom" name="from" type="time" required defaultValue={watch.from} />
              <TextField help="portal.watchTo" name="to" type="time" required defaultValue={watch.to} />
              <NumberField help="portal.watchEvery" name="every" unit="분" min={1} max={60} required defaultValue={watch.every} />
              <SubmitButton variant="secondary">감시 설정 저장</SubmitButton>
            </AssistForm>
          </div>
        </Card>
      </div>
    </>
  );
}
