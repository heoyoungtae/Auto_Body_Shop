// 그쪽 앱(테크베이 등) 진행 상태 '등록함' 단추 줄 — 업체 주문 앱 화면과 수리 건 화면이 같이 쓴다
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { PORTAL_STEPS, PORTAL_SYNC } from "@/modules/money/credit-rules";
import { seoulDateTime } from "@/modules/platform/time";
import { liveOf, type PortalLink, type portalOrderView } from "@/modules/partner/service";
import { Badge } from "../_ui";
import { SubmitButton } from "../_submit";
import { portalStepAction } from "./actions";

type V = NonNullable<Awaited<ReturnType<typeof portalOrderView>>>;

/** '등록함'을 누를 때 그쪽 앱에서 읽은 상태: "· 테크베이 입고완료 12-02 10:30" */
function ExtNote({ ext }: { ext: NonNullable<V["posted"][number]["ext"]> }) {
  if ("error" in ext) return <span className="text-[var(--muted)]"> · 그쪽 상태 못 읽음</span>;
  return (
    <span className="text-[var(--muted)]" title={`${seoulDateTime(ext.readAt)}에 테크베이에서 읽음`}>
      {" "}
      · 테크베이 {ext.label || "상태 모름"}
      {/* 그쪽이 시각을 주지 않으면 붙이지 않는다(대표 2026-12-03 "시각 없음을 표시할 필요가 있는가") */}
      {ext.at ? ` ${seoulDateTime(ext.at).slice(5)}` : ""}
    </span>
  );
}

/** 그쪽 앱과의 연결 상태 한 줄: 주문 불러오기 로그인, 진행 상태 자동 반영 여부 */
export function PortalLinkLine({ link, techbay = false }: { link: PortalLink; techbay?: boolean }) {
  const o = link.orders;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <span className="text-[var(--muted)]">연결 상태</span>
      {o && (
        <span className="flex items-center gap-1">
          <Badge tone={o.connected ? "ok" : "warn"}>주문 불러오기 {o.connected ? "연결됨" : "연결 안 됨"}</Badge>
          {o.connected ? (
            <span className="text-[var(--muted)]">{o.at ? `${seoulDateTime(o.at).slice(5)} 로그인` : ""}</span>
          ) : (
            <Link href="/portal-orders" className="text-[var(--accent)] hover:underline">
              연결하기
            </Link>
          )}
        </span>
      )}
      {techbay ? (
        <span className="text-[var(--muted)]">입고완료는 입고 시작 때 저절로 보내고, 상품화 완료는 상품화 앱에서 합니다</span>
      ) : (
        <span className="flex items-center gap-1">
          <Badge tone={link.sync === "synced" ? "ok" : link.sync === "stopped" ? "danger" : "neutral"}>진행 상태 {PORTAL_SYNC[link.sync]}</Badge>
          {link.sync === "manual" && <span className="text-[var(--muted)]">그쪽 앱에서 직접 바꾼 뒤 아래 &lsquo;등록함&rsquo;을 누릅니다</span>}
        </span>
      )}
    </p>
  );
}

/** 테크베이(대표 결정 2026-12-03): '등록함' 단추 없이 상품화 앱 단계만 보여 준다.
 *  입고완료: 상품화접수에서 불러온 건은 입고 시작 때 자동(실패했으면 다시 보내기), 입고완료 목록에서 불러온 건(놓친 건 포함)은 상품화 앱에서 먼저 입고완료.
 *  대표 2026-12-04 "'상품화 앱에서' 문구 삭제하고 한 줄로": 칩은 단계 이름만, 설명은 마우스를 올리면(title). 목록에서는 단계마다 표 칸(TechbayCells).
 *  상품화 완료 등 그쪽 지금 상태는 갱신(payload.live)에서 읽는다 */
function techbayChips(v: V, back: string): ReactNode[] {
  const done = v.posted.find((p) => p.step === "intake");
  const live = liveOf(v.o);
  const finished = live?.status === "completed";
  const inThere = finished || live?.status === "reception_completed";
  const box = "whitespace-nowrap rounded-md border px-2 py-0.5 text-xs";
  const ok = `${box} border-[var(--ok)] bg-[var(--ok-soft)]`;
  const wait = `${box} border-dashed border-[var(--line)] text-[var(--muted)]`;
  const odd = live && !["requested", "reception_completed", "completed"].includes(live.status);
  return [
    <span key="req" className={ok} title="상품화 앱 상품화접수">✓ 상품화접수</span>,
    done ? (
        <span className={ok} title={done.auto ? "입고 시작 때 상품화 앱에 저절로 보냄" : "상품화 앱 입고완료"}>
          ✓ 입고완료 {seoulDateTime(done.at).slice(5)}
          {done.auto && <span className="text-[var(--muted)]"> 자동</span>}
        </span>
      ) : !v.autoIntake || inThere ? (
        <span className={ok} title="상품화 앱에서 먼저 입고완료(입고완료 목록에서 불러옴)">
          ✓ 입고완료
        </span>
      ) : v.reached.includes("intake") ? (
        <>
          <Badge tone="warn">입고완료 못 보냄</Badge>
          <form action={portalStepAction}>
            <input type="hidden" name="intent" value="sync" />
            <input type="hidden" name="orderId" value={v.o.id} />
            <input type="hidden" name="back" value={back} />
            <SubmitButton>상품화 앱에 입고완료 보내기</SubmitButton>
          </form>
          <form action={portalStepAction}>
            <input type="hidden" name="orderId" value={v.o.id} />
            <input type="hidden" name="step" value="intake" />
            <input type="hidden" name="back" value={back} />
            <SubmitButton variant="secondary">그쪽에서 직접 했음</SubmitButton>
          </form>
        </>
      ) : (
        <span className={wait} title="입고 시작 때 상품화 앱에 저절로 보냄">입고완료</span>
      ),
    // 대표 2026-12-04: '결과보고서(상태)' — 부품대기 n / 작업불가 n / 작업완료 n 중 있는 것만, 모두 없으면 '없음'.
    // 입고완료 전에는 결과보고서가 없어 흐리게 '결과보고서'만
    (() => {
        const rp = live?.report;
        if (!inThere && !rp) return <span className={wait} title="입고완료 뒤 상품화 앱 결과보고서에 항목별 결과·사진을 적음">결과보고서</span>;
        const parts = rp ? [rp.pending && `부품대기 ${rp.pending}`, rp.fail && `작업불가 ${rp.fail}`, rp.done && `작업완료 ${rp.done}`].filter(Boolean).join(" / ") : "";
        const tone = rp?.pending || rp?.fail ? `${box} border-[var(--warn)] bg-[var(--warn-soft)]` : rp?.done ? ok : wait;
        const chip = <span className={tone}>결과보고서({parts || "없음"})</span>;
        // 대표 2026-12-05 "결과보고서 클릭 시 내용을 볼 수 있을까": 누르면 요청 항목별 결과·메모·사진 수를 펼친다
        if (!rp?.items?.length) return <span title="상품화 앱 결과보고서의 요청 항목별 결과(다음 갱신 때 내용도 읽음)">{chip}</span>;
        return (
          <details className="relative">
            <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden" title="눌러서 결과보고서 내용 보기">
              {chip}
            </summary>
            <div className="absolute right-0 z-20 mt-1 w-[26rem] max-w-[90vw] rounded-md border border-[var(--line)] bg-[var(--surface)] p-2 text-xs shadow-[var(--shadow)]">
              <ul className="divide-y divide-[var(--line)]">
                {rp.items.map((it, i) => (
                  <li key={i} className="flex gap-2 py-1 whitespace-normal">
                    <span className={`shrink-0 font-medium ${/부품|불가/.test(it.result) ? "text-[var(--warn)]" : it.result ? "text-[var(--ok)]" : "text-[var(--muted)]"}`}>{it.result || "결과 없음"}</span>
                    <span className="min-w-0">
                      {it.type && <span className="text-[var(--muted)]">[{it.type}] </span>}
                      {it.content || "-"}
                      {it.memo && <span className="block text-[var(--muted)]">메모: {it.memo}</span>}
                    </span>
                    {it.photos > 0 && <span className="ml-auto shrink-0 text-[var(--muted)]">사진 {it.photos}</span>}
                  </li>
                ))}
              </ul>
              {v.url && (
                <a href={v.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-[var(--accent)] hover:underline">
                  상품화 앱에서 사진 보기 ↗
                </a>
              )}
            </div>
          </details>
        );
      })(),
    <span key="fin" className="inline-flex items-center gap-2">
      <span className={finished ? ok : wait} title="상품화 앱에서 상품화 완료">
        {finished ? "✓ " : ""}상품화 완료
      </span>
      {odd && <Badge tone="warn">상품화 앱: {live.label || live.status}</Badge>}
    </span>,
  ];
}

function TechbaySteps({ v, back }: { v: V; back: string }) {
  return <span className="flex flex-wrap items-center gap-2">{techbayChips(v, back).map((c, i) => <Fragment key={i}>{c}</Fragment>)}</span>;
}

/** 상품화 접수 목록 표(대표 2026-12-04 "정렬"): 단계마다 칸 하나씩, 줄마다 같은 자리에 선다 */
export function TechbayCells({ v, back }: { v: V; back: string }) {
  return (
    <>
      {techbayChips(v, back).map((c, i) => (
        <td key={i} className="whitespace-nowrap py-1.5 pr-2 align-middle">
          {i === 1 ? <span className="flex items-center gap-2">{c}</span> : c}
        </td>
      ))}
    </>
  );
}

export function PortalSteps({ v, back }: { v: V; back: string }) {
  if (v.o.platform === "techbay") return <TechbaySteps v={v} back={back} />;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {(Object.keys(PORTAL_STEPS) as (keyof typeof PORTAL_STEPS)[]).map((s) => {
        const done = v.posted.find((p) => p.step === s);
        if (done)
          return (
            <span key={s} className="rounded-md border border-[var(--ok)] bg-[var(--ok-soft)] px-2 py-1 text-xs">
              ✓ {PORTAL_STEPS[s]} {seoulDateTime(done.at).slice(5)}
              {done.auto && <span className="text-[var(--muted)]"> · 자동</span>}
              {done.ext && <ExtNote ext={done.ext} />}
            </span>
          );
        if (!v.reached.includes(s))
          return (
            <span key={s} className="rounded-md border border-dashed border-[var(--line)] px-2 py-1 text-xs text-[var(--muted)]">
              {PORTAL_STEPS[s]}
            </span>
          );
        // 상품화접수에서 불러온 건: 입고완료는 이 앱이 보낸다(입고 시작 때 자동, 실패했으면 여기서 다시)
        if (s === "intake" && v.autoIntake)
          return (
            <span key={s} className="flex flex-wrap items-center gap-2">
              <form action={portalStepAction}>
                <input type="hidden" name="intent" value="sync" />
                <input type="hidden" name="orderId" value={v.o.id} />
                <input type="hidden" name="back" value={back} />
                <SubmitButton>상품화 앱에 입고완료 보내기</SubmitButton>
              </form>
              <form action={portalStepAction}>
                <input type="hidden" name="orderId" value={v.o.id} />
                <input type="hidden" name="step" value={s} />
                <input type="hidden" name="back" value={back} />
                <SubmitButton variant="secondary">그쪽에서 직접 했음</SubmitButton>
              </form>
            </span>
          );
        return (
          <form key={s} action={portalStepAction}>
            <input type="hidden" name="orderId" value={v.o.id} />
            <input type="hidden" name="step" value={s} />
            <input type="hidden" name="back" value={back} />
            <SubmitButton variant="secondary">{PORTAL_STEPS[s]} 등록함</SubmitButton>
          </form>
        );
      })}
      {v.url && (
        <a href={v.url} target="_blank" rel="noopener noreferrer" className="text-xs text-[var(--accent)] hover:underline">
          그쪽 앱 열기 ↗
        </a>
      )}
    </div>
  );
}
