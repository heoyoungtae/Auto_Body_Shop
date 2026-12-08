// 사진 한 장의 찍은 시각 남기기(대표 2026-12-09). 저장(storeFile)하면 EXIF 가 지워지므로 저장 전 바이트로 부른다.
import type { Db } from "@/db/client";
import { photoMeta } from "@/db/schema";
import { photoTakenAt } from "@/modules/platform/photo-time";

/** 찍은 시각을 남긴다(이미 있으면 그대로). 우리 앱에서 올린 사진은 화면에서 줄여 보내 시각이 없는 일이 많아, 받은 때(gotAt)를 대신 쓴다 */
export async function notePhotoTime(db: Db, path: string, takenAt: Date | null, now = new Date(), src: "techbay" | "app" = "techbay") {
  await db.insert(photoMeta).values({ path, takenAt, gotAt: now, src }).onConflictDoNothing();
}

/** 우리 앱에서 올린 사진(원본 바이트로) */
export const noteAppPhoto = (db: Db, path: string, bytes: Uint8Array, now = new Date()) => notePhotoTime(db, path, photoTakenAt(bytes), now, "app").catch(() => {});
