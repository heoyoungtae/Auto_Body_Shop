import type { NextConfig } from "next";
import { readDeployId } from "./src/modules/platform/deploy-id";

// 보안 머리글(대표 2026-11-21 공격 대책): 다른 사이트가 앱 화면을 몰래 끼워 넣거나(클릭 가로채기),
// 브라우저가 보안 접속 대신 일반 접속을 쓰거나, 파일 종류를 멋대로 짐작하지 못하게 한다.
const SECURITY_HEADERS = [
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self), payment=(), usb=()" },
];

const nextConfig: NextConfig = {
  // PGlite는 로컬 개발·테스트 전용이라 번들에서 뺀다.
  serverExternalPackages: ["@electric-sql/pglite", "pdfjs-dist"],
  // 입고 사진(화면에서 1600px WEBP 로 줄여 보냄, 보통 0.3~1MB)·서명 그림을 서버 액션으로 받는다. 서버는 6MB 넘으면 거절
  experimental: { serverActions: { bodySizeLimit: "30mb" } },
  poweredByHeader: false,
  // 서버 이미지 만들 때(deploy/Dockerfile)만 형식 검사를 건너뛴다. 같은 검사를 CI(npm run typecheck)가 병합 전에 늘 한다
  typescript: { ignoreBuildErrors: process.env.SKIP_TYPECHECK === "1" },
  // 앱 판 번호(대표 2026-12-02 '새 버전 뒤 옛 화면 오류'): git 커밋. 옛 화면에서 다른 화면으로 넘어가면 Next 가 알아서 통째로 새로 불러오고,
  // 화면은 <html data-dpl-id> 로 자기 판을 알아 /api/version 과 비교한다(_version-watch.tsx). 못 읽으면(개발) 쓰지 않는다
  deploymentId: readDeployId() || undefined,
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
};

export default nextConfig;
