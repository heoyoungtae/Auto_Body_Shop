"use client";
// 내 설정 › 태블릿 얼굴 인식(대표 2026-12-11 "태블릿 하나에서만 등록"): 동의·등록은 작업장 태블릿 ⚙ › 얼굴 등록에서만 하고,
// 여기서는 지금 상태를 보고 동의 끄기·얼굴 지우기만 한다(둘 다 확인 창)
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { askConfirm } from "../../_confirm";
import { FaceConsentText } from "../../_face";
import { faceClearMineAction, faceWithdrawAction } from "./face-actions";

export function FaceCard({ consentAt, enrolledAt, samples, verify }: { consentAt: string | null; enrolledAt: string | null; samples: number; verify: "none" | "pin" | "face" }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const done = (r: { ok: boolean; msg: string }) => {
    setMsg({ ok: r.ok, text: r.msg });
    router.refresh();
  };
  const fmt = (s: string) => new Date(s).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });
  const btn = "h-10 rounded-lg border border-[var(--danger)]/50 px-4 text-[var(--danger)] disabled:opacity-50";
  return (
    <div className="space-y-3 text-sm">
      <FaceConsentText />
      {consentAt ? (
        <div className="space-y-2 rounded-md border border-[var(--line-strong)] p-2.5">
          <p>
            <b>동의함</b> <span className="text-[var(--muted)]">({fmt(consentAt)})</span> · 얼굴: <b>{enrolledAt ? `등록함 (${fmt(enrolledAt)}, ${samples}장)` : "등록 안 함"}</b>
          </p>
          <div className="flex flex-wrap gap-2">
            {enrolledAt && (
              <button
                type="button"
                data-confirm="off"
                disabled={busy}
                className={btn}
                onClick={async () => {
                  if (!(await askConfirm("등록한 얼굴 특징값을 지웁니다. 동의는 그대로이고, 다시 쓰려면 작업장 태블릿 ⚙ › 얼굴 등록에서 다시 찍습니다.", { ok: "얼굴 지우기", danger: true }))) return;
                  start(async () => done(await faceClearMineAction()));
                }}
              >
                얼굴 지우기
              </button>
            )}
            <button
              type="button"
              data-confirm="off"
              disabled={busy}
              className={btn}
              onClick={async () => {
                if (!(await askConfirm("동의를 끄면 등록한 얼굴 특징값을 바로 지웁니다.\n태블릿에서는 PIN 으로 확인합니다. 다시 쓰려면 태블릿에서 동의하고 다시 등록해야 합니다.", { ok: "동의 끄기", danger: true }))) return;
                start(async () => done(await faceWithdrawAction()));
              }}
            >
              동의 끄기
            </button>
          </div>
        </div>
      ) : (
        <p className="rounded-md border border-[var(--line-strong)] p-2.5">
          <b>동의 안 함.</b> 얼굴로 확인하고 싶으면 작업장 태블릿 오른쪽 위 <b>⚙ › 얼굴 등록</b>에서 내 이름 → PIN → 동의 → 세 번 찍기를 합니다.
        </p>
      )}
      {verify !== "face" && <p className="text-xs text-[var(--muted)]">지금 회사 설정은 태블릿 본인 확인이 &lsquo;얼굴&rsquo;이 아니라서 얼굴을 쓰지 않습니다.</p>}
      {msg && (
        <p role="status" className={msg.ok ? "text-[var(--ok)]" : "text-[var(--danger)]"}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
