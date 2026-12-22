// 칸이 생기거나 바뀐 차를 관제와 곧바로 맞추라는 표시(대표 2026-12-22 "칸이 생길 때 관제랑 맞춰 보고").
// 작업 지시서를 만들거나 변경 견적을 이을 때 수리 건 번호를 적어 두면, 빠른 확인 타이머(5초, fast-sync.ts)가 그 차만 관제를 읽어 맞춘다.
// 승인 단추가 관제 응답을 기다리지 않게 따로 돈다. 서버 메모리에만 둔다(서버를 다시 켜면 3분 읽기가 우리 칸 지문으로 잡는다).
const G = globalThis as unknown as { __rscSyncQueue?: Set<string> };
const q = () => (G.__rscSyncQueue ??= new Set<string>());

/** 이 수리 건을 다음 빠른 확인 때 관제와 맞춘다 */
export function askRscSync(roId: string) {
  q().add(roId);
}

/** 맞출 수리 건들을 꺼낸다(꺼내면 비움) */
export function takeRscSync(): string[] {
  const s = q();
  const out = [...s];
  s.clear();
  return out;
}
