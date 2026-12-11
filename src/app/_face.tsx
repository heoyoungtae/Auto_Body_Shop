"use client";
// 얼굴 인식(작업장 태블릿 본인 확인, 대표 2026-12-11). 공개 모델(@vladmandic/face-api, MIT)을 이 기기 브라우저에서 돌린다.
// 얼굴 사진·영상은 어디에도 저장하지 않고 서버로 보내지도 않는다. 얼굴에서 뽑은 숫자 128개(특징값)만 서버로 보낸다.
// 모델(약 7MB)은 우리 서버(/api/face-models)에서 한 번 받아 브라우저가 기억한다. 태블릿을 켤 때 미리 불러 둔다(preloadFace).
import { useEffect, useRef, useState } from "react";
import { FACE_CONSENT_TEXT, FACE_SAMPLES } from "@/modules/auth/face-rules";

type FaceApi = typeof import("@vladmandic/face-api");
let ready: Promise<FaceApi> | null = null;

/** 모델 불러오기(한 번만). 첫 계산은 그림 처리 준비로 느리므로 빈 그림으로 한 번 미리 돌려 둔다 */
export function preloadFace(): Promise<FaceApi> {
  if (!ready) {
    ready = (async () => {
      const fa = await import("@vladmandic/face-api");
      // 그림 처리 장치(webgl)로 계산. 못 쓰면 느린 cpu
      const tf = fa.tf as unknown as { setBackend: (b: string) => Promise<boolean>; ready: () => Promise<void> };
      if (!(await tf.setBackend("webgl").catch(() => false))) await tf.setBackend("cpu");
      await tf.ready();
      const base = "/api/face-models";
      await Promise.all([fa.nets.tinyFaceDetector.loadFromUri(base), fa.nets.faceLandmark68Net.loadFromUri(base), fa.nets.faceRecognitionNet.loadFromUri(base)]);
      const c = document.createElement("canvas");
      c.width = c.height = 160;
      try {
        await fa.detectSingleFace(c, new fa.TinyFaceDetectorOptions({ inputSize: 416 })).withFaceLandmarks().withFaceDescriptor();
        // 얼굴이 없는 그림이라 눈코입·특징값 모델은 안 돌았다 — 한 번씩 직접 돌려 준비시킨다
        await fa.detectFaceLandmarks(c);
        await fa.computeFaceDescriptor(c);
      } catch {
        /* 준비만 */
      }
      return fa;
    })();
    ready.catch(() => (ready = null));
  }
  return ready;
}

export async function openCam(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("이 기기 브라우저는 카메라를 쓸 수 없습니다(https 주소인지 확인)");
  return navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
}

export const stopCam = (s: MediaStream | null) => s?.getTracks().forEach((t) => t.stop());

/** 지금 화면에서 얼굴 하나의 특징값. 얼굴이 없으면 null. 두 사람 이상이면 가장 큰(가까운) 얼굴 */
export async function readFace(video: HTMLVideoElement): Promise<{ desc: number[]; box: { x: number; y: number; w: number; h: number } } | null> {
  const fa = await preloadFace();
  if (video.readyState < 2 || !video.videoWidth) return null;
  const r = await fa.detectSingleFace(video, new fa.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.45 })).withFaceLandmarks().withFaceDescriptor();
  if (!r) return null;
  const b = r.detection.box;
  return { desc: Array.from(r.descriptor), box: { x: b.x / video.videoWidth, y: b.y / video.videoHeight, w: b.width / video.videoWidth, h: b.height / video.videoHeight } };
}

/** 얼굴을 찾을 때까지 되풀이(못 찾으면 timeout 뒤 null) */
export async function waitFace(video: HTMLVideoElement, timeoutMs: number, stop: () => boolean) {
  const end = performance.now() + timeoutMs;
  while (!stop() && performance.now() < end) {
    const f = await readFace(video).catch(() => null);
    if (f && f.box.w > 0.15) return f;
    await new Promise((r) => setTimeout(r, 60));
  }
  return null;
}

/** 거울처럼 보이는 카메라 화면 + 얼굴 둘레 동그라미 */
export function CamView({ stream, videoRef, state }: { stream: MediaStream | null; videoRef: React.RefObject<HTMLVideoElement | null>; state: "look" | "ok" | "bad" | "wait" }) {
  useEffect(() => {
    const v = videoRef.current;
    if (v && stream && v.srcObject !== stream) {
      v.srcObject = stream;
      v.play().catch(() => {});
    }
  }, [stream, videoRef]);
  const ring = state === "ok" ? "var(--ok)" : state === "bad" ? "var(--danger)" : "var(--accent)";
  return (
    <div className="relative mx-auto aspect-[4/3] w-full max-w-[420px] overflow-hidden rounded-2xl bg-black">
      <video ref={videoRef} muted playsInline autoPlay className="size-full -scale-x-100 object-cover" />
      <div className="pointer-events-none absolute left-1/2 top-1/2 aspect-[3/4] h-[78%] -translate-x-1/2 -translate-y-1/2 rounded-[50%] border-4 transition-colors" style={{ borderColor: ring }} />
    </div>
  );
}

/** 동의 칸 옆 네 가지(목적·항목·보관·거부할 권리) */
export function FaceConsentText() {
  const t = FACE_CONSENT_TEXT;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
      <dt className="text-[var(--muted)]">쓰는 목적</dt>
      <dd>{t.purpose}</dd>
      <dt className="text-[var(--muted)]">모으는 것</dt>
      <dd>{t.item}</dd>
      <dt className="text-[var(--muted)]">보관 기간</dt>
      <dd>{t.keep}</dd>
      <dt className="text-[var(--muted)]">거부할 권리</dt>
      <dd className="font-semibold">{t.refuse}</dd>
    </dl>
  );
}

/**
 * 얼굴 등록: 카메라를 켜고 얼굴을 FACE_SAMPLES 번 찍는다(조금씩 고개 돌리기). 사진은 남기지 않고 특징값만 onDone 으로.
 */
export function FaceEnroll({ onDone, onCancel }: { onDone: (descs: number[][]) => void; onCancel: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [got, setGot] = useState<number[][]>([]);
  const [msg, setMsg] = useState("카메라를 켜는 중…");
  const [err, setErr] = useState<string | null>(null);
  const HINT = ["정면을 보세요", "고개를 아주 조금 왼쪽으로", "고개를 아주 조금 오른쪽으로", "정면을 보세요", "정면을 보세요"];

  useEffect(() => {
    const run = { stop: false };
    let s: MediaStream | null = null;
    (async () => {
      try {
        const [cam] = await Promise.all([openCam(), preloadFace()]);
        s = cam;
        if (run.stop) return stopCam(cam);
        setStream(cam);
        const out: number[][] = [];
        while (!run.stop && out.length < FACE_SAMPLES) {
          setMsg(`${HINT[out.length]} (${out.length + 1}/${FACE_SAMPLES})`);
          await new Promise((r) => setTimeout(r, 900));
          const v = videoRef.current;
          if (!v) continue;
          const f = await waitFace(v, 8000, () => run.stop);
          if (!f) {
            if (!run.stop) setMsg("얼굴이 안 보입니다. 밝은 곳에서 화면 가운데에 얼굴을 두세요");
            continue;
          }
          out.push(f.desc);
          setGot([...out]);
        }
        if (!run.stop && out.length >= FACE_SAMPLES) {
          setMsg("다 찍었습니다. 저장하는 중…");
          onDone(out);
        }
      } catch (e) {
        setErr(e instanceof Error && /Permission|NotAllowed/i.test(e.name + e.message) ? "카메라를 쓸 수 없습니다. 브라우저 주소창의 카메라 허용을 눌러 주세요" : e instanceof Error ? e.message : "카메라를 켜지 못했습니다");
      }
    })();
    return () => {
      run.stop = true;
      stopCam(s);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-3">
      <CamView stream={stream} videoRef={videoRef} state={err ? "bad" : got.length >= FACE_SAMPLES ? "ok" : "look"} />
      <p className="text-center text-base font-semibold" role="status">
        {err ?? msg}
      </p>
      <p className="text-center text-xs text-[var(--muted)]">사진은 저장하지 않습니다. 얼굴에서 뽑은 숫자만 암호화해 둡니다 · 마스크·모자·보안경은 벗고 찍으세요</p>
      <div className="flex justify-center">
        <button type="button" data-confirm="off" onClick={onCancel} className="h-11 rounded-lg border border-[var(--line)] px-5">
          그만두기
        </button>
      </div>
    </div>
  );
}
