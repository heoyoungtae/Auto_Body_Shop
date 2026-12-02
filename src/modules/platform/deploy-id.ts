// 앱 판(배포) 번호(대표 2026-12-02 '새 버전 뒤 옛 화면 오류'): 지금 소스의 git 커밋 12자.
// next.config.ts 의 deploymentId 와 /api/version 이 같은 값을 쓴다. 컨테이너에는 git 이 없어 .git 파일을 직접 읽는다.
// 못 읽으면 "" (개발·검사 환경): 그때는 새 버전 확인을 하지 않는다.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function readDeployId(root = process.cwd()): string {
  try {
    const git = join(root, ".git");
    if (!existsSync(git)) return "";
    const head = readFileSync(join(git, "HEAD"), "utf8").trim();
    if (/^[0-9a-f]{40}$/.test(head)) return head.slice(0, 12);
    const ref = /^ref:\s*(\S+)$/.exec(head)?.[1];
    if (!ref) return "";
    const loose = join(git, ref);
    if (existsSync(loose)) {
      const sha = readFileSync(loose, "utf8").trim();
      return /^[0-9a-f]{40}$/.test(sha) ? sha.slice(0, 12) : "";
    }
    const packed = existsSync(join(git, "packed-refs")) ? readFileSync(join(git, "packed-refs"), "utf8") : "";
    for (const line of packed.split("\n")) {
      const [sha, name] = line.trim().split(/\s+/);
      if (name === ref && /^[0-9a-f]{40}$/.test(sha)) return sha.slice(0, 12);
    }
    return "";
  } catch {
    return "";
  }
}

let cached: string | null = null;
/** 서버가 켜질 때 한 번 읽어 둔다(그 뒤 소스가 바뀌어도 이 서버는 옛 판 그대로이므로) */
export function deployId() {
  if (cached === null) cached = readDeployId();
  return cached;
}
