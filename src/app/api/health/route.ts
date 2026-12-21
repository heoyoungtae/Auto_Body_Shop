import { timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "@/db/runtime";

export const dynamic = "force-dynamic";

const tokenOk = (h: string | null) => {
  const want = process.env.JOBS_TOKEN ?? "";
  const got = (h ?? "").replace(/^Bearer\s+/i, "");
  if (want.length < 16 || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
};

// 살아 있는지 확인. 사무실 대기 서버(대표 2026-12-22)는 5초마다 ?w=1 과 서버 열쇠(JOBS_TOKEN)로 '저장도 되는지'까지 묻는다:
// 답은 오는데 저장이 안 되면(디스크 가득·데이터베이스 고장 등) 대기 서버가 '고장'으로 본다. 한 줄만 고쳐 쓴다(쌓이지 않음)
export async function GET(req: Request) {
  const write = new URL(req.url).searchParams.get("w") === "1" && tokenOk(req.headers.get("authorization"));
  try {
    const db = await getDb();
    await db.execute(sql`select 1`);
    if (write) {
      try {
        await db.execute(sql`insert into health_beat (id, at) values (1, now()) on conflict (id) do update set at = excluded.at`);
      } catch {
        return Response.json({ ok: true, write: false }, { status: 503, headers: { "Cache-Control": "no-store" } });
      }
    }
    return Response.json(write ? { ok: true, write: true } : { ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ ok: false }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
