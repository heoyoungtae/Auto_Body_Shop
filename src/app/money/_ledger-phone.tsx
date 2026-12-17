// 휴대폰 거래처 원장 = 줄마다 두 줄 카드(대표 2026-12-17 "화면 정리정돈").
// 열 9개 표가 좁은 화면에 눌려 적요가 한 글자씩 꺾이던 것을 바꾼다. 640px 이상·인쇄는 원래 표 그대로.
// 오른쪽 두 열(합계·잔액)은 열 제목에만 이름을 적고 줄마다 붙이지 않는다(대표 2026-12-17 "열제목이니 매번 안 붙인다").
// 1줄: 날짜(요일)·구분 | 합계 | 잔액, 2줄: 번호·적요(구분과 같은 적요는 뺌). 입금·지급은 합계 열에 −. 공급가액·부가세는 번호를 눌러 본다.
// 끝 줄: 대수 | 기간 합계 | 잔액 한 줄(대표 2026-12-17), 입금이 있으면 그 아래 '입금 −○○'.
import type { ReactNode } from "react";
import Link from "@/app/_link";

export type PhoneLedgerRow = { on: string; kind: string; no: string | null; href: string | null; memo: string; /** + 늘어남(매출·매입), − 줄어듦(입금·지급), 0 은 금액 없음 */ amount: number; balance: number | null; dim?: boolean };

const won = (n: number) => n.toLocaleString("ko-KR");
const md = (iso: string) => `${iso.slice(5)}(${"일월화수목금토"[new Date(`${iso}T00:00:00Z`).getUTCDay()]})`;
const col = "w-[5.75rem] shrink-0 whitespace-nowrap text-right tabular-nums";

export function LedgerPhoneList({ rows, sort, amountHead, total }: { rows: PhoneLedgerRow[]; sort?: ReactNode; amountHead: string; total: { label: string; amount: number; minus?: [string, number]; balance: number } }) {
  return (
    <div className="text-sm sm:hidden print:hidden">
      <div className="flex items-center gap-1 pb-1 text-xs text-[var(--muted)]">
        <span className="min-w-0 flex-1">{sort ?? "날짜"}</span>
        <span className={col}>{amountHead}</span>
        <span className={col}>잔액</span>
      </div>
      <ul className="divide-y divide-[var(--line)] border-t border-[var(--line)]">
        {rows.map((e, i) => (
          <li key={i} className={`px-0.5 py-1.5 ${e.dim ? "text-[var(--muted)]" : ""}`}>
            <div className="flex items-baseline gap-1">
              <span className="flex min-w-0 flex-1 items-baseline gap-1.5 whitespace-nowrap">
                <span className="tabular-nums">{md(e.on)}</span>
                <span>{e.kind}</span>
              </span>
              <span className={col}>{e.amount === 0 ? "" : e.amount > 0 ? won(e.amount) : `−${won(-e.amount)}`}</span>
              <span className={`${col} font-medium`}>{e.balance == null ? "" : won(e.balance)}</span>
            </div>
            <div className="truncate text-xs text-[var(--muted)]">
              {e.no &&
                (e.href ? (
                  <Link href={e.href} className="text-[var(--accent)]">
                    {e.no}
                  </Link>
                ) : (
                  e.no
                ))}
              {e.no && e.memo && e.memo !== e.kind ? " · " : ""}
              {e.memo !== e.kind ? e.memo : ""}
            </div>
          </li>
        ))}
      </ul>
      <div className="flex items-baseline gap-1 border-t border-[var(--line)] px-0.5 pt-1.5 font-semibold">
        <span className="min-w-0 flex-1 truncate">{total.label}</span>
        <span className={col}>{won(total.amount)}</span>
        <span className={col}>{won(total.balance)}</span>
      </div>
      {total.minus && total.minus[1] !== 0 && (
        <div className="flex gap-1 px-0.5 text-xs text-[var(--muted)]">
          <span className="min-w-0 flex-1">{total.minus[0]}</span>
          <span className={col}>−{won(total.minus[1])}</span>
          <span className={col} />
        </div>
      )}
    </div>
  );
}
