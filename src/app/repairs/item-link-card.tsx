// 요청 항목 진행표(대표 2026-12-06 번호 사슬): 테크베이 요청 한 줄이 진단·견적·공정·관제·결과보고서까지 어떻게 이어졌는지 한 표로.
// 빠진 고리는 노란 줄로 보여 주기만 한다(막지 않음)
import type { LinkIssue, LinkRow } from "@/modules/repair/item-link";
import { Badge, Card } from "../_ui";
import { josa } from "@/modules/platform/josa";

const TONE: Record<string, "ok" | "warn" | "neutral" | "danger"> = {
  "작업 끝": "ok",
  "기타 요구": "neutral",
  "승인 안 함": "neutral",
  "진단 전": "warn",
  "견적 작업항목 없음": "warn",
  "공정 칸 없음": "warn",
};

// 요청 글 "뒷범퍼 - 도색": ' - ' 부터 다음 줄로 한 칸 들여('-' 그대로 둠)(대표 2026-12-06)
const SEP = " - ";
const head = (t: string) => (t.includes(SEP) ? t.slice(0, t.indexOf(SEP)) : t);
const tail = (t: string) => (t.includes(SEP) ? `- ${t.slice(t.indexOf(SEP) + SEP.length).trim()}` : "");

export function ItemLinkCard({ rows, issues, fold }: { rows: LinkRow[]; issues: LinkIssue[]; /** 작업 지시서에서는 접어 둔다 */ fold?: "open" | "closed" }) {
  if (!rows.length && !issues.length) return null;
  const n = rows.filter((r) => r.no != null).length;
  return (
    <Card title={`요청 항목 진행표 ${n}건`} help={{ kind: "panel", id: "ro.itemLink" }} fold={fold}>
      {issues.length > 0 && (
        <ul className="mb-2 space-y-0.5 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">
          {issues.map((i) => (
            <li key={`${i.key}-${i.msg}`}>⚠ {i.msg}</li>
          ))}
        </ul>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-[var(--muted)]">
            <tr>
              <th className="py-1 pr-2">요청</th>
              <th className="py-1 pr-2">견적 작업항목</th>
              <th className="py-1 pr-2">공정</th>
              <th className="py-1 pr-2">결과보고서</th>
              <th className="py-1">상태</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-[var(--line)] align-top">
                <td className="py-1.5 pr-2">
                  <b className="text-[var(--accent)]">{r.key}</b> {r.no != null && head(r.text)}
                  {r.no != null && tail(r.text) && <span className="block pl-[1em]">{tail(r.text)}</span>}
                  {(r.ext || r.rsc) && (
                    <span className="block pl-[1em] text-xs text-[var(--muted)]" title="상품화 앱 항목 번호 · 관제 요청 항목 번호">
                      {[r.ext && `상품화 ${r.ext}`, r.rsc && `관제 ${r.rsc}`].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </td>
                <td className="py-1.5 pr-2">
                  {r.lines.length
                    ? r.lines.map((l) => (
                        <span key={`${l.no}-${l.name}`} className={`block ${l.approved === false ? "text-[var(--muted)] line-through" : ""}`}>
                          <b>{l.no}</b> {l.name}
                        </span>
                      ))
                    : "—"}
                </td>
                <td className="py-1.5 pr-2">
                  {r.cells.map((c, i) => (
                    <span key={i} className={`block ${c.rscOnly ? "text-[var(--muted)]" : c.done ? "text-[var(--ok)]" : ""}`} title={c.rsc ? "관제 작업과 번호로 이어짐" : undefined}>
                      {c.done ? "✓" : c.started ? "▶" : "○"} {c.label}
                      {c.tag && <span className="ml-1 text-xs text-[var(--muted)]">({c.tag})</span>}
                    </span>
                  ))}
                  {r.sameAs?.length ? (
                    <span className="block text-xs text-[var(--muted)]" title="여러 요청에 걸린 칸(차체 탈거·장착 등)은 처음 줄에만 보입니다">
                      {r.sameAs.join("·")}{josa(r.sameAs.join("·"), "과")} 같은 칸 함께
                    </span>
                  ) : null}
                  {!r.cells.length && !r.sameAs?.length && "—"}
                </td>
                <td className="py-1.5 pr-2">{r.result || "—"}</td>
                <td className="py-1.5">
                  <Badge tone={TONE[r.state] ?? "neutral"}>{r.state}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
