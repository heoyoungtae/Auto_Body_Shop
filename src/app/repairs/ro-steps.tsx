// 수리 건 진행 단계 막대(UI 개선 4). 지금 어느 단계인지와 다음에 할 일 하나를 보여 준다.
import { Plate } from "@/app/_plate";
import Link from "@/app/_link";
import type { RoStep } from "@/modules/repair/steps";
import { buttonClass } from "../_ui";

// 끝난 단계·지금 단계 칩을 누르면 그 단계 내용(같은 화면의 해당 칸이나 그 단계 화면)으로 간다(대표 요청 2026-12-01).
// PC(마우스·넓은 화면)에서는 화면 위에 붙어 있어 아래로 내려도 수리 건 번호·차·다음 단추가 보인다(대표 결정 2026-11-23 PC 화면 개선).
export function RoSteps({
  steps,
  next,
  who,
  links,
}: {
  steps: RoStep[];
  next?: { label: string; href: string };
  who?: string;
  /** 단계 key → 그 단계 내용을 보는 곳. 아직 안 한 단계는 눌리지 않는다 */
  links?: Record<string, string | undefined>;
}) {
  // 위에 붙을 때는 바깥 띠(화면 바탕색)가 머리줄 바로 아래부터 막대 아래까지 덮어, 본문 글자가 머리줄과 막대 사이·옆으로 비치지 않는다(대표 2026-12-01).
  // 머리줄 높이는 3.5rem + 아래 줄 1px(app/layout.tsx). 띠는 본문 여백(lg:px-6)까지 넓힌다
  return (
    <div className="mb-4 pointer-fine:lg:sticky pointer-fine:lg:top-[calc(3.5rem+1px)] pointer-fine:lg:z-10 pointer-fine:lg:-mx-6 pointer-fine:lg:-mt-2 pointer-fine:lg:mb-2 pointer-fine:lg:bg-[var(--bg)] pointer-fine:lg:px-6 pointer-fine:lg:py-2 print:static">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-3 shadow-[var(--shadow)]">
      {who && <span className="hidden shrink-0 text-sm font-semibold pointer-fine:lg:inline"><Plate v={who} /></span>}
      {/* 폭이 좁으면 옆으로 밀어 칩이 반쯤 잘리지 않게 줄을 바꾼다 */}
      <ol aria-label="진행 단계" className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-2 text-xs sm:text-sm">
        {steps.map((s, i) => (
          <li key={s.key} className="flex shrink-0 items-center gap-1" aria-current={s.state === "now" ? "step" : undefined}>
            {i > 0 && <span aria-hidden className={`h-px w-3 sm:w-5 ${s.state === "todo" ? "bg-[var(--line-strong)]" : "bg-[var(--accent)]"}`} />}
            {(() => {
              const cls = `inline-flex items-center gap-1 rounded-full px-2.5 py-1 ${
                s.state === "now"
                  ? "bg-[var(--accent)] font-semibold text-[var(--accent-fg)]"
                  : s.state === "done"
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "text-[var(--muted)]"
              }`;
              const body = (
                <>
                  {s.state === "done" && <span aria-label="끝남">✓</span>}
                  {s.label}
                </>
              );
              const href = s.state !== "todo" ? links?.[s.key] : undefined;
              return href ? (
                <Link href={href} className={`${cls} hover:underline hover:ring-1 hover:ring-[var(--accent)]`} title={`${s.label} 내용 보기`}>
                  {body}
                </Link>
              ) : (
                <span className={cls}>{body}</span>
              );
            })()}
          </li>
        ))}
      </ol>
      {next && (
        <Link href={next.href} className={buttonClass("primary")}>
          다음: {next.label} →
        </Link>
      )}
    </div>
    </div>
  );
}
