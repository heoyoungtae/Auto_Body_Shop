// 앱 오류 기록(대표 2026-11-20): 화면을 열거나 저장하다 난 오류를 오류 기록(설정 › 서버 › 오류 기록)에 남긴다.
// 직원 화면에는 같은 오류 번호(digest)가 나오므로, 번호만 알려 주면 찾을 수 있다.
// 앱이 켜질 때 막을 주소·외국 접속 막기 상태를 메모리에 올린다(대표 2026-11-21 공격 대책). 실패해도 1분 안에 서버 상태 알림 때 다시 채워진다
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { getDb } = await import("@/db/runtime");
    const { refreshSecurity } = await import("@/modules/platform/security");
    await refreshSecurity(await getDb());
  } catch {
    // 조용히
  }
  // 쓰는 수리 방법(설정 › 견적 기준 › 수리 방법)을 켜질 때 한 번 읽어 둔다
  try {
    const { getDb } = await import("@/db/runtime");
    const { loadMethods } = await import("@/modules/repair/method-store");
    await loadMethods(await getDb());
  } catch {
    // 조용히(화면을 열 때 다시 읽음)
  }
  // 관제·상품화 빠른 확인(대표 2026-12-12): 5초마다 차례가 됐는지만 보고, 근무 시간·진행 중인 차가 있을 때만 가벼운 주소 하나를 읽는다
  try {
    const { getDb } = await import("@/db/runtime");
    const { startFastSync } = await import("@/modules/partner/fast-sync");
    startFastSync(getDb);
  } catch {
    // 조용히(평소 1분 읽기는 그대로)
  }
}

export async function onRequestError(err: unknown, request: { path: string; method: string; headers: Record<string, string | string[] | undefined> }) {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const e = (err ?? {}) as { message?: string; stack?: string; digest?: string };
    const { getDb } = await import("@/db/runtime");
    const { recordErrorSafe } = await import("@/modules/platform/error-log");
    const { getCurrentUser } = await import("@/modules/auth/service");
    const db = await getDb();
    const cookie = String(request.headers.cookie ?? "");
    const token = /(?:^|;\s*)abs_session=([^;]+)/.exec(cookie)?.[1];
    const user = token ? await getCurrentUser(db, decodeURIComponent(token)).catch(() => null) : null;
    await recordErrorSafe(db, {
      kind: "app",
      message: e.message || String(err),
      detail: e.stack ?? "",
      path: `${request.method} ${request.path}`,
      userId: user?.id ?? null,
      code: e.digest ?? "",
    });
  } catch {
    // 오류 기록이 실패해도 조용히
  }
}
