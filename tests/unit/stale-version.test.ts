import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readDeployId } from "@/modules/platform/deploy-id";
import { isStaleVersionError } from "@/modules/platform/stale-version";
import { routeFor } from "@/modules/site/rules";

describe("새 버전 뒤 옛 화면 오류 알아보기", () => {
  it("브라우저 UnrecognizedActionError 와 서버 기록 문구를 알아본다", () => {
    const e = new Error('Server Action "7f3a9c" was not found on the server. \nRead more: https://nextjs.org/docs/messages/failed-to-find-server-action');
    expect(isStaleVersionError(e)).toBe(true);
    const named = Object.assign(new Error("x"), { name: "UnrecognizedActionError" });
    expect(isStaleVersionError(named)).toBe(true);
    expect(isStaleVersionError('Failed to find Server Action "abc". This request might be from an older or newer deployment.')).toBe(true);
    expect(isStaleVersionError(e.message)).toBe(true);
  });
  it("다른 오류는 그대로 오류로 본다", () => {
    expect(isStaleVersionError(new Error("Cannot read properties of undefined"))).toBe(false);
    expect(isStaleVersionError(null)).toBe(false);
    expect(isStaleVersionError({ message: 42 })).toBe(false);
  });
});

describe("앱 판 번호(git 커밋)", () => {
  const sha = "0123456789abcdef0123456789abcdef01234567";
  const repo = () => {
    const d = mkdtempSync(join(tmpdir(), "dpl-"));
    mkdirSync(join(d, ".git", "refs", "heads"), { recursive: true });
    return d;
  };
  it("브랜치 참조·packed-refs·분리된 HEAD 를 읽는다", () => {
    const a = repo();
    writeFileSync(join(a, ".git", "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(a, ".git", "refs", "heads", "main"), `${sha}\n`);
    expect(readDeployId(a)).toBe("0123456789ab");
    const b = repo();
    writeFileSync(join(b, ".git", "HEAD"), "ref: refs/heads/x\n");
    writeFileSync(join(b, ".git", "packed-refs"), `# pack-refs\n${sha} refs/heads/x\n`);
    expect(readDeployId(b)).toBe("0123456789ab");
    const c = repo();
    writeFileSync(join(c, ".git", "HEAD"), `${sha}\n`);
    expect(readDeployId(c)).toBe("0123456789ab");
  });
  it(".git 이 없으면 빈 값(새 버전 확인 안 함)", () => {
    expect(readDeployId(mkdtempSync(join(tmpdir(), "dpl-")))).toBe("");
  });
});

describe("홈페이지 주소에서도 새 버전 확인·오류 보내기", () => {
  it("/api/version·/api/errors 는 앱 주소로 보내지 않는다", () => {
    expect(routeFor("/api/version", true).kind).toBe("pass");
    expect(routeFor("/api/errors", true).kind).toBe("pass");
  });
});
