// 시점 값: 'mark:번호'(보관 시점) 또는 '2026-12-09T10:30'(한국 시각)
import type { Db } from "@/db/client";
import { markAt } from "@/modules/platform/setting-history";

export async function pointTime(db: Db, point: string): Promise<Date | null> {
  const m = /^mark:(\d+)$/.exec(point);
  if (m) return (await markAt(db, Number(m[1])))?.at ?? null;
  // 앱 날짜시각 칸은 '2026-12-09 10:30'(빈칸)으로 보낸다
  const p = point.trim().replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(p)) {
    const d = new Date(`${p}:59.999+09:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}
