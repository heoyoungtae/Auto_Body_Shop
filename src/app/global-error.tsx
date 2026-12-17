"use client";
// 맨 바깥 틀(layout)에서 오류가 나 error.tsx 도 못 띄울 때의 마지막 안내(스타일 파일 없이)
import { useEffect } from "react";
import { reportBrowserError } from "./_error-report";
import { reloadForNewVersion } from "./_version-watch";
import { isStaleVersionError } from "@/modules/platform/stale-version";
import { isNetworkDropError, netRetryLeft } from "@/modules/platform/net-drop";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // 새 버전 뒤 옛 화면 오류면 기록하지 않고 새로 고친다(대표 2026-12-02). 막 새로 고쳤는데 또 나면 기록
  // 연결 끊김(대표 2026-12-17)이면 오류라 하지 않고, 연결되고 화면이 보일 때 다시 불러온다
  const net = !error.digest && isNetworkDropError(error);
  useEffect(() => {
    if (net) {
      reportBrowserError(error);
      if (!netRetryLeft()) return;
      const go = () => navigator.onLine && document.visibilityState === "visible" && location.reload();
      const t = setTimeout(go, 1500);
      window.addEventListener("online", go);
      document.addEventListener("visibilitychange", go);
      return () => {
        clearTimeout(t);
        window.removeEventListener("online", go);
        document.removeEventListener("visibilitychange", go);
      };
    }
    if (!isStaleVersionError(error)) return reportBrowserError(error);
    if (!reloadForNewVersion({ fromError: true })) reportBrowserError(error, { force: true });
  }, [error, net]);
  if (net)
    return (
      <html lang="ko">
        <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#fff", color: "#1b1f24" }}>
          <main style={{ maxWidth: "28rem", margin: "3rem auto", padding: "0 1rem", lineHeight: 1.6 }}>
            <h1 style={{ fontSize: "1.15rem" }}>서버와 연결이 끊겼습니다</h1>
            <p>연결되면 저절로 다시 불러옵니다. 저장 단추를 누르던 중이었다면 저장됐는지 확인해 주세요.</p>
            <button type="button" onClick={() => location.reload()} style={{ minHeight: 40, padding: "0 1rem" }}>
              다시 불러오기
            </button>
          </main>
        </body>
      </html>
    );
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
