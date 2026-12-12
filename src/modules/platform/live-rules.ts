// 화면 실시간 반영(대표 2026-12-12): 서버가 보낸 알림을 차례 번호로 쌓아 두고, 끊겼다 다시 이은 화면에 놓친 것만 다시 준다.
// work = 작업 칸·작업 지시서·결과보고서·수리 건·출고(0126, 바뀐 수리 건 번호). data = 그 밖의 업무 표(0127, 표 이름·줄 번호들)
export type LiveEvent = { id: number; topic: "work" | "data"; ro?: string[]; t?: string[]; ids?: string[] };

/** 마지막으로 받은 번호(lastId) 뒤의 알림. 쌓아 둔 것보다 오래 끊겼으면 'reset'(화면이 한 번 통째로 새로 읽음) */
export function missedSince(buf: readonly LiveEvent[], lastId: number, seq: number): LiveEvent[] | "reset" {
  if (!Number.isFinite(lastId) || lastId < 0 || lastId > seq) return "reset";
  if (lastId === seq) return [];
  const first = buf[0]?.id ?? seq + 1;
  if (lastId + 1 < first) return "reset";
  return buf.filter((e) => e.id > lastId);
}

/** 한 알림에 담는 줄 번호 수. 넘치면 번호 없이 표 이름만(받는 화면은 '무엇이든 바뀜'으로 본다) */
export const MAX_IDS = 200;

/** 짧은 시간에 몰린 DB 알림(칸 여러 개를 한 번에 끝냄 등)을 합친다 */
export function mergeLive(payloads: readonly string[]): { work: string[]; data: { t: string[]; ids?: string[] } | null } {
  const ro = new Set<string>();
  const t = new Set<string>();
  const ids = new Set<string>();
  let many = false;
  for (const p of payloads) {
    let o: { t?: unknown; ro?: unknown; ids?: unknown };
    try {
      o = JSON.parse(p);
    } catch {
      continue;
    }
    if (typeof o.ro === "string" && o.ro) ro.add(o.ro);
    else if (Array.isArray(o.ids) && typeof o.t === "string") {
      t.add(o.t);
      for (const x of o.ids) if (typeof x === "string") ids.add(x);
      if (ids.size > MAX_IDS) many = true;
    }
  }
  return { work: [...ro], data: t.size ? { t: [...t], ...(many ? {} : { ids: [...ids] }) } : null };
}

/** 예전 이름(1단계): 수리 건 번호만 */
export const mergeRo = (payloads: readonly string[]) => mergeLive(payloads).work;
