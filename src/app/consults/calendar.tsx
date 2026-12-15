// 날짜별 입고 예약 수(앞으로 2주, 한 줄 7칸 달력). 한도(정책값 '일별 입고 한도')는 패널 제목에 한 번만, 찬 날은 빨갛게.
import Link from "@/app/_link";

export function Calendar({ days, today }: { days: { date: string; count: number; cap: number; full: boolean; closed: string | null }[]; today: string }) {
  return (
    <ul className="grid grid-cols-7 gap-1 text-center text-sm">
      {days.map((d) => {
        const wd = new Date(`${d.date}T00:00:00Z`).getUTCDay();
        const tone = wd === 0 ? "text-[var(--danger)]" : wd === 6 ? "text-[var(--accent)]" : "text-[var(--muted)]";
        return (
          <li key={d.date}>
            <Link
              href={`/consults?f=reservations&d=${d.date}`}
              title={d.closed ? `쉬는 날: ${d.closed}` : `${d.date} 입고 예약 ${d.count}대${d.cap ? ` / 한도 ${d.cap}대` : ""}`}
              className={`block rounded-md border py-1 leading-tight hover:bg-[var(--surface-2)] ${d.closed ? "opacity-50" : ""} ${d.full ? "border-[var(--danger)] bg-[var(--danger-soft)]" : d.date === today ? "border-[var(--accent)]" : "border-[var(--line)]"}`}
            >
              <span className={`block whitespace-nowrap text-xs ${tone}`}>
                {d.date.slice(8) === "01" ? `${Number(d.date.slice(5, 7))}/` : ""}
                {Number(d.date.slice(8))}
                <span className="ml-0.5">{"일월화수목금토"[wd]}</span>
              </span>
              <b className={`block tabular-nums ${d.count ? "" : "font-normal text-[var(--muted)]"}`}>{d.closed ? "휴무" : d.count}</b>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
