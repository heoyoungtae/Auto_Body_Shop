// 태블릿 얼굴 인식(대표 2026-12-11): 동의해야 등록, 서버에서 견줌, 이어진 실패면 PIN, 동의 끄기·퇴사 때 바로 지움
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser } from "@/db/schema";
import { clearFaceBy, clearMyFace, enrollFace, enrollOnTablet, faceCheck, faceOverview, faceReadyIds, myFace, purgeFaceGone, setFaceConsent } from "@/modules/auth/face";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const vec = (k: number) => Array.from({ length: 128 }, (_, i) => Math.sin(i * k) * 0.1);
const me = vec(1);
const shots = [me, me.map((x) => x + 0.01), me.map((x) => x - 0.01)];

describe("태블릿 얼굴 인식", () => {
  it("동의 → 등록 → 견줌, 남의 얼굴은 실패, 이어진 실패면 PIN 으로", async () => {
    await expect(enrollFace(db, ids.tech1, shots)).rejects.toThrow(/동의/);
    await setFaceConsent(db, ids.tech1, true);
    await enrollFace(db, ids.tech1, shots);
    expect((await myFace(db, ids.tech1)).samples).toBe(3);
    expect([...(await faceReadyIds(db, [ids.tech1, ids.tech2]))]).toEqual([ids.tech1]);
    // 특징값은 암호화되어 있다
    const [u] = await db.select({ d: appUser.faceDescEnc }).from(appUser).where(eq(appUser.id, ids.tech1));
    expect(u.d).toMatch(/^s1\./);

    expect((await faceCheck(db, ids.tech1, me, 900, "normal", 2)).ok).toBe(true);
    const other = vec(2);
    expect(await faceCheck(db, ids.tech1, other, 900, "normal", 2)).toEqual({ ok: false, left: 1 });
    expect(await faceCheck(db, ids.tech1, other, 900, "normal", 2)).toEqual({ ok: false, left: 0 });
    // 실패가 이어진 뒤에는 본인 얼굴도 받지 않고 PIN 으로
    expect((await faceCheck(db, ids.tech1, me, 900, "normal", 2)).ok).toBe(false);
    const o = await faceOverview(db);
    expect(o.rows.find((r) => r.id === ids.tech1)?.stat).toMatchObject({ tries: 3, ok: 1 });
  });

  it("동의 끄면 바로 지움, 대표는 얼굴만 지움, 퇴사하면 지움", async () => {
    await setFaceConsent(db, ids.tech1, true);
    await enrollFace(db, ids.tech1, shots);
    await clearFaceBy(db, { id: ids.owner, roles: ["owner"] }, ids.tech1);
    expect(await myFace(db, ids.tech1)).toMatchObject({ samples: 0, enrolledAt: null });
    expect((await myFace(db, ids.tech1)).consentAt).not.toBeNull();
    await expect(clearFaceBy(db, { id: ids.tech2, roles: ["technician"] }, ids.tech1)).rejects.toThrow(/대표/);

    await enrollFace(db, ids.tech1, shots);
    await setFaceConsent(db, ids.tech1, false);
    expect(await myFace(db, ids.tech1)).toEqual({ consentAt: null, enrolledAt: null, samples: 0 });

    await setFaceConsent(db, ids.tech2, true);
    await enrollFace(db, ids.tech2, shots);
    await db.update(appUser).set({ active: false }).where(eq(appUser.id, ids.tech2));
    expect(await purgeFaceGone(db)).toBe(1);
    expect(await myFace(db, ids.tech2)).toEqual({ consentAt: null, enrolledAt: null, samples: 0 });
  });

  it("태블릿 등록: 동의 체크 없으면 막고, 체크하면 동의 시각과 얼굴을 함께 남김. 본인 얼굴 지우기는 동의 유지", async () => {
    await expect(enrollOnTablet(db, ids.tech1, false, shots)).rejects.toThrow(/동의/);
    expect((await myFace(db, ids.tech1)).consentAt).toBeNull();
    await enrollOnTablet(db, ids.tech1, true, shots);
    const f = await myFace(db, ids.tech1);
    expect(f.consentAt).not.toBeNull();
    expect(f.samples).toBe(3);
    await clearMyFace(db, ids.tech1);
    expect(await myFace(db, ids.tech1)).toMatchObject({ samples: 0, enrolledAt: null });
    expect((await myFace(db, ids.tech1)).consentAt).not.toBeNull();
  });
});
