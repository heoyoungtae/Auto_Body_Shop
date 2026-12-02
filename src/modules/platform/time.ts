// 날짜는 모두 한국 시각 기준 YYYY-MM-DD 로 다룬다.
const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" });

export function seoulDate(now = new Date()): string {
  return fmt.format(now);
}

/** 문서 번호용 연월(YYMM) */
export function seoulPeriod(now = new Date()): string {
  const d = seoulDate(now);
  return d.slice(2, 4) + d.slice(5, 7);
}

export function addDays(date: string, days: number): string {
  const t = Date.parse(`${date}T00:00:00Z`) + days * 864e5;
  return new Date(t).toISOString().slice(0, 10);
}

const fmtTime = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** 저장된 ISO 시각(UTC)을 한국 시각 'YYYY-MM-DD HH:mm'으로. 잘못된 값은 그대로 돌려준다 */
export function seoulDateTime(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = Object.fromEntries(fmtTime.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
