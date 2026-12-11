"use client";
// 태블릿 이름 누른 뒤 얼굴 확인(대표 2026-12-11). 얼굴을 찾으면 특징값(숫자 128개)만 서버로 보내 견준다 — 사진은 보내지 않음.
// 설정 '실패 몇 번이면 PIN'만큼 안 맞으면 PIN 창으로 넘어간다. 'PIN 으로' 단추는 늘 있음.
import { useEffect, useRef, useState } from "react";
import { CamView, openCam, stopCam, waitFace } from "../../_face";
import { faceCheckAction } from "./actions";

export function FaceCheck({ worker, t0, fails, stream, onPass, onPin }: { worker: string; t0: number; fails: number; stream: MediaStream | null; onPass: () => void; onPin: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [cam, setCam] = useState<MediaStream | null>(stream);
  const [state, setState] = useState<"wait" | "look" | "ok" | "bad">("wait");
  const [msg, setMsg] = useState(stream ? "얼굴을 찾는 중…" : "카메라를 켜는 중…");

  useEffect(() => {
    const run = { stop: false };
    let own: MediaStream | null = null;
    (async () => {
      try {
        let s = stream;
        if (!s) {
          s = own = await openCam();
          if (run.stop) return stopCam(own);
          setCam(s);
        }
        setState("look");
        setMsg("얼굴을 찾는 중…");
        let bad = 0;
        while (!run.stop) {
          const v = videoRef.current;
          if (!v) {
            await new Promise((r) => setTimeout(r, 50));
            continue;
          }
          const f = await waitFace(v, 6000, () => run.stop);
          if (run.stop) return;
          if (!f) {
            setMsg("얼굴이 안 보입니다. 밝은 쪽을 보고 화면 가운데에 얼굴을 두세요");
            continue;
          }
          const r = await faceCheckAction(worker, JSON.stringify(f.desc), Math.round(performance.now() - t0));
          if (run.stop) return;
          if (r.ok) {
            setState("ok");
            setMsg("확인됐습니다");
            onPass();
            return;
          }
          bad++;
          setState("bad");
          if (r.msg || r.left <= 0 || bad >= fails) {
            setMsg(r.msg ?? "얼굴이 맞지 않습니다. PIN 으로 확인합니다");
            await new Promise((res) => setTimeout(res, 900));
            if (!run.stop) onPin();
            return;
          }
          setMsg(`얼굴이 맞지 않습니다. 다시 봅니다(${bad}/${fails}) · 마스크·보안경을 벗으면 잘 맞습니다`);
          await new Promise((res) => setTimeout(res, 700));
          setState("look");
        }
      } catch (e) {
        setState("bad");
        setMsg(e instanceof Error && /Permission|NotAllowed/i.test(e.name + e.message) ? "카메라를 쓸 수 없습니다. 브라우저에서 카메라를 허용해 주세요. 지금은 PIN 으로 확인하세요" : "카메라를 켜지 못했습니다. PIN 으로 확인하세요");
      }
    })();
    return () => {
      run.stop = true;
      stopCam(own);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-3">
      <CamView stream={cam} videoRef={videoRef} state={state} />
      <p role="status" className={`text-center text-base font-semibold ${state === "bad" ? "text-[var(--danger)]" : state === "ok" ? "text-[var(--ok)]" : ""}`}>
        {msg}
      </p>
      <div className="flex items-center justify-center gap-3">
        <button type="button" onClick={onPin} className="h-12 rounded-xl border border-[var(--line-strong)] bg-[var(--surface-2)] px-5 text-[17px] font-semibold">
          PIN 으로
        </button>
      </div>
      <p className="text-center text-xs text-[var(--muted)]">화면은 저장하지 않습니다</p>
    </div>
  );
}
