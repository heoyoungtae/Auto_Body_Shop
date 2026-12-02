// 화면 보호 정책(CSP) 위반 보고(platform/csp.ts). 브라우저가 보내며 로그인 안 한 손님 화면에서도 받는다.
// 오류 기록(브라우저)에 남기고, 같은 보고가 넘치면 오류 기록 쪽에서 더 쌓지 않는다.
import { getDb } from "@/db/runtime";
import { cspReportLine } from "@/modules/platform/csp";
import { recordErrorSafe } from "@/modules/platform/error-log";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const text = await req.text().catch(() => "");
  if (text.length > 20_000) return new Response(null, { status: 204 });
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 204 });
  }
  const line = cspReportLine(body);
  if (line) await recordErrorSafe(await getDb(), { kind: "browser", message: line.message, path: line.path, detail: text.slice(0, 2000) });
  return new Response(null, { status: 204 });
}
