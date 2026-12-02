// 지금 서버의 앱 판 번호(대표 2026-12-02): 열려 있는 화면이 자기 판(Next 가 <html data-dpl-id> 로 알려 줌)과 비교해
// 다르면 '새 버전이 나왔습니다'를 띄운다(_version-watch.tsx). 로그인 없이 누구나(손님 화면 포함), 저장하지 않음.
import { deployId } from "@/modules/platform/deploy-id";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ id: deployId() }, { headers: { "Cache-Control": "no-store" } });
}
