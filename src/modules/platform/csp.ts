// 화면 보호 정책(CSP, 대표 2026-12-02 '홈페이지 보안' H1). 혹시 글·화면에 나쁜 코드가 끼어도
// 브라우저가 바깥 사이트의 프로그램을 불러오거나, 글을 바깥으로 보내거나, 다른 사이트 틀에 끼워지는 것을 막는 2차 방어막이다.
// 처음 한 주(ENFORCE_FROM 전)는 '보고만' 하고 막지 않는다. 걸린 것은 /api/csp-report 가 오류 기록(브라우저)에 남긴다.
// 주소 찾기(다음 우편번호)는 다음·카카오 주소에서 프로그램과 틀을 불러오므로 허용한다.

/** 이 날(서울)부터 실제로 막는다. 그 전에는 보고만 */
export const CSP_ENFORCE_FROM = "2026-12-09";

const POSTCODE = "https://*.daumcdn.net https://*.daum.net https://*.kakao.com";

export const CSP = [
  "default-src 'self'",
  // Next.js 가 화면에 넣는 짧은 스크립트 때문에 'unsafe-inline' 은 남긴다(바깥 주소 스크립트는 막힘)
  `script-src 'self' 'unsafe-inline' ${POSTCODE}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  `frame-src 'self' ${POSTCODE}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
  "report-uri /api/csp-report",
].join("; ");

/** 지금 붙일 머리글 이름(보고만/막기) */
export function cspHeaderName(now = new Date()): string {
  const today = new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
  return today >= CSP_ENFORCE_FROM ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only";
}

/** 브라우저가 보낸 위반 보고를 한 줄로. 브라우저 확장 기능 때문에 생긴 것은 버린다(null) */
export function cspReportLine(body: unknown): { message: string; path: string } | null {
  const r = (body as { "csp-report"?: Record<string, unknown> } | null)?.["csp-report"];
  if (!r || typeof r !== "object") return null;
  const directive = String(r["effective-directive"] ?? r["violated-directive"] ?? "").split(" ")[0].slice(0, 40);
  const blocked = String(r["blocked-uri"] ?? "");
  const source = String(r["source-file"] ?? "");
  if (/^(chrome|moz|safari|safari-web)-extension:/.test(blocked) || /^(chrome|moz|safari|safari-web)-extension:/.test(source)) return null;
  if (!directive) return null;
  let where = blocked;
  try {
    where = /^https?:/.test(blocked) ? new URL(blocked).host : blocked;
  } catch {
    /* 그대로 */
  }
  let path = "";
  try {
    path = new URL(String(r["document-uri"] ?? "")).pathname;
  } catch {
    /* 없음 */
  }
  return { message: `화면 보호(CSP) ${directive} 위반: ${where.slice(0, 120) || "(인라인)"}`, path };
}
