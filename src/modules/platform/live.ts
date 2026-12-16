// 화면 실시간 반영(대표 2026-12-12 "30초면 너무 긴 시간"): DB 'live' 알림(마이그레이션 0126 live_notify)을 듣고
// 열린 화면(/api/live, SSE)에 '바뀐 수리 건'만 밀어 준다. 바뀐 것이 없으면 아무것도 오가지 않는다.
// 서버 하나(미니PC)에서 도는 앱이라 구독자는 이 프로세스 메모리에 둔다. 알림은 DB 가 보내므로 어디서 바꿨든 빠짐없다.
import { sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { getDb } from "@/db/runtime";
import { mergeLive, missedSince, type LiveEvent } from "./live-rules";

const KEEP = 300; // 끊겼다 다시 이은 화면에 다시 줄 수 있는 알림 수
const MERGE_MS = 40; // 몰려 온 DB 알림을 합치는 시간

type State = {
  seq: number;
  buf: LiveEvent[];
  subs: Set<(e: LiveEvent) => void>;
  listening: Promise<void> | null;
  pending: string[];
  timer: ReturnType<typeof setTimeout> | null;
};
const g = globalThis as unknown as { __live?: State };
const st = (g.__live ??= { seq: 0, buf: [], subs: new Set(), listening: null, pending: [], timer: null });

function emit(e: Omit<LiveEvent, "id">) {
  const ev = { id: ++st.seq, ...e } as LiveEvent;
  st.buf.push(ev);
  if (st.buf.length > KEEP) st.buf.splice(0, st.buf.length - KEEP);
  for (const f of st.subs) {
    try {
      f(ev);
    } catch {}
  }
}

function flush() {
  st.timer = null;
  const m = mergeLive(st.pending.splice(0));
  if (m.work.length) emit({ topic: "work", ro: m.work });
  if (m.data) emit({ topic: "data", ...m.data });
}

function onNotify(payload: string) {
  st.pending.push(payload);
  st.timer ??= setTimeout(flush, MERGE_MS);
}

/** DB 알림 듣기 시작(처음 화면이 이을 때 한 번). postgres-js·PGlite 모두 $client.listen(채널, 받기) */
export function startListening(): Promise<void> {
  st.listening ??= (async () => {
    const db = await getDb();
    const client = (db as unknown as { $client: { listen: (ch: string, cb: (p: string) => void) => Promise<unknown> } }).$client;
    await client.listen("live", (p) => onNotify(String(p ?? "")));
  })().catch((e) => {
    st.listening = null; // 다음 연결에서 다시 시도
    throw e;
  });
  return st.listening;
}

export function liveSeq() {
  return st.seq;
}

export function missed(lastId: number) {
  return missedSince(st.buf, lastId, st.seq);
}

export function subscribe(f: (e: LiveEvent) => void) {
  st.subs.add(f);
  return () => st.subs.delete(f);
}

/**
 * 다른 모듈이 부르는 알림(관제·상품화 읽기 등). 작업 칸·작업 지시서·결과보고서·수리 건 상태·입고·출고 표에 쓰면
 * DB 트리거가 저절로 알리므로 부를 필요 없다. 그 밖의 표(업체 주문·상품화 상태 등)를 바꿨을 때 그 수리 건 번호로 부른다.
 * 트랜잭션 안에서 부르면 커밋될 때 나간다. 실패해도 일은 막지 않는다
 */
export async function liveNotify(db: Db, ro: string | readonly string[], topic = "work") {
  const ids = (typeof ro === "string" ? [ro] : [...ro]).filter(Boolean);
  try {
    for (const id of ids) await db.execute(sql`select pg_notify('live', ${JSON.stringify({ t: topic, ro: id })})`);
  } catch {}
}

/**
 * 업무 표가 아닌 곳(설정 저장소 등 0127 트리거가 없는 곳)에 둔 화면 값이 바뀌었을 때 열린 화면에 알린다.
 * 받는 화면은 '무엇이 바뀜'(data)으로 보고 조용히 다시 그린다. 실패해도 일은 막지 않는다
 */
export async function liveData(db: Db, table: string, ids: readonly string[] = []) {
  try {
    await db.execute(sql`select pg_notify('live', ${JSON.stringify({ t: table, ids })})`);
  } catch {}
}

/** 시험용: DB 알림 없이 바로 알림 넣기 */
export function _push(payload: string) {
  onNotify(payload);
}
