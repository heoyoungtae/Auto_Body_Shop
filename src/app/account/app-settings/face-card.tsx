"use client";
// 내 설정 › 태블릿 얼굴 인식(대표 2026-12-11): 동의 체크 칸 하나(다른 동의와 따로) + 목적·모으는 것·보관·거부할 권리 + 얼굴 등록
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { askConfirm } from "../../_confirm";
import { FaceConsentText, FaceEnroll } from "../../_face";
import { faceConsentAction, faceEnrollAction } from "./face-actions";

export function FaceCard({ consentAt, enrolledAt, samples, verify }: { consentAt: string | null; enrolledAt: string | null; samples: number; verify: "none" | "pin" | "face" }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [cam, setCam] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const on = !!consentAt;
  const done = (r: { ok: boolean; msg: string }) => {
    setMsg({ ok: r.ok, text: r.msg });
    router.refresh();
  };
  const fmt = (s: string) => new Date(s).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });
  return (
    <div className="space-y-3 text-sm">
      <FaceConsentText />
      <label className="flex items-start gap-2 rounded-md border border-[var(--line-strong)] p-2.5">
        <input
          type="checkbox"
          data-assist="group"
          className="mt-0.5 size-5"
          checked={on}
          disabled={busy}
          onChange={async (e) => {
            const next = e.target.checked;
            // 동의 끄기 = 특징값 지우기라 앱 확인 창으로 묻는다(대표 2026-12-11 '삭제는 확인 창')
            if (!next && !(await askConfirm("동의를 끄면 등록한 얼굴 특징값을 바로 지웁니다.\n태블릿에서는 PIN 으로 확인합니다. 다시 쓰려면 동의하고 얼굴을 다시 등록해야 합니다.", { ok: "동의 끄기", danger: true }))) return;
            start(async () => done(await faceConsentAction(next)));
          }}
        />
        <span>
          <b>작업장 태블릿 얼굴 인식에 동의합니다</b>
          <span className="block text-xs text-[var(--muted)]">{on ? `동의한 때 ${fmt(consentAt!)} · 언제든 끌 수 있습니다` : "선택 사항입니다. 켜지 않아도 됩니다"}</span>
        </span>
      </label>
      {on && !cam && (
        <div className="flex flex-wrap items-center gap-2">
          <span>
            얼굴: <b>{enrolledAt ? `등록함 (${fmt(enrolledAt)}, ${samples}장)` : "아직 등록 안 함"}</b>
          </span>
          <button type="button" data-confirm="off" onClick={() => setCam(true)} className="h-10 rounded-lg bg-[var(--accent)] px-4 font-semibold text-[var(--accent-fg)]">
            {enrolledAt ? "다시 등록" : "얼굴 등록"}
          </button>
        </div>
      )}
      {on && cam && (
        <FaceEnroll
          onCancel={() => setCam(false)}
          onDone={(descs) =>
            start(async () => {
              const r = await faceEnrollAction(JSON.stringify(descs));
              setCam(false);
              done(r);
            })
          }
        />
      )}
      {verify !== "face" && <p className="text-xs text-[var(--muted)]">지금 회사 설정은 태블릿 본인 확인이 &lsquo;얼굴&rsquo;이 아니라서 등록해도 아직 쓰지 않습니다.</p>}
      {msg && (
        <p role="status" className={msg.ok ? "text-[var(--ok)]" : "text-[var(--danger)]"}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
