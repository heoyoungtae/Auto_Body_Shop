// 법제처 별표·서식 파일을 앱을 거쳐 보여 준다(대표 2026-12-24 "서식 링크를 누르면 다운로드만 되는데. 미리보기가 먼저 나오고 내려받기 버튼은 그 속에").
// 법제처는 파일을 늘 '내려받기'로 보내므로, 서버가 받아 '바로 보기'(inline)로 바꿔 준다. dl=1 이면 내려받기.
// 법제처 주소의 파일 번호(flSeq)만 받는다(다른 주소로 새지 않게). 로그인한 직원만.
import { currentUser } from "../../_lib/session";

export const dynamic = "force-dynamic";

/** 법제처가 보낸 파일 이름(UTF-8 을 latin1 로 읽은 글자)을 되살린다 */
function fileName(disp: string | null) {
  const m = /filename="?([^";]+)"?/i.exec(disp ?? "");
  if (!m) return "";
  const raw = m[1];
  try {
    return /[^\x00-\xff]/.test(raw) ? raw : Buffer.from(raw, "latin1").toString("utf8");
  } catch {
    return raw;
  }
}

export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return new Response("로그인이 필요합니다", { status: 401 });
  const u = new URL(req.url);
  const seq = u.searchParams.get("f") ?? "";
  if (!/^\d{1,15}$/.test(seq)) return new Response("파일 번호가 맞지 않습니다", { status: 400 });
  let res: Response;
  try {
    res = await fetch(`https://www.law.go.kr/LSW/flDownload.do?flSeq=${seq}`, { signal: AbortSignal.timeout(30_000) });
  } catch {
    return new Response("국가법령정보센터에 연결하지 못했습니다. 잠시 뒤 다시 여세요", { status: 502 });
  }
  if (!res.ok || !res.body) return new Response(`국가법령정보센터 응답 ${res.status}`, { status: 502 });
  const name = fileName(res.headers.get("content-disposition")) || `law-${seq}`;
  const type = (res.headers.get("content-type") ?? "application/octet-stream").split(";")[0];
  const how = u.searchParams.get("dl") === "1" ? "attachment" : "inline";
  return new Response(res.body, {
    headers: {
      "Content-Type": type,
      "Content-Disposition": `${how}; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
