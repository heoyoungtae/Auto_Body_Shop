// 작업장 태블릿 얼굴 인식 모델 파일(대표 2026-12-11). 공개 모델(@vladmandic/face-api, MIT)을 우리 서버에서 내려준다 —
// 바깥 사이트에서 받지 않는다(화면 보호 정책 connect-src 'self'). 얼굴 찾기·눈코입 위치·특징값 세 가지만, 로그인 없이(모델은 공개 파일).
import { readFile } from "node:fs/promises";
import path from "node:path";

const FILES = new Set(
  ["tiny_face_detector_model", "face_landmark_68_model", "face_recognition_model"].flatMap((n) => [`${n}-weights_manifest.json`, `${n}.bin`]),
);
const DIR = path.join(process.cwd(), "node_modules", "@vladmandic", "face-api", "model");

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  if (!FILES.has(file)) return new Response("없음", { status: 404 });
  const body = await readFile(path.join(DIR, file));
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": file.endsWith(".json") ? "application/json" : "application/octet-stream",
      // 판이 바뀌어도 모델은 같으니 한 달 기억(태블릿을 켤 때 다시 받지 않게)
      "Cache-Control": "public, max-age=2592000, immutable",
    },
  });
}
