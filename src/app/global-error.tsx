"use client";
// 맨 바깥 틀(layout)에서 오류가 나 error.tsx 도 못 띄울 때의 마지막 안내(스타일 파일 없이)
import { useEffect } from "react";
import { reportBrowserError } from "./_error-report";
import { reloadForNewVersion } from "./_version-watch";
import { isStaleVersionError } from "@/modules/platform/stale-version";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // 새 버전 뒤 옛 화면 오류면 기록하지 않고 새로 고친다(대표 2026-12-02). 막 새로 고쳤는데 또 나면 기록
  useEffect(() => {
    if (!isStaleVersionError(error)) return reportBrowserError(error);
    if (!reloadForNewVersion({ fromError: true })) reportBrowserError(error, { force: true });
  }, [error]);
  return (
    <html lang="ko">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#fff", color: "#1b1f24" }}>
        <main style={{ maxWidth: "28rem", margin: "3rem auto", padding: "0 1rem", lineHeight: 1.6 }}>
          <h1 style={{ fontSize: "1.15rem" }}>죄송합니다. 앱에서 오류가 났습니다</h1>
          <p>오류는 저절로 기록되었습니다. 계속 나면 아래 오류 번호를 대표에게 알려 주세요.</p>
          <p style={{ background: "#f6f7f9", padding: "0.5rem 0.75rem", borderRadius: 6 }}>
            오류 번호 <b style={{ fontFamily: "monospace" }}>{error.digest || "브라우저 오류(번호 없음)"}</b>
          </p>
          <button type="button" onClick={() => reset()} style={{ minHeight: 40, padding: "0 1rem" }}>
            다시 해 보기
          </button>
        </main>
      </body>
    </html>
  );
}
