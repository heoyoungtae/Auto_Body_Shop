"use client";
// 화면을 열거나 저장하다 오류가 나면 기본 오류 화면 대신 이 안내를 보여 준다(대표 2026-11-20 '오류 기록').
// 오류 번호는 설정 › 서버 › 오류 기록에서 그대로 찾을 수 있다.
import Link from "@/app/_link";
import { useRouter } from "next/navigation";
import { startTransition, useEffect, useState } from "react";
import { reportBrowserError } from "./_error-report";
import { reloadForNewVersion } from "./_version-watch";
import { isStaleVersionError } from "@/modules/platform/stale-version";
import { isNetworkDropError, netRetryLeft } from "@/modules/platform/net-drop";

/** 휴대폰 화면 꺼짐·와이파이↔LTE 바뀜 등으로 서버 답을 받다 끊긴 경우: 오류 화면 대신 조용한 안내, 연결되고 화면이 보이면 다시 받는다 */
function NetDrop({ error, reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  const again = () =>
    startTransition(() => {
      router.refresh();
      reset();
    });
  useEffect(() => {
    reportBrowserError(error);
    if (!netRetryLeft()) return;
    let done = false;
    const go = () => {
      if (done || !navigator.onLine || document.visibilityState !== "visible") return;
      done = true;
      again();
    };
    const t = setTimeout(go, 800);
    window.addEventListener("online", go);
    document.addEventListener("visibilitychange", go);
    return () => {
      done = true;
      clearTimeout(t);
      window.removeEventListener("online", go);
      document.removeEventListener("visibilitychange", go);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error]);
  return (
    <main className="mx-auto max-w-lg px-4 py-12">
      <section role="status" className="rounded-lg border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[var(--shadow)]">
        <h1 className="text-lg font-semibold">서버와 연결이 끊겼습니다</h1>
        <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
          휴대폰 화면이 꺼지거나 와이파이·데이터가 바뀌면 생깁니다. 연결되면 저절로 다시 불러옵니다. 저장 단추를 누르던 중이었다면 저장됐는지 확인해 주세요.
        </p>
        <button type="button" onClick={again} className="mt-4 min-h-10 rounded-md bg-[var(--accent)] px-4 text-sm font-medium text-[var(--accent-fg)]">
          다시 불러오기
        </button>
      </section>
    </main>
  );
}

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  if (!error.digest && isNetworkDropError(error)) return <NetDrop error={error} reset={reset} />;
  return <ErrorScreen error={error} reset={reset} />;
}

function ErrorScreen({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // 새 버전 뒤 옛 화면에서 저장을 눌러 난 오류(대표 2026-12-02): 오류로 남기지 않고 새로 고친다(입력하던 칸은 옮겨 줌).
  // 새로 고친 지 얼마 안 돼 또 나면 진짜 고장일 수 있으니 기록하고 아래 보통 안내를 보인다
  const stale = isStaleVersionError(error);
  const [again, setAgain] = useState(false);
  useEffect(() => {
    if (!stale) return reportBrowserError(error);
    const t = setTimeout(() => {
      if (!reloadForNewVersion({ fromError: true })) {
        setAgain(true);
        reportBrowserError(error, { force: true });
      }
    }, 1200);
    return () => clearTimeout(t);
  }, [error, stale]);
  if (stale && !again)
    return (
      <main className="mx-auto max-w-lg px-4 py-12">
        <section role="status" className="rounded-lg border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[var(--shadow)]">
          <h1 className="text-lg font-semibold">새 버전이 나왔습니다</h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
            열어 두신 화면이 옛 버전이라 저장하지 못했습니다. 화면을 새로 고치고, 입력하던 칸은 다시 채워 드립니다. 확인한 뒤 한 번 더 저장해 주세요.
          </p>
          <button type="button" onClick={() => reloadForNewVersion()} className="mt-4 min-h-10 rounded-md bg-[var(--accent)] px-4 text-sm font-medium text-[var(--accent-fg)]">
            지금 새로 고침
          </button>
        </section>
      </main>
    );
  return (
    <main className="mx-auto max-w-lg px-4 py-12">
      <section className="rounded-lg border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[var(--shadow)]">
        <h1 className="text-lg font-semibold">죄송합니다. 이 화면에서 오류가 났습니다</h1>
        <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
          오류는 저절로 기록되었습니다. 한 번 더 해 보고, 계속 나면 아래 오류 번호를 대표에게 알려 주세요. 입력하던 내용은 저장되지 않았을 수 있습니다.
        </p>
        <p className="mt-3 rounded-md bg-[var(--surface-2)] px-3 py-2 text-sm">
          오류 번호 <b className="font-mono">{error.digest || "브라우저 오류(번호 없음)"}</b>
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => reset()} className="min-h-10 rounded-md bg-[var(--accent)] px-4 text-sm font-medium text-[var(--accent-fg)]">
            다시 해 보기
          </button>
          <Link href="/" className="inline-flex min-h-10 items-center rounded-md border border-[var(--line-strong)] px-4 text-sm">
            처음 화면으로
          </Link>
          {/* 일이 막혔으면 오류 번호와 화면을 붙여 바로 묻는다(개발자 Q&A '앱 오류·멈춤'은 늘 급함, 대표 2026-12-24) */}
          <Link
            href={`/qna/new?topic=${encodeURIComponent("앱 오류·멈춤")}&from=${encodeURIComponent(typeof window === "undefined" ? "" : location.pathname)}${error.digest ? `&code=${encodeURIComponent(error.digest)}` : ""}`}
            className="inline-flex min-h-10 items-center rounded-md border border-[var(--danger)] px-4 text-sm text-[var(--danger)]"
          >
            일이 막혔어요(급하게 묻기)
          </Link>
        </div>
      </section>
    </main>
  );
}
