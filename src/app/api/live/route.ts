// 화면 실시간 반영 통로(SSE, 대표 2026-12-12). 로그인한 직원·작업장 태블릿만. 브라우저 EventSource 가 끊기면 저절로 다시 잇고
// 마지막 받은 번호(Last-Event-ID)를 보내므로 놓친 것만 다시 준다. 바뀐 것이 없으면 25초마다 빈 줄(연결 유지)만.
import { currentUser } from "../../_lib/session";
import { liveSeq, missed, startListening, subscribe } from "@/modules/platform/live";
import type { LiveEvent } from "@/modules/platform/live-rules";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return new Response("", { status: 401 });
  try {
    await startListening();
  } catch {
    return new Response("", { status: 503 });
  }
  const enc = new TextEncoder();
  const last = req.headers.get("last-event-id");
  let stop = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(ctl) {
      const send = (s: string) => {
        try {
          ctl.enqueue(enc.encode(s));
        } catch {
          stop();
        }
      };
      const ev = ({ id, topic, ...rest }: LiveEvent) => send(`id: ${id}\nevent: ${topic}\ndata: ${JSON.stringify(rest)}\n\n`);
      send("retry: 2000\n\n");
      if (last != null) {
        const m = missed(Number(last));
        if (m === "reset") send(`id: ${liveSeq()}\nevent: reset\ndata: {}\n\n`);
        else m.forEach(ev);
      } else send(`id: ${liveSeq()}\nevent: hello\ndata: {}\n\n`);
      const off = subscribe(ev);
      const ping = setInterval(() => send(": ping\n\n"), 25_000);
      stop = () => {
        off();
        clearInterval(ping);
        try {
          ctl.close();
        } catch {}
      };
      req.signal.addEventListener("abort", () => stop());
    },
    cancel() {
      stop();
    },
  });
  return new Response(body, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-store, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
