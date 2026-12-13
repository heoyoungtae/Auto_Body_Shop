// 번호판 읽기 모델이 앱 안에서 불러와지는가(models/plate). 번호판 없는 사진은 null
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { photoHash, readPlate } from "@/modules/platform/plate-read";

describe("번호판 읽기", () => {
  it("모델을 불러와 번호판 없는 사진은 null, 지문은 16자리", async () => {
    const img = new Uint8Array(await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 90, g: 120, b: 90 } } }).jpeg().toBuffer());
    expect(await readPlate(img)).toBeNull();
    expect(await photoHash(img)).toMatch(/^[0-9a-f]{16}$/);
  }, 60_000);
});
