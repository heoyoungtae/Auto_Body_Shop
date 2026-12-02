// 새 버전이 올라간 뒤 이미 열려 있던 옛 화면에서 저장(서버 액션)을 누르면 나는 오류(대표 2026-12-02).
// 브라우저: UnrecognizedActionError 'Server Action "…" was not found on the server'
// 서버 기록: 'Failed to find Server Action "…". This request might be from an older or newer deployment.'
// 앱 고장이 아니라 화면이 옛 판이라 나는 것이므로 오류 기록에 쌓지 않고, 화면을 새로 고쳐 해결한다.
const STALE = /Server Action "[^"]*" was not found on the server|Failed to find Server Action|UnrecognizedActionError/;

export function isStaleVersionError(e: unknown): boolean {
  if (!e) return false;
  if (typeof e === "string") return STALE.test(e);
  if (typeof e === "object") {
    const x = e as { name?: unknown; message?: unknown };
    if (x.name === "UnrecognizedActionError") return true;
    return typeof x.message === "string" && STALE.test(x.message);
  }
  return false;
}
