// 상담 '기타 요구' 보기. 테크베이에서 불러온 글은 작업 항목·메모·외장으로 나눠 보기 좋게 나열한다(대표 요청 2026-12-01).
// 그 밖의 글은 적은 줄바꿈 그대로 보여 준다.
import { parseTechbayNeeds } from "@/modules/partner/techbay-needs";
import { Badge } from "./_ui";

export function NeedsView({ text }: { text: string | null | undefined }) {
  if (!text?.trim()) return null;
  const t = parseTechbayNeeds(text);
  if (!t) return <span className="whitespace-pre-line">{text}</span>;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="accent">테크베이</Badge>
        <span className="text-xs text-[var(--muted)]">{t.head.replace(/^테크베이 주문\s*/, "주문 ")}</span>
      </div>
      {t.items.length > 0 && (
        <div>
          <div className="text-xs font-medium text-[var(--muted)]">작업 항목 {t.items.length}줄</div>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5">
            {t.items.map((it, i) => (
              <li key={i}>
                {it.type && <span className="mr-1 rounded bg-[var(--line)] px-1 text-xs text-[var(--muted)]">{it.type}</span>}
                {it.content}
                {it.late && (
                  <span className="ml-1">
                    <Badge tone="warn">나중에 추가({it.late})</Badge>
                  </span>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
      {t.memo.length > 0 && (
        <div>
          <div className="text-xs font-medium text-[var(--muted)]">메모</div>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {t.memo.map((m, i) => (
              <li key={i}>
                {/^(누락|사유|불량)\s*\d/.test(m.text) ? <Badge tone="warn">{m.text.match(/^(누락|사유|불량)\s*\d+/)![0]}</Badge> : null} {m.text.replace(/^(누락|사유|불량)\s*\d+\s*[:：]?\s*/, "")}
                {m.steps.length > 0 && (
                  <ol className="mt-0.5 list-decimal pl-5 text-[var(--muted)]">
                    {m.steps.map((s, k) => (
                      <li key={k}>{s}</li>
                    ))}
                  </ol>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {t.other.length > 0 && <p className="whitespace-pre-line">{t.other.join("\n")}</p>}
      {t.color && (
        <div className="text-sm">
          <span className="text-xs text-[var(--muted)]">외장</span> {t.color}
        </div>
      )}
    </div>
  );
}
