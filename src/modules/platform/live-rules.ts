// 화면 실시간 반영(대표 2026-12-12): 서버가 보낸 알림을 차례 번호로 쌓아 두고, 끊겼다 다시 이은 화면에 놓친 것만 다시 준다.
export type LiveEvent = { id: number; topic: "work"; ro: string[] };

/** 마지막으로 받은 번호(lastId) 뒤의 알림. 쌓아 둔 것보다 오래 끊겼으면 'reset'(화면이 한 번 통째로 새로 읽음) */
export function missedSince(buf: readonly LiveEvent[], lastId: number, seq: number): LiveEvent[] | "reset" {
  if (!Number.isFinite(lastId) || lastId < 0 || lastId > seq) return "reset";
  if (lastId === seq) return [];
  const first = buf[0]?.id ?? seq + 1;
  if (lastId + 1 < first) return "reset";
  return buf.filter((e) => e.id > lastId);
}

/** 짧은 시간에 몰린 DB 알림(칸 여러 개를 한 번에 끝냄 등)을 수리 건 번호로 합친다 */
export function mergeRo(payloads: readonly string[]): string[] {
  const out = new Set<string>();
  for (const p of payloads) {
    try {
      const ro = (JSON.parse(p) as { ro?: unknown }).ro;
      if (typeof ro === "string" && ro) out.add(ro);
    } catch {}
  }
  return [...out];
}
