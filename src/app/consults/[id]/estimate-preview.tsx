// 입고 전 예상 견적(대표 2026-12-07): 상품화접수로 불러온 테크베이 주문을 업체 단가표로 미리 계산해 보여 준다(저장 안 함)
import Link from "@/app/_link";
import type { ReactNode } from "react";
import type { PreviewLine, TechbayPreview } from "@/modules/partner/techbay-preview";
import { ORIGINS } from "@/modules/repair/partner-rate-rules";
import { koMoney } from "../../_format";
import { Badge, Card } from "../../_ui";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

/** 부품 줄 금액: 최근 거래 단가가 있으면 그 값과 품목·거래일, 없으면 부품값 별도 */
function PartWon({ l }: { l: PreviewLine }) {
  if (!l.recent) return <>부품값 별도</>;
  return (
    <>
      {won(l.won)}{" "}
      <span className="text-[var(--muted)]" title={`등록 품목 '${l.recent.item}'의 최근 거래 단가(${l.recent.on})`}>
        최근 단가 {l.recent.on.slice(5).replace("-", "/")}
        {l.recent.supplier && ` ${l.recent.supplier}`}
      </span>
    </>
  );
}

/** 예상 견적 표(상담 화면 패널·접수 목록 미리 보기 창이 함께 쓴다) */
export function PreviewBody({ p, children }: { p: TechbayPreview; children?: ReactNode }) {
  return (
    <div className="space-y-2 text-sm">
      <p className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--muted)]">
        <span>
          {p.rateLabel} · {ORIGINS[p.origin]}
          {p.originGuessed && "(짐작)"} · {p.checked ? "작업 내용 확인 결과로" : "요청 글 풀이로"} 계산 · 저장 안 함
        </span>
        {p.open > 0 && <Badge tone="warn">확인 필요 {p.open}줄 빠짐</Badge>}
        {p.partsPriced > 0 && <Badge>부품 {p.partsPriced}개 최근 단가</Badge>}
        {p.parts > 0 && <Badge tone="warn">교환 부품 {p.parts}개 부품값 별도</Badge>}
        {p.noRate > 0 && <Badge tone="warn">단가 없음 {p.noRate}줄</Badge>}
      </p>
      <table className="w-full text-sm">
        <tbody className="divide-y divide-[var(--line)]">
          {p.reqs.map((r) => (
            <tr key={r.no} className="align-top">
              <td className="whitespace-nowrap py-1 pr-2 text-xs text-[var(--muted)]">요{r.no}</td>
              <td className="py-1 pr-2">
                <span className={r.skip ? "text-[var(--muted)]" : ""}>{r.text}</span>
                {r.skip && <span className="ml-1 text-xs text-[var(--muted)]">기타 요구</span>}
                {r.why && (
                  <span className="ml-1">
                    <Badge tone="warn">확인 필요</Badge> <span className="text-xs text-[var(--muted)]">{r.why}</span>
                  </span>
                )}
                {r.lines.length > 0 && (
                  <span className="mt-0.5 block text-xs text-[var(--muted)]">
                    {r.lines.map((l, i) => (
                      <span key={i} className="mr-2 inline-block">
                        [{l.categoryLabel}] {l.name} {l.part ? <PartWon l={l} /> : l.noRate ? "단가 없음" : l.included ?? won(l.won)}
                      </span>
                    ))}
                  </span>
                )}
              </td>
              <td className="whitespace-nowrap py-1 text-right tabular-nums">{r.lines.length ? won(r.won) : ""}</td>
            </tr>
          ))}
          {p.extra.map((l, i) => (
            <tr key={`x${i}`}>
              <td className="py-1 pr-2 text-xs text-[var(--muted)]">자동</td>
              <td className="py-1 pr-2">
                [{l.categoryLabel}] {l.name}
              </td>
              <td className="whitespace-nowrap py-1 text-right tabular-nums">{l.part ? <PartWon l={l} /> : won(l.won)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t border-[var(--line)]">
          <tr>
            <td />
            <td className="py-1 pr-2 text-right text-xs text-[var(--muted)]">
              {p.partsWon > 0 && `부품 ${won(p.partsWon)} + `}공임 {won(p.labor)} + 부가세 {won(p.vat)}
            </td>
            <td className="whitespace-nowrap py-1 text-right font-semibold tabular-nums">{won(p.total)}</td>
          </tr>
        </tfoot>
      </table>
      {children}
    </div>
  );
}

export function EstimatePreview({ p, consultId }: { p: TechbayPreview; consultId: string }) {
  return (
    <Card id="estimate-preview" title={`예상 견적(입고 전) ${koMoney(p.total)}`} help={{ kind: "panel", id: "consult.preview" }}>
      <PreviewBody p={p}>
        {p.open > 0 && !p.checked && (
          <p className="text-xs">
            <Link href={`/consults/${consultId}/techbay-check`} className="text-[var(--accent)] hover:underline">
              작업 내용 확인 보기
            </Link>
            <span className="text-[var(--muted)]"> · 확인 필요 줄은 입고할 때 이 화면에서 정합니다</span>
          </p>
        )}
      </PreviewBody>
    </Card>
  );
}
