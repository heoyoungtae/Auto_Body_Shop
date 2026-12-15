// 상품화 작업 요청서의 요청 항목 사진(대표 2026-12-16 "작업 요청서에 사진도 있는데?" → 진행).
// 상세 응답 groups[].items[].files[{id, type:image|video, image_url, video_url}](07부4306 실제 응답으로 확인).
// 주문을 불러올 때·입고 때 다시 읽을 때·지난 주문 채우기 때 우리 서버로 받아 둔다(상품화 쪽 주소가 나중에 막혀도 보이게).
// 같은 파일은 상품화 파일 번호(id)로 한 번만 받는다. 주문 전체 사진(image_urls)은 값이 든 실제 응답을 아직 못 봐서 읽지 않는다.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { portalOrder } from "@/db/schema";
import { IMAGE_TYPES, sniffImage, storeFile } from "@/modules/platform/storage";
import {
  isVideoBytes,
  MAX_VIDEO_BYTES,
} from "@/modules/repair/work-report-rules";
import type { ReqFile, TechbayOrder } from "./techbay";

/** 받은 요청 사진(portal_order.payload 안): 상품화 파일 번호 → 우리 보관 경로("" = 너무 크거나 모르는 형식이라 받지 않음) */
export type ReqMediaPayload = {
  /** 사진 있는 요청 줄: 글과 상품화 파일 번호 */
  reqList?: { content: string; ids: string[] }[];
  reqMedia?: Record<string, string>;
  /** 요청 사진을 모두 받은 때 */ reqMediaAt?: string;
};

/** 긴 쪽 크기(칸). 결과보고서 사진 줄이기와 같은 값 */
const EDGE = 2400;

type Media = (url: string, timeoutMs?: number) => Promise<Response>;

/**
 * 주문의 요청 사진 가운데 아직 안 받은 것을 받아 payload.reqMedia 에 적는다. 모두 받았으면 reqMediaAt.
 * 돌려주는 값: 새로 받은 수. 하나라도 못 받으면 reqMediaAt 을 적지 않아 다음에 다시
 */
export async function saveReqPhotos(
  db: Db,
  poId: string,
  order: Pick<TechbayOrder, "items" | "hashId">,
  media: Media,
  now = new Date(),
) {
  const [po] = await db
    .select({ payload: portalOrder.payload })
    .from(portalOrder)
    .where(eq(portalOrder.id, poId));
  if (!po) return 0;
  const p = (po.payload ?? {}) as Record<string, unknown> & ReqMediaPayload;
  const files = { ...(p.reqMedia ?? {}) };
  const want: ReqFile[] = order.items
    .flatMap((i) => i.files ?? [])
    .filter((f) => files[f.id] === undefined);
  const miss: Record<string, number> = { ...(p.reqMiss ?? {}) };
  let got = 0;
  let missed = 0;
  const missOne = (id: string) => {
    miss[id] = (miss[id] ?? 0) + 1;
    if (miss[id] >= 3) files[id] = "";
    else missed++;
  };
  const { shrinkPhoto } = await import("./result-photos");
  for (const f of want) {
    try {
      const res = await media(f.url, f.video ? 90_000 : 15_000);
      if (!res.ok) {
        missOne(f.id);
        continue;
      }
      let bytes: Uint8Array = new Uint8Array(await res.arrayBuffer());
      const img = bytes.length <= 15 * 1024 * 1024 ? sniffImage(bytes) : null;
      const vid =
        !img && isVideoBytes(bytes) && bytes.length <= MAX_VIDEO_BYTES;
      if (!img && !vid) {
        files[f.id] = "";
        continue;
      }
      let ext = img ? IMAGE_TYPES[img] : "mp4";
      if (img) {
        const small = await shrinkPhoto(bytes, EDGE).catch(() => null);
        if (small) [bytes, ext] = [small, "jpg"];
      }
      files[f.id] = await storeFile(
        `tb-req/${order.hashId.toLowerCase().replace(/[^a-z0-9]/g, "")}`,
        bytes,
        ext,
      );
      got++;
    } catch {
      missOne(f.id);
    }
  }
  // 다시 읽어 합친다(그사이 다른 곳이 payload 를 바꿨을 수 있음)
  const [again] = await db
    .select({ payload: portalOrder.payload })
    .from(portalOrder)
    .where(eq(portalOrder.id, poId));
  const base = (again?.payload ?? p) as Record<string, unknown>;
  await db
    .update(portalOrder)
    .set({
      payload: {
        ...base,
        // 요청 줄 글과 파일 번호만 따로(items 는 입고 때 바뀜 확인에 쓰므로 건드리지 않음)
        reqList: order.items
          .filter((i) => i.files?.length)
          .map((i) => ({ content: i.content, ids: i.files!.map((f) => f.id) })),
        reqMedia: files,
        reqMiss: miss,
        ...(missed ? {} : { reqMediaAt: now.toISOString() }),
      },
    })
    .where(eq(portalOrder.id, poId));
  return got;
}

export type ReqPhotoGroup = {
  content: string;
  shots: { path: string; video: boolean }[];
};

/** 화면용: 요청 줄마다 받아 둔 사진(받은 것만). 사진 있는 줄만 */
export function reqPhotosOf(payload: unknown): ReqPhotoGroup[] {
  const p = (payload ?? {}) as ReqMediaPayload;
  const files = p.reqMedia ?? {};
  return (p.reqList ?? []).flatMap((i) => {
    const shots = i.ids.flatMap((id) =>
      files[id] ? [{ path: files[id], video: /\.mp4$/i.test(files[id]) }] : [],
    );
    return shots.length ? [{ content: i.content, shots }] : [];
  });
}
