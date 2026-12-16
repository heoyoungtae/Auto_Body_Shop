// 휴대폰 거래처 원장 = 줄마다 두 줄 카드(대표 2026-12-17 "화면 정리정돈").
// 열 9개 표가 좁은 화면에 눌려 적요가 한 글자씩 꺾이던 것을 바꾼다. 640px 이상·인쇄는 원래 표 그대로.
// 1줄: 날짜(요일)·구분·번호 ··· 잔액, 2줄: 적요 ··· 금액(매출·매입 +, 입금·지급 −). 공급가액·부가세는 번호를 눌러 본다.
import type { ReactNode } from "react";
import Link from "@/app/_link";

export type PhoneLedgerRow = {
  on: string;
  kind: string;
  no: string | null;
  href: string | null;
  memo: string;
  /** + 늘어남(매출·매입), − 줄어듦(입금·지급), 0 은 금액 없음 */ amount: number;
  balance: number | null;
  dim?: boolean;
};

const won = (n: number) => n.toLocaleString("ko-KR");
const md = (iso: string) =>
  `${iso.slice(5)}(${"일월화수목금토"[new Date(`${iso}T00:00:00Z`).getUTCDay()]})`;

export function LedgerPhoneList({
  rows,
  sort,
  total,
}: {
  rows: PhoneLedgerRow[];
  sort?: ReactNode;
  total: { label: string; parts: [string, number][]; balance: number };
}) {
  return (
    <div className="text-sm sm:hidden print:hidden">
      <div className="flex items-center justify-between pb-1 text-xs text-[var(--muted)]">
        <span>{sort ?? "날짜"}</span>
        <span>금액 · 잔액</span>
      </div>
      <ul className="zebra divide-y divide-[var(--line)] border-t border-[var(--line)]">
        {rows.map((e, i) => (
          <li
            key={i}
            className={`px-0.5 py-1.5 ${e.dim ? "text-[var(--muted)]" : ""}`}
          >
            <div className="flex items-baseline gap-2">
              <span className="tabular-nums">{md(e.on)}</span>
              <span>{e.kind}</span>
              {e.no &&
                (e.href ? (
                  <Link
                    href={e.href}
                    className="truncate text-xs text-[var(--accent)]"
                  >
                    {e.no}
                  </Link>
                ) : (
                  <span className="truncate text-xs">{e.no}</span>
                ))}
              <span className="ml-auto whitespace-nowrap font-medium tabular-nums">
                {e.balance == null ? "" : won(e.balance)}
              </span>
            </div>
            <div className="flex items-baseline gap-2 text-xs text-[var(--muted)]">
              <span className="min-w-0 flex-1 truncate">{e.memo}</span>
              {e.amount !== 0 && (
                <span
                  className={`whitespace-nowrap tabular-nums ${e.amount > 0 ? "text-[var(--fg)]" : ""}`}
                >
                  {e.amount > 0 ? `+${won(e.amount)}` : `−${won(-e.amount)}`}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
      <div className="border-t border-[var(--line)] px-0.5 pt-1.5 font-semibold">
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate">{total.label}</span>
          <span className="whitespace-nowrap tabular-nums">
            {won(total.balance)}
          </span>
        </div>
        <div className="flex flex-wrap justify-end gap-x-3 text-xs font-normal text-[var(--muted)] tabular-nums">
          {total.parts.map(([k, v]) => (
            <span key={k}>
              {k} {won(v)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
