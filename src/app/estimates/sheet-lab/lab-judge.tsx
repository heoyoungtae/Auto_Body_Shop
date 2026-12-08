"use client";
// 판금 사진 판독(시험) 자체 판독 화면(대표 2026-12-08 "외부 API 안쓰고 자체 알고리즘으로", "자 없이도 추정").
// 1 사진에서 기준(자·번호판·휠 등) 양 끝을 누르고 2 손상 양 끝을 누르면 cm 가 나온다.
// 표시(라인 걸림·부식 등)·깊이를 고르면 설정의 규칙(judgeSheet)이 바로 단계·금액을 보인다. 사진은 밖으로 보내지 않는다.
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { judgeSheet, type Measure, measureCm, type Pt, type SheetGrade, tierOf, tierWonText } from "@/modules/repair/sheet-grade-rules";
import { PhotoPick } from "../../photo-pick";
import { shrink } from "../../repairs/photo-slots";
import { CheckGroup, NumberField, SelectField, TextField } from "../../_input";
import { Badge, buttonClass } from "../../_ui";
import { judgeRoAction, judgeUploadAction } from "./actions";

type Pic = { key: string; url: string; blob?: Blob; path?: string };
export type LabCase = { damageId: string; docNo: string; label: string; part: string; photos: string[]; sheetAsked: boolean; ask: string; actualWon: number };

const REF_RULER = "__ruler";
const REF_WHEEL = "__wheel";

export function LabJudge({ grade, parts, max, kase }: { grade: SheetGrade; parts: { value: string; label: string }[]; max: number; kase?: LabCase }) {
  const router = useRouter();
  const [pics, setPics] = useState<Pic[]>(() => (kase ? kase.photos.map((p) => ({ key: p, url: `/api/files/${p}`, path: p })) : []));
  const [sel, setSel] = useState(0);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [ruler, setRuler] = useState<Pt[]>([]);
  const [dmg, setDmg] = useState<Pt[]>([]);
  const [ref, setRef] = useState(grade.refs[0]?.name ?? REF_RULER);
  const [refLen, setRefLen] = useState<number | null>(null);
  const [vals, setVals] = useState<{ part: string; marks: string[]; depth: number | null; sizeCm: number | null; agreeWon: number | null; asked: boolean }>({ part: kase?.part ?? "", marks: [], depth: null, sizeCm: null, agreeWon: null, asked: kase ? kase.sheetAsked : true });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const rulerCm = ref === REF_RULER ? refLen : ref === REF_WHEEL ? (refLen != null ? Math.round(refLen * 2.54 * 10) / 10 : null) : (grade.refs.find((r) => r.name === ref)?.cm ?? null);
  const rulerName = ref === REF_RULER ? "자" : ref === REF_WHEEL ? `휠 ${refLen ?? "?"}인치` : ref;
  const measure: Measure | null = size ? { w: size.w, h: size.h, ruler: ruler.length === 2 ? [ruler[0], ruler[1]] : null, rulerCm, rulerName, dmg: dmg.length === 2 ? [dmg[0], dmg[1]] : null } : null;
  const measured = measureCm(measure);
  const sizeCm = measured ?? vals.sizeCm;
  const result = judgeSheet(grade, { part: vals.part || null, sizeCm, depthMm: vals.depth, marks: vals.marks, agreeWon: vals.agreeWon, sheetAsked: vals.asked });
  const tier = tierOf(grade, result.tier)!;
  const step = ruler.length < 2 ? "ruler" : dmg.length < 2 ? "dmg" : "done";

  const read = () =>
    setTimeout(() => {
      const f = formRef.current;
      if (!f) return;
      const fd = new FormData(f);
      const n = (k: string) => {
        const v = String(fd.get(k) ?? "").replace(/[,\s]/g, "");
        return v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
      };
      setVals({ part: kase?.part ?? String(fd.get("part") ?? ""), marks: fd.getAll("marks").map(String), depth: n("depthMm"), sizeCm: n("sizeCm"), agreeWon: n("agreeWon"), asked: kase ? kase.sheetAsked : fd.getAll("asked").includes("1") });
      setRef(String(fd.get("ref") ?? ref));
      setRefLen(n("refLen"));
    }, 0);

  const resetPts = () => {
    setRuler([]);
    setDmg([]);
  };
  const pick = (i: number) => {
    setSel(i);
    setSize(null);
    resetPts();
  };
  const add = async (files: File[]) => {
    setError(null);
    setBusy("사진 줄이는 중…");
    try {
      const next: Pic[] = [];
      for (const f of files) {
        const { blob } = await shrink(f);
        const url = URL.createObjectURL(blob);
        next.push({ key: url, url, blob });
      }
      setPics((p) => [...p, ...next].slice(0, max));
    } catch {
      setError("사진을 읽지 못했습니다");
    } finally {
      setBusy(null);
    }
  };
  const tap = (e: React.MouseEvent<HTMLImageElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const p = { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
    if (ruler.length < 2) setRuler((x) => [...x, p]);
    else if (dmg.length < 2) setDmg((x) => [...x, p]);
  };

  const send = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!kase && !pics.length) {
      setError("사진을 한 장 이상 찍거나 골라 주세요");
      return;
    }
    setError(null);
    setBusy("기록하는 중…");
    const fd = new FormData(e.currentTarget);
    if (measured != null && measure) fd.set("measure", JSON.stringify(measure));
    fd.set("measureIndex", String(sel));
    if (kase) {
      fd.set("damageId", kase.damageId);
      fd.set("measurePhoto", pics[sel]?.path ?? "");
    } else for (const p of pics) if (p.blob) fd.append("file", p.blob, `photo.${p.blob.type === "image/webp" ? "webp" : "jpg"}`);
    try {
      const r = await (kase ? judgeRoAction(fd) : judgeUploadAction(fd));
      if (!r.ok) throw new Error(r.error);
      if (!kase) {
        for (const p of pics) if (p.blob) URL.revokeObjectURL(p.url);
        setPics([]);
      }
      resetPts();
      router.push(kase ? "/estimates/sheet-lab?done=1" : "/estimates/sheet-lab");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "기록하지 못했습니다");
    } finally {
      setBusy(null);
    }
  };

  const cur = pics[sel];
  const line = (a: Pt[], color: string) =>
    a.length ? (
      <>
        {a.map((p, i) => (
          <circle key={i} cx={p.x * 100} cy={p.y * 100} r={1.2} fill={color} stroke="#fff" strokeWidth={0.3} />
        ))}
        {a.length === 2 && <line x1={a[0].x * 100} y1={a[0].y * 100} x2={a[1].x * 100} y2={a[1].y * 100} stroke={color} strokeWidth={0.6} />}
      </>
    ) : null;
  const heavyMarks = tierOf(grade, "heavy")?.marks ?? [];
  const agreeMarks = tierOf(grade, "agree")?.marks ?? [];

  return (
    <form ref={formRef} onSubmit={send} onChange={read} onInput={read} className="space-y-3">
      {error && (
        <p role="alert" className="text-sm font-medium text-[var(--danger)]">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {pics.map((p, i) => (
          <div key={p.key} className="relative">
            <button type="button" onClick={() => pick(i)} className={`block rounded ${i === sel ? "ring-2 ring-[var(--accent)]" : ""}`} aria-label={`사진 ${i + 1} 고르기`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={`사진 ${i + 1}`} className="h-16 w-24 rounded object-cover" />
            </button>
            {!kase && (
              <button
                type="button"
                aria-label="이 사진 빼기"
                onClick={() => {
                  setPics((x) => x.filter((y) => y !== p));
                  pick(0);
                }}
                className="absolute top-0.5 right-0.5 rounded-full bg-black/60 px-1.5 text-xs text-white"
              >
                ×
              </button>
            )}
          </div>
        ))}
        {!kase && pics.length < max && <PhotoPick onFiles={add} multiple look="tile" disabled={!!busy} busyLabel={busy} />}
      </div>

      {cur && (
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <SelectField
              help="sheetLab.ref"
              name="ref"
              defaultValue={ref}
              options={[...grade.refs.map((r) => ({ value: r.name, label: `${r.name} (${r.cm}cm)` })), { value: REF_RULER, label: "자(눈금 길이 넣기)" }, { value: REF_WHEEL, label: "휠 지름(인치 넣기)" }]}
            />
            {(ref === REF_RULER || ref === REF_WHEEL) && <NumberField help={ref === REF_WHEEL ? "sheetLab.wheelInch" : "sheetLab.rulerCm"} name="refLen" unit={ref === REF_WHEEL ? "인치" : "cm"} min={1} max={300} />}
          </div>
          <p className="text-sm">
            {step === "ruler" ? (
              <b>① 사진에서 기준({rulerName})의 양 끝을 누르세요 ({ruler.length}/2)</b>
            ) : step === "dmg" ? (
              <b>② 손상의 가장 긴 곳 양 끝을 누르세요 ({dmg.length}/2)</b>
            ) : (
              <b>
                잰 길이: {measured != null ? `${measured}cm` : "기준 길이를 넣어 주세요"}
              </b>
            )}{" "}
            {(ruler.length > 0 || dmg.length > 0) && (
              <button type="button" className="ml-2 text-[var(--accent)] underline" onClick={resetPts}>
                다시 누르기
              </button>
            )}
          </p>
          <div className="relative inline-block max-w-full">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={cur.url}
              alt="재는 사진"
              onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
              onClick={tap}
              className="block max-h-[70vh] max-w-full cursor-crosshair rounded select-none"
              draggable={false}
            />
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
              {line(ruler, "#0b84c6")}
              {line(dmg, "#d4433b")}
            </svg>
          </div>
          <p className="text-xs text-[var(--muted)]">파란 선 = 기준, 빨간 선 = 손상. 기준이 손상과 같은 면에서 가까울수록 정확합니다.</p>
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        {kase ? (
          <p className="text-sm">
            요청: {kase.ask || "—"} {kase.sheetAsked ? <Badge tone="accent">요청이 판금</Badge> : null}
          </p>
        ) : (
          <>
            <SelectField help="sheetLab.part" name="part" options={parts} placeholder="모름·고르지 않음" />
            <CheckGroup help="sheetLab.asked" name="asked" options={[{ value: "1", label: "요청에 판금으로 되어 있음" }]} defaultChecked={["1"]} />
          </>
        )}
        <NumberField help="sheetLab.depth" name="depthMm" unit="mm" min={0} max={200} />
        {measured == null && <NumberField help="sheetLab.size" name="sizeCm" unit="cm" min={0} max={500} />}
      </div>
      <CheckGroup help="sheetLab.marks" name="marks" label={`${tierOf(grade, "heavy")?.name} 표시`} options={heavyMarks.map((m) => ({ value: m, label: m }))} />
      <CheckGroup help="sheetLab.marks" name="marks" label={`${tierOf(grade, "agree")?.name} 표시`} options={agreeMarks.map((m) => ({ value: m, label: m }))} />
      {result.tier === "agree" && <NumberField help="sheetLab.agreeWon" name="agreeWon" unit="원" min={0} max={5_000_000} />}
      <TextField help="sheetLab.memo" name="memo" />

      <div className="rounded-md border border-[var(--accent)] bg-[var(--accent-soft)] p-3 text-sm" aria-live="polite">
        <p className="flex flex-wrap items-center gap-2">
          판독: <b>{tier.name}</b> <Badge tone="accent">{result.won != null ? `${result.won.toLocaleString("ko-KR")}원` : tierWonText(tier)}</Badge>
          {kase && <span className="text-[var(--muted)]">실제 청구 {kase.actualWon.toLocaleString("ko-KR")}원</span>}
        </p>
        <p className="mt-1">근거: {result.why.join(" · ")}</p>
        {result.need.map((n) => (
          <p key={n} className="mt-1 text-[var(--warn)]">
            확인: {n}
          </p>
        ))}
      </div>
      <button type="submit" disabled={!!busy} className={buttonClass("primary")}>
        {busy ?? "이 판독 기록하기"}
      </button>
    </form>
  );
}
