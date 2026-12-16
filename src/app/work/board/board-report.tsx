"use client";
// 작업 보드 차 줄 오른쪽 단추(대표 2026-12-11 "오른쪽에 결과보고서도"): 태블릿과 같은 결과보고서·사진 창을 사무실에서 로그인한 본인 이름으로 연다.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ReportWindow } from "../tablet/report-window";

/** 차 줄 오른쪽(태블릿과 같음): 테크베이 차 = 결과보고서(요 N건 · 미입력 N), 일반 고객 차 = 사진 */
export function SideButton({
  roId,
  plate,
  rsc,
  r,
  compact = false,
}: {
  roId: string;
  plate: string;
  rsc: boolean;
  r: { techbay: boolean; items: number; none: number; media: number; done?: boolean } | null;
  /** 휴대폰 차 카드 머리 줄: 한 줄 낮은 단추 */
  compact?: boolean;
}) {
  const techbay = r?.techbay ?? rsc;
  const [open, setOpen] = useState(false);
  const router = useRouter();
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={compact ? "flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2 font-bold hover:brightness-95 !text-[13px]" : "flex h-[60px] w-full flex-col items-center justify-center gap-0.5 rounded-xl border font-bold hover:brightness-95"}
        style={
          techbay
            ? {
                background: "var(--accent-soft)",
                borderColor: r?.done ? "var(--ok)" : "var(--accent)",
                color: "var(--accent)",
                fontSize: 16,
              }
            : {
                background: "var(--surface-2)",
                borderColor: "var(--line-strong)",
                fontSize: 15,
              }
        }
        title={
          techbay
            ? r?.done
              ? "상품화 완료된 차(결과 보고서 보기만)"
              : "결과 보고서 창(아래 '상품화 완료')"
            : "수리 보고서 창(아래 '최종 검사')"
        }
      >
        {techbay ? (
          <>
            결과 보고서
            <span className="text-[11px] font-medium text-[var(--muted)]">
              {r?.done ? (
                // 상품화 완료(대표 2026-12-11 "작업 보드에서 상품화 완료 여부 표시")
                <b style={{ color: "var(--ok)" }}>✓ 상품화 완료</b>
              ) : r ? (
                <>
                  요 {r.items}건 · 미입력{" "}
                  <b style={{ color: r.none ? "var(--warn)" : "var(--ok)" }}>
                    {r.none}
                  </b>
                </>
              ) : (
                "요청 줄 확인 전"
              )}
            </span>
          </>
        ) : (
          <>
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden
            >
              <path d="M3 8h4l2-3h6l2 3h4v11H3z" />
              <circle cx="12" cy="13" r="4" />
            </svg>
            <span className="text-[13px]">수리 보고서</span>
            <span className="text-[11px] font-medium text-[var(--muted)]">
              사진{r?.media ? ` ${r.media}` : ""}
            </span>
          </>
        )}
      </button>
      {/* 창을 닫으면 요약(미입력 수)을 다시 읽는다 */}
      {open && (
        <ReportWindow
          roId={roId}
          plate={plate}
          board
          onClose={() => {
            setOpen(false);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
