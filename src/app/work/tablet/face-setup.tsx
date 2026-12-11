"use client";
// 태블릿 ⚙ › 얼굴 등록(대표 2026-12-11 "태블릿 하나에서만 등록"): 이름 고르기 → PIN → 동의 체크 → 세 번 찍기.
// 같은 카메라로 등록해야 잘 맞으므로 얼굴 등록은 작업장 태블릿에서만 한다(내 계정·휴대폰에는 등록 단추가 없음).
import { useState } from "react";
import { PasswordField } from "../../_input";
import { FaceConsentText, FaceEnroll } from "../../_face";
import { facePinAction, tabletFaceEnrollAction } from "./actions";

type W = { id: string; name: string };

export function FaceSetup({ workers, faceIds, onDone, onClose }: { workers: W[]; faceIds: string[]; onDone: (r: { ok: boolean; msg: string }) => void; onClose: () => void }) {
  const [step, setStep] = useState<"who" | "pin" | "consent" | "cam">("who");
  const [who, setWho] = useState<W | null>(null);
  const [pin, setPin] = useState("");
  const [agree, setAgree] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const STEPS = ["이름", "PIN", "동의", "찍기"];
  const at = ["who", "pin", "consent", "cam"].indexOf(step);

  return (
    <div className="space-y-4">
      <ol className="flex gap-2 text-sm">
        {STEPS.map((s, i) => (
          <li key={s} className={`rounded-full px-3 py-1 ${i === at ? "bg-[var(--accent)] font-semibold text-[var(--accent-fg)]" : i < at ? "bg-[var(--accent-soft)]" : "border border-[var(--line)] text-[var(--muted)]"}`}>
            {i + 1}. {s}
          </li>
        ))}
      </ol>

      {step === "who" && (
        <>
          <p className="text-[15px]">내 이름을 누르세요. 다시 누르면 새로 찍은 얼굴로 바뀝니다.</p>
          <div className="flex flex-wrap gap-2">
            {workers.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => {
                  setWho(w);
                  setErr(null);
                  setStep("pin");
                }}
                className="flex h-12 items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-4 text-[17px] font-semibold"
              >
                {w.name}
                {faceIds.includes(w.id) && <span className="text-sm font-medium text-[var(--ok)]">✓ 등록됨</span>}
              </button>
            ))}
          </div>
        </>
      )}

      {step === "pin" && who && (
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const v = String(new FormData(e.currentTarget).get("pin") ?? "");
            setBusy(true);
            const r = await facePinAction(who.id, v);
            setBusy(false);
            if (!r.ok) return setErr(r.msg ?? "PIN 이 맞지 않습니다");
            setPin(v);
            setErr(null);
            setStep("consent");
          }}
        >
          <div className="flex-1">
            <PasswordField help="lock.pin" name="pin" label={`${who.name} PIN`} required autoComplete="off" />
          </div>
          <button disabled={busy} className="h-12 self-end rounded-lg bg-[var(--accent)] px-5 font-bold text-[var(--accent-fg)] disabled:opacity-50">
            다음
          </button>
        </form>
      )}

      {step === "consent" && who && (
        <div className="space-y-3">
          <FaceConsentText />
          <label className="flex items-start gap-2 rounded-md border border-[var(--line-strong)] p-3 text-[15px]">
            <input type="checkbox" data-assist="group" className="mt-0.5 size-6" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
            <span>
              <b>{who.name}: 작업장 태블릿 얼굴 인식에 동의합니다</b>
              <span className="block text-xs text-[var(--muted)]">선택 사항입니다. 언제든 내 계정 › 앱 설정에서 끌 수 있고, 끄면 바로 지워집니다.</span>
            </span>
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="h-12 rounded-lg border border-[var(--line)] px-5">
              동의 안 함(PIN 으로 씀)
            </button>
            <button type="button" disabled={!agree} onClick={() => setStep("cam")} className="h-12 rounded-lg bg-[var(--accent)] px-5 font-bold text-[var(--accent-fg)] disabled:opacity-40">
              다음
            </button>
          </div>
        </div>
      )}

      {step === "cam" && who && (
        <FaceEnroll
          onCancel={onClose}
          onDone={async (descs) => {
            const r = await tabletFaceEnrollAction(who.id, pin, agree, JSON.stringify(descs));
            onDone(r);
          }}
        />
      )}

      {err && (
        <p role="status" className="text-[var(--danger)]">
          {err}
        </p>
      )}
    </div>
  );
}
