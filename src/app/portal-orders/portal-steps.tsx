// 그쪽 앱(테크베이 등) 진행 상태 '등록함' 단추 줄 — 업체 주문 앱 화면과 수리 건 화면이 같이 쓴다
import Link from "next/link";
import { PORTAL_STEPS, PORTAL_SYNC } from "@/modules/money/credit-rules";
import { seoulDateTime } from "@/modules/platform/time";
import type { PortalLink, portalOrderView } from "@/modules/partner/service";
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
      {ext.at ? ` ${seoulDateTime(ext.at).slice(5)}` : " (시각 없음)"}
    </span>
  );
}

/** 그쪽 앱과의 연결 상태 한 줄: 주문 불러오기 로그인, 진행 상태 자동 반영 여부 */
export function PortalLinkLine({ link }: { link: PortalLink }) {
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
      <span className="flex items-center gap-1">
        <Badge tone={link.sync === "synced" ? "ok" : link.sync === "stopped" ? "danger" : "neutral"}>진행 상태 {PORTAL_SYNC[link.sync]}</Badge>
        {link.sync === "manual" && <span className="text-[var(--muted)]">그쪽 앱에서 직접 바꾼 뒤 아래 &lsquo;등록함&rsquo;을 누릅니다</span>}
      </span>
    </p>
  );
}

export function PortalSteps({ v, back }: { v: V; back: string }) {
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
