// 보관 파일(입고 사진·서명) 보기 — 로그인한 직원만. 폴더별 권한은 platform/file-access.ts. 경로는 보관 폴더 밖으로 못 나간다(storage.resolveStored).
import { readStored, storedHeaders } from "@/modules/platform/storage";
import { canSeeExpenseFile } from "@/modules/money/expense";
import { storedFileAllowed } from "@/modules/purchase/supplier";
import { closedFolder } from "@/modules/platform/file-access";
import { currentUser } from "../../../_lib/session";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return new Response("로그인이 필요합니다", { status: 401 });
  const rel = (await params).path.join("/");
  const closed = closedFolder(rel, user);
  if (closed) return new Response(closed, { status: 403 });
  if (!storedFileAllowed(user, rel))
    return new Response("이 파일은 회계 담당·대표만 봅니다", { status: 403 });
  if (rel.startsWith("exp/") && !canSeeExpenseFile(user))
    return new Response("지출 증빙은 공장장·회계 담당·대표만 봅니다", {
      status: 403,
    });
  try {
    const body = await readStored(rel);
    // 동영상(작업장 결과보고서)은 아이폰·아이패드가 나눠 받기(Range)로만 재생한다
    const range = rel.endsWith(".mp4") ? /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "") : null;
    if (range && (range[1] || range[2])) {
      const size = body.length;
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start >= size || start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
      const h = new Headers(storedHeaders(rel, "private, max-age=86400"));
      h.set("Content-Range", `bytes ${start}-${end}/${size}`);
      h.set("Accept-Ranges", "bytes");
      h.set("Content-Length", String(end - start + 1));
      return new Response(new Uint8Array(body.subarray(start, end + 1)), { status: 206, headers: h });
    }
    return new Response(new Uint8Array(body), {
      headers: storedHeaders(rel, "private, max-age=86400"),
    });
  } catch {
    return new Response("없는 파일입니다", { status: 404 });
  }
}
