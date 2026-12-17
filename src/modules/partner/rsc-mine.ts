// 작업자 본인 관제 계정(대표 2026-12-10 "관제 아이디·비밀번호는 모든 작업자가 우리 앱 내 계정에 넣음").
// 내 계정 화면에서 넣으면 그 자리에서 관제에 한 번 로그인해 맞는지 확인하고, 맞을 때만 저장한다(비밀번호·토큰 암호화, 화면에 다시 안 보임).
// 태블릿·휴대폰에서 시작(장소)·끝·대기를 관제로 보낼 때 이 계정으로 보낸다(그 작업자 이름으로 관제에 남게).
import { loadEp } from "./endpoint-conf";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser } from "@/db/schema";
import { decrypt, encrypt } from "@/modules/auth/crypto";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { createRsc, RscError } from "./rsc";
import { rscInfo } from "./rsc-service";
import { loadAliases } from "@/modules/repair/sub-names";

const dec = (v: string | null | undefined) => {
  if (!v) return "";
  try {
    return decrypt(v);
  } catch {
    return "";
  }
};

export type MyRsc = { login: string; has: boolean; checkedAt: string | null };

/** 내 관제 계정(비밀번호는 넣었는지만) */
export async function myRsc(db: Db, userId: string): Promise<MyRsc> {
  const [u] = await db.select({ login: appUser.rscLogin, pw: appUser.rscPasswordEnc, at: appUser.rscCheckedAt }).from(appUser).where(eq(appUser.id, userId));
  return { login: u?.login ?? "", has: !!u?.pw, checkedAt: u?.at?.toISOString() ?? null };
}

/** 넣기: 관제에 로그인해 보고 맞을 때만 저장. 비밀번호 칸을 비우면 예전 비밀번호로 다시 확인 */
export async function saveMyRsc(db: Db, userId: string, login: string, password: string, f?: typeof fetch, now = new Date()) {
  const id = login.trim();
  if (!id) throw new UserError("관제 아이디를 적어 주세요");
  const [u] = await db.select({ pw: appUser.rscPasswordEnc }).from(appUser).where(eq(appUser.id, userId));
  const pw = password || dec(u?.pw);
  if (!pw) throw new UserError("관제 비밀번호를 적어 주세요");
  const conf = await rscInfo(db);
  let token: string | null = null;
  const ep = await loadEp(db);
  const rsc = createRsc({ fetch: f, url: conf.url, paths: ep.rsc.paths, count: false, vendorId: conf.vendorId, username: id, password: pw, getToken: async () => null, putToken: async (t) => void (token = t) });
  try {
    await rsc.login();
  } catch (e) {
    const msg = e instanceof RscError ? e.message : "관제에 연결하지 못했습니다";
    throw new UserError(`${msg}. 관제에서 쓰는 아이디·비밀번호를 그대로 적었는지 확인해 주세요(저장하지 않았습니다)`);
  }
  await db
    .update(appUser)
    .set({ rscLogin: id, rscPasswordEnc: encrypt(pw, "sensitive"), rscTokenEnc: token ? encrypt(token, "sensitive") : null, rscCheckedAt: now })
    .where(eq(appUser.id, userId));
  // 연달아 실패해 멈춘 관제 보내기를 푼다(작업장 태블릿)
  await (await import("@/modules/repair/tablet-rsc")).clearRscStop(db, userId);
  await writeAudit(db, { actorId: userId, action: "account.rsc", entityType: "app_user", entityId: userId, after: { login: id, password: password ? "바꿈" : "그대로" } });
}

/** 지우기 */
export async function clearMyRsc(db: Db, userId: string) {
  await db.update(appUser).set({ rscLogin: null, rscPasswordEnc: null, rscTokenEnc: null, rscCheckedAt: null }).where(eq(appUser.id, userId));
  await writeAudit(db, { actorId: userId, action: "account.rsc_clear", entityType: "app_user", entityId: userId });
}

/** 이 작업자 관제 계정으로 쓰는 관제 연결(계정이 없으면 null). 토큰은 작업자 줄에 암호화해 둔다 */
export async function workerRsc(db: Db, userId: string, f?: typeof fetch) {
  const [u] = await db.select({ login: appUser.rscLogin, pw: appUser.rscPasswordEnc }).from(appUser).where(eq(appUser.id, userId));
  if (!u?.login || !u.pw) return null;
  const conf = await rscInfo(db);
  const ep = await loadEp(db);
  return createRsc({
    words: (await loadAliases(db)).words,
    fetch: f,
    url: conf.url,
    paths: ep.rsc.paths,
    vendorId: conf.vendorId,
    username: u.login,
    password: dec(u.pw),
    getToken: async () => {
      const [x] = await db.select({ t: appUser.rscTokenEnc }).from(appUser).where(eq(appUser.id, userId));
      return dec(x?.t) || null;
    },
    putToken: async (t) => void (await db.update(appUser).set({ rscTokenEnc: t ? encrypt(t, "sensitive") : null }).where(eq(appUser.id, userId))),
  });
}
