// 날짜별 입고 예약 수(앞으로 2주). 상담·예약 거르기 상자 맨 아래 줄: PC 14칸 한 줄, 휴대폰 7칸 두 줄. 한도(정책값 '일별 입고 한도')는 줄 이름에 한 번만, 찬 날은 빨갛게, 고른 날은 파랗게.
import Link from "@/app/_link";

export function Calendar({ days, today, picked }: { picked?: string; days: { date: string; count: number; cap: number; full: boolean; closed: string | null }[]; today: string }) {
  return (
    <ul className="grid min-w-0 flex-1 grid-cols-7 max-md:basis-full gap-1 text-center text-sm md:grid-cols-14">
      {days.map((d) => {
        const wd = new Date(`${d.date}T00:00:00Z`).getUTCDay();
        const tone = wd === 0 ? "text-[var(--danger)]" : wd === 6 ? "text-[var(--accent)]" : "text-[var(--muted)]";
        return (
          <li key={d.date}>
            <Link
              href={`/consults?f=reservations&d=${d.date}`}
              title={d.closed ? `쉬는 날: ${d.closed}` : `${d.date} 입고 예약 ${d.count}대${d.cap ? ` / 한도 ${d.cap}대` : ""}`}
              className={`block rounded-md border py-1 leading-tight hover:bg-[var(--surface-2)] ${d.closed ? "opacity-50" : ""} ${d.date === picked ? "border-[var(--accent)] bg-[var(--accent-soft)]" : d.full ? "border-[var(--danger)] bg-[var(--danger-soft)]" : d.date === today ? "border-[var(--accent)]" : "border-[var(--line)]"}`}
            >
              <span className={`block whitespace-nowrap text-[11px] md:text-xs ${tone}`}>
                {d.date.slice(8) === "01" ? `${Number(d.date.slice(5, 7))}/` : ""}
                {Number(d.date.slice(8))}
                <span className="md:ml-0.5">{"일월화수목금토"[wd]}</span>
              </span>
              <b className={`block tabular-nums ${d.count ? "" : "font-normal text-[var(--muted)]"}`}>{d.closed ? "휴무" : d.count}</b>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
