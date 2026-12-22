"use client";
import { Plate } from "@/app/_plate";
// 작업장 결과보고서 창(대표 2026-12-10): 상품화 앱 결과보고서와 같은 모양.
// 항목마다 부품대기·작업불가·작업완료(다시 누르면 미입력), 사진 줄(연속 찍기·동영상·올리기, 찍는 대로 올라감), 그 아래 특이사항 한 줄.
// 저장 단추는 그냥 '저장'(다시 열어 이어서 넣고 또 저장). 결과를 골랐는데 사진·동영상이 없으면 노란 경고(상품화 완료가 막힘).
// 창은 × 또는 창 밖을 누르면 닫힘(대표 2026-12-10). 사진은 닫아도 이미 올라가 있다.
// 이름(대표 2026-12-11): 테크베이 차 = 결과 보고서 + '상품화 완료', 일반 차 = 수리 보고서 + '최종 검사'. 두 단추 모두 최종 검사자를 골라 합격 기록을 남긴다(작업 공정 화면에서만).
import { isStage, STAGES, type Stage } from "@/modules/repair/photo-stage";
import { mayDropMedia, shortModel, mayCompleteSp } from "@/modules/repair/tablet-rules";
import { useCallback, useEffect, useRef, useState } from "react";
import { useBackClose } from "@/app/_back-close";
import type { WorkReportItem } from "@/db/schema";
import type { WorkReportView } from "@/modules/repair/work-report";
import { itemWarn, lateMemoSplit, MAX_VIDEO_BYTES, REPORT_RESULTS, reportCounts, type ReportEdit } from "@/modules/repair/work-report-rules";
import { shrink } from "../../repairs/photo-slots";
import { tiltAngle, uprightTurn } from "@/modules/platform/upright";
import type { PlateGroup } from "@/modules/repair/plate-check";
import { MiniSelect } from "../../_input";
import { PhotoViewer } from "../../_photo-viewer";
import { AccRow } from "./acc-row";
import { ACC_LABEL, accLabel, accSame, type AccMark } from "@/modules/repair/accident-repairs";

/** 교환/판금 한 줄: '조수석 뒤 도어 교환, 앞 범퍼 교환', 없으면 '체크 없음' */
const accMarksText = (l: readonly AccMark[]) => (l.length ? l.map((m) => `${accLabel(m.part)} ${ACC_LABEL[m.repair]}`).join(", ") : "체크 없음");
import { plateResolveAction, reportCompleteAction, reportCompleteCheckAction, reportLoadAction, reportMediaAction, reportMediaRemoveAction, reportQcAction, reportQcInfoAction, reportRetryAction, reportSaveAction, reportSyncAction, type QcInfo } from "./actions";
import { josa } from "@/modules/platform/josa";

const fileUrl = (p: string) => `/api/files/${p}`;

/** 사진 딱지(대표 2026-12-14 "사진/동영상 썸네일 위에 공정 배지"): 공정마다 색, 휴대폰 작은 칸은 짧은 이름 */
const TAG_TONE: Record<Stage, string> = { intake: "#475569", close: "#475569", detach: "#7c3aed", parts: "#475569", sheet: "#c2410c", putty: "#a16207", paint: "#1d4ed8", assemble: "#15803d", work: "#475569", inspect: "#0f766e" };
/** 딱지 이름 = 작업 보드 열 제목과 같은 공정명(대표 2026-12-14 "진단, 공정명으로"), 휴대폰 작은 칸은 더 짧게 */
const TAG_NAME: Partial<Record<Stage, string>> = { paint: "도장" };
const TAG_SHORT: Partial<Record<Stage, string>> = { paint: "도장", inspect: "검사", work: "작업" };
export type PhotoTag = { stage: Stage; sure: boolean };
/** 확실한 공정(찍는 순간 하던 공정·직원이 고침·그 공정 칸에서 올림) = 색 바탕, 찍은 시각으로 맞춘 공정 = 검은 바탕 점선 테두리 */
function TagBadge({ tag, small }: { tag: PhotoTag; small?: boolean }) {
  const tone = TAG_TONE[tag.stage];
  const label = small ? (TAG_SHORT[tag.stage] ?? STAGES[tag.stage]) : (TAG_NAME[tag.stage] ?? STAGES[tag.stage]);
  return (
    <span
      className={`absolute left-1 top-1 rounded font-bold leading-[15px] text-white ${small ? "px-[3px] text-[10px]" : "px-1 text-[11px]"}`}
      style={tag.sure ? { background: tone } : { background: "rgba(0,0,0,.72)", outline: `1.5px dashed ${tone === "#475569" ? "#cbd5e1" : tone}`, outlineOffset: -1.5 }}
      title={tag.sure ? `${label}(찍을 때 하던 공정)` : `${label}(찍은 시각으로 맞춘 공정)`}
    >
      {label}
    </span>
  );
}
type Draft = Record<string, { result: string; memo: string }>;

/** board = 사무실 작업 보드에서 엶(로그인한 본인 이름으로 저장, 모양은 태블릿과 같음) */
export function ReportWindow({ roId, plate, phone = false, board = false, onClose }: { roId: string; plate: string; phone?: boolean; board?: boolean; onClose: () => void }) {
  const mode = board ? ("board" as const) : phone;
  const [rep, setRep] = useState<WorkReportView | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [me, setMe] = useState<{ id: string; roles: string[] } | null>(null);
  // 사진 빼기 전 확인 창(대표 2026-12-11 "삭제 관련 행위는 반드시 확인창")
  const [dropAsk, setDropAsk] = useState<{ key: string; path: string; far: boolean } | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [orig, setOrig] = useState<Draft>({});
  // 교환/판금(대표 2026-12-14): 창에서 고친 값(처음 = 저장값·상품화 값·진단에서 채운 값)
  const [acc, setAcc] = useState<AccMark[] | null>(null);
  /** 교환/판금 그림을 사람이 직접 눌렀나(미리 채운 값은 '바꾼 것'이 아님, 대표 2026-12-14 "건드리지 않고 열었다 닫는데 확인 창") */
  const [accTouched, setAccTouched] = useState(false);
  const origRef = useRef<Draft>({});
  useEffect(() => {
    origRef.current = orig;
  }, [orig]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const [cam, setCam] = useState<string | null>(null);
  const [big, setBig] = useState<{ key: string; i: number } | null>(null);
  // 사진 메뉴(대표 2026-12-15): 썸네일을 길게 누르면 저장·빼기(빼기는 권한 있는 사람만, 누르면 확인 창 한 번 더)
  const [menu, setMenu] = useState<{ key: string; i: number } | null>(null);
  // 고른 결과·특이사항을 저장하지 않고 닫으려 하면 '저장할까요?'(대표 2026-12-11)
  const [ask, setAsk] = useState(false);
  const dirtyRef = useRef(false);
  const close = useCallback(() => (dirtyRef.current ? setAsk(true) : onClose()), [onClose]);
  // 상품화 완료 창(작업 보드·태블릿·휴대폰, 대표 2026-12-11·12-12): 검사 결과·'결과보고서 검토 완료' 체크·보내는 중
  const [doneAsk, setDoneAsk] = useState(false);
  const [chk, setChk] = useState<{ blockers: string[]; warns: string[]; finish: string[] } | null>(null);
  const [chkErr, setChkErr] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [sending, setSending] = useState(false);
  // 최종 검사자(대표 2026-12-11): 상품화 완료 창·최종 검사 창에서 고름. 처음 값 = 누르는 사람
  const [qc, setQc] = useState<QcInfo | null>(null);
  const [inspector, setInspector] = useState("");
  const [qcAsk, setQcAsk] = useState(false);
  const [qcErr, setQcErr] = useState<string | null>(null);
  // 다른 차 사진 찾기(대표 2026-12-13): 확인 안 된 의심 묶음·확인 창·방금 올린 사진(모아서 한 번에 판독)
  const [plates, setPlates] = useState<PlateGroup[]>([]);
  const [plateAsk, setPlateAsk] = useState(false);
  const [plateBusy, setPlateBusy] = useState(false);
  const [plateErr, setPlateErr] = useState<string | null>(null);
  const [plateTo, setPlateTo] = useState<Record<string, string>>({});
  const fresh = useRef<string[]>([]);
  const freshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(0);
  // 휴대폰 뒤로 단추: 맨 위 창부터 닫는다(크게 보기·카메라·묻는 창 → 결과보고서)
  useBackClose(true, close);
  useBackClose(ask, () => setAsk(false));
  useBackClose(doneAsk, () => !sending && setDoneAsk(false));
  useBackClose(qcAsk, () => !sending && setQcAsk(false));
  useBackClose(!!dropAsk, () => setDropAsk(null));
  useBackClose(plateAsk, () => !plateBusy && setPlateAsk(false));
  useBackClose(!!big, () => setBig(null));
  useBackClose(!!menu, () => setMenu(null));
  useBackClose(!!cam, () => setCam(null));
  const loadQc = async () => {
    setQc(null);
    setQcErr(null);
    const r = await reportQcInfoAction(roId, mode);
    if (!r.ok) return setQcErr(r.error);
    setQc(r.info);
    setInspector(r.info.pending?.inspector ?? (r.info.choices.some((c) => c.id === r.info.me) ? r.info.me : (r.info.choices[0]?.id ?? "")));
  };

  const load = useCallback(async () => {
    const r = await reportLoadAction(roId, mode);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    setRep(r.report);
    setNames(r.names);
    setMe(r.me);
    const d = Object.fromEntries(r.report.items.map((i) => [i.key, { result: i.result, memo: i.memo }]));
    setDraft(d);
    setOrig(d);
    setAcc(r.report.acc ? r.report.acc.list : null);
    setAccTouched(false);
  }, [roId, mode]);
  /** 상품화 앱과 맞춘 뒤 다시 읽기: 사진·동영상만 새로 받고, 그사이 고르거나 적은 결과·특이사항은 그대로 둔다 */
  const reloadKeep = async () => {
    const r = await reportLoadAction(roId, mode);
    if (!r.ok) return;
    setRep(r.report);
    setNames(r.names);
    const fresh = Object.fromEntries(r.report.items.map((i) => [i.key, { result: i.result, memo: i.memo }]));
    const o = origRef.current;
    setDraft((d) => Object.fromEntries(Object.entries(fresh).map(([k, v]) => [k, d[k] && (d[k].result !== o[k]?.result || d[k].memo !== o[k]?.memo) ? d[k] : v])));
    setOrig(fresh);
  };
  useEffect(() => {
    // 저장본으로 먼저 열고, 그 차 한 대만 상품화 앱과 바로 맞춘 뒤 바뀐 게 있으면 다시 읽는다(대표 2026-12-11).
    // 다시 읽을 때 적던 결과·특이사항은 그대로 둔다(아래 reloadKeep)
    void load().then(async () => {
      void plateFetch([]);
      const s = await reportSyncAction(roId, mode);
      if (s.ok && s.changed) await reloadKeep();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && !cam && !big && !menu && !doneAsk && close();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [close, cam, big, menu, doneAsk]);

  /**
   * 다른 차 사진 찾기: 올린 사진을 모아 따로 판독(작업을 기다리게 하지 않음). 서버 액션이 아니라 따로 여는 요청이라 저장·올리기와 겹쳐도 막지 않는다.
   * 새 의심이 나오면 바로 확인 창(대표 2026-12-13 "바로 확인 창을 열고 확인받고 진행")
   */
  const plateFetch = async (paths: string[]) => {
    try {
      const res = await fetch("/api/plate-check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ roId, paths }) });
      const r = (await res.json()) as { ok: boolean; groups?: PlateGroup[] };
      if (!r.ok || !r.groups) return;
      setPlates(r.groups);
      if (paths.length && r.groups.some((g) => g.paths.some((p) => paths.includes(p)))) setPlateAsk(true);
    } catch {
      // 판독이 안 돼도 작업은 그대로
    }
  };
  const queuePlate = (path: string) => {
    fresh.current.push(path);
    if (freshTimer.current) clearTimeout(freshTimer.current);
    // 연속으로 찍는 동안은 기다렸다가, 올리기가 다 끝나고 2초 뒤 한 번에
    const fire = () => {
      if (inFlight.current > 0) return void (freshTimer.current = setTimeout(fire, 1500));
      const paths = fresh.current.splice(0);
      if (paths.length) void plateFetch(paths);
    };
    freshTimer.current = setTimeout(fire, 2000);
  };
  const resolvePlates = async (g: PlateGroup, action: "ok" | "move" | "drop") => {
    setPlateBusy(true);
    setPlateErr(null);
    const to = action === "move" ? (plateTo[g.roId] ?? g.targetItems[0]?.key ?? "") : "";
    const r = await plateResolveAction(roId, g.paths, action, action === "move" ? g.roId : "", to, mode);
    setPlateBusy(false);
    if (!r.ok) return setPlateErr(r.error);
    setPlates(r.groups);
    if (!r.groups.length) setPlateAsk(false);
    setMsg({ ok: true, text: action === "ok" ? `사진 ${g.paths.length}장을 이 차 사진으로 두었습니다` : action === "move" ? `사진 ${g.paths.length}장을 ${g.plate} 결과보고서로 옮겼습니다` : `사진 ${g.paths.length}장을 뺐습니다` });
    if (action !== "ok") await reloadKeep();
  };

  // 사진·동영상 하나씩 올림(찍는 대로). 올라가면 그 항목 사진 줄에 바로 붙인다. how = 앱 카메라(camera)·갤러리(gallery)
  const upload = async (key: string, files: File[], how: "camera" | "gallery") => {
    inFlight.current++;
    try {
      await uploadAll(key, files, how);
    } finally {
      inFlight.current--;
    }
  };
  const uploadAll = async (key: string, files: File[], how: "camera" | "gallery") => {
    for (const f of files) {
      setBusy((b) => ({ ...b, [key]: (b[key] ?? 0) + 1 }));
      try {
        const video = f.type.startsWith("video/");
        if (video && f.size > MAX_VIDEO_BYTES) throw new Error("동영상이 너무 깁니다(28MB까지, 30초 안쪽으로 찍어 주세요)");
        const body = video ? f : (await shrink(f)).blob;
        const fd = new FormData();
        fd.set("roId", roId);
        if (board) fd.set("phone", "board");
        else if (phone) fd.set("phone", "1");
        fd.set("key", key);
        // 창에서 고른 결과(아직 저장 전이어도): 결과 고른 뒤에만 사진(대표 2026-12-13), 서버가 결과도 같이 저장
        fd.set("result", draft[key]?.result ?? rep?.items.find((i) => i.key === key)?.result ?? "");
        fd.set("takenAt", String(f.lastModified || Date.now()));
        fd.set("how", how);
        // 줄이면 사진 속 찍은 시각이 지워지므로 원본 앞머리(128KB)를 함께 보낸다(대표 2026-12-13 "갤러리 사진도 찍은 때로")
        if (!video) fd.set("head", f.slice(0, 128 * 1024), "head.bin");
        fd.set("file", body, video ? "video.mp4" : "photo.webp");
        const r = await reportMediaAction(fd);
        if (!r.ok) throw new Error(r.error);
        if (r.kind === "photo") queuePlate(r.path);
        setRep((cur) => (cur ? { ...cur, items: cur.items.map((i) => (i.key === key ? { ...i, media: [...i.media, { path: r.path, kind: r.kind, at: new Date().toISOString(), by: "" }] } : i)) } : cur));
      } catch (e) {
        setMsg({ ok: false, text: e instanceof Error ? e.message : "올리지 못했습니다" });
      } finally {
        setBusy((b) => ({ ...b, [key]: (b[key] ?? 1) - 1 }));
      }
    }
  };

  const retry = async () => {
    const r = await reportRetryAction(roId, mode);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    setMsg({ ok: true, text: "다시 보낼 차례에 올렸습니다(1분 안에 상품화 앱으로)" });
    setRep((cur) => (cur ? { ...cur, spState: "queued", spNote: null } : cur));
  };
  const canDrop = (m: { by?: string; src?: string }) => !!rep && !rep.locked && !!me && mayDropMedia(rep.mediaDrop, me, m);
  const remove = async (key: string, path: string) => {
    const r = await reportMediaRemoveAction(roId, key, path, mode);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    setBig(null);
    setRep((cur) => (cur ? { ...cur, items: cur.items.map((i) => (i.key === key ? { ...i, media: i.media.filter((m) => m.path !== path) } : i)) } : cur));
  };

  const openComplete = async () => {
    setDoneAsk(true);
    setChk(null);
    setChkErr(null);
    setReviewed(false);
    void loadQc();
    const r = await reportCompleteCheckAction(roId, mode);
    if (!r.ok) return setChkErr(r.error);
    setChk(r.check);
  };
  const sendComplete = async () => {
    setSending(true);
    const r = await reportCompleteAction(roId, qc && !qc.insurance && !qc.passed ? inspector : "", mode, !!chk?.finish.length);
    setSending(false);
    if (!r.ok) return setChkErr(r.error);
    setDoneAsk(false);
    setMsg({ ok: true, text: `${r.finished.length ? `${r.finished.join("·")} 대신 끝냄 · ` : ""}${r.sent ? "상품화 앱에 상품화 완료를 보냈습니다. 이제 결과 보고서는 고칠 수 없습니다" : "상품화 앱에서 이미 상품화 완료였습니다"}${r.qc ? ` · ${r.qc}` : ""}` });
    await load();
  };

  const openQc = () => {
    setQcAsk(true);
    setReviewed(false);
    void loadQc();
  };
  const sendQc = async () => {
    setSending(true);
    const r = await reportQcAction(roId, inspector);
    setSending(false);
    if (!r.ok) return setQcErr(r.error);
    setQcAsk(false);
    setMsg({ ok: true, text: r.result === "passed" ? "최종 검사 합격으로 적었습니다(출고 대기)" : "작업 칸이 다 끝나면 이 검사자로 최종 검사 합격을 적습니다" });
  };

  const save = async (thenClose = false) => {
    if (!rep) return;
    setSaving(true);
    const edits: ReportEdit[] = rep.items
      .filter((i) => draft[i.key] && (draft[i.key].result !== orig[i.key]?.result || draft[i.key].memo !== orig[i.key]?.memo))
      .map((i) => ({ key: i.key, result: draft[i.key].result, memo: draft[i.key].memo, orig: orig[i.key] ?? { result: "", memo: "" } }));
    const r = await reportSaveAction(roId, edits, mode, accSend ? acc : null);
    setSaving(false);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    if (thenClose) {
      dirtyRef.current = false;
      return onClose();
    }
    setMsg({ ok: true, text: r.msg });
    await load();
  };

  const items = rep?.items.map((i) => ({ ...i, result: draft[i.key]?.result ?? i.result, memo: draft[i.key]?.memo ?? i.memo })) ?? [];
  const suspect = new Set(plates.flatMap((g) => g.paths));
  const n = reportCounts(items);
  // 이미 상품화 완료된 차: 사진 규칙은 상품화 앱이 이미 확인했다 → '사진 없음'·'막힙니다'를 띄우지 않는다(대표 2026-12-16)
  if (rep?.spDone) n.warn = 0;
  // 교환/판금: 진단에서 채운 값이 상품화 앱과 다르면 저장해야 우리 값이 되어 간다(작업자 확인). 저장한 값과 다르면 고친 것. 잠긴 창은 아님
  // 교환/판금: 사람이 눌러 연 때 값과 달라졌을 때만 '바꾼 것'(닫을 때 확인 창·상품화 완료 막기). 진단에서 미리 채운 값이
  // 상품화 앱과 다르면 다른 것을 저장할 때 함께 보낸다(상품화 앱과 같으면 안 보냄)
  const accDirty = !!rep?.acc && !!acc && !rep.locked && accTouched && !accSame(acc, rep.acc.list);
  const accSend = accDirty || (!!rep?.acc && !!acc && !rep.locked && rep.acc.from === "suggest" && !accSame(acc, rep.acc.sp));
  const itemsDirty = rep ? rep.items.some((i) => draft[i.key] && (draft[i.key].result !== orig[i.key]?.result || draft[i.key].memo !== orig[i.key]?.memo)) : false;
  // 진단에서 미리 채운 값이 아직 상품화 앱에 없으면 닫을 때 그대로 묻되 왜 묻는지 적는다(대표 2026-12-14 "확인 창은 그대로, 설명이 충분해야")
  const dirty = itemsDirty || accSend;
  dirtyRef.current = dirty;
  const uploading = Object.values(busy).some((v) => v > 0);
  const bigItem = big ? items.find((i) => i.key === big.key) : null;
  const bigMedia = bigItem?.media[big!.i];
  const menuItem = menu ? items.find((i) => i.key === menu.key) : null;
  const menuMedia = menuItem?.media[menu!.i];

  const photo = rep ? !rep.techbay : false;
  /** 상품화 완료 단추: 테크베이 차, 설정에 체크된 사람(태블릿 = 이름 고른 사람, 휴대폰·작업 보드 = 로그인 본인), 아직 상품화 완료 전. 대표 2026-12-12 태블릿·휴대폰에도 */
  const canComplete = !!rep && rep.techbay && !rep.spDone && !!me && mayCompleteSp(rep, me);
  /** 최종 검사 단추: 작업 공정 화면에서 연 일반 차, 최종 검사 권한(품질·공장장·대표) 또는 '상품화 완료 누르기'에 든 사람(대표 2026-12-12) */
  const canQc = board && !!rep && !rep.techbay && !!me && (me.roles.some((r) => r === "quality" || r === "plant_manager" || r === "owner") || mayCompleteSp(rep, me));
  const nPhoto = items.reduce((k, i) => k + i.media.filter((m) => m.kind === "photo").length, 0);
  const nVideo = n.media - nPhoto;
  const saver = rep?.updatedBy ? names[rep.updatedBy] : null;
  const savedAt = rep?.updatedAt ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(rep.updatedAt)) : null;
  /** 사진 딱지: 서버가 수리 사진 기록과 같은 계산으로 정한 공정. 없으면(방금 올린 사진) 찍는 순간 공정, 그것도 없으면 딱지 없음 */
  const tagOf = (m: { path: string; stage?: string | null; takenAt?: string | null; at?: string }): PhotoTag | null => {
    const t = rep?.tags[m.path];
    if (t && t.how !== "none") return { stage: t.stage, sure: t.how !== "time" };
    if (m.stage && isStage(m.stage)) return { stage: m.stage, sure: true };
    // 수리 사진 기록에 없는 사진(일반 차 결과보고서): 찍은 시각에 시작해 있던 마지막 공정, 첫 공정 전이면 진단
    const at = m.takenAt ?? m.at;
    if (!rep || !at || !rep.stages.length) return null;
    let stage: Stage = "close";
    for (const x of rep.stages) if (x.at <= at) stage = x.stage;
    return { stage, sure: false };
  };

  return (
    <div className={`fixed inset-0 z-[90] flex items-center justify-center ${phone ? "bg-[var(--bg)]" : "bg-black/70 p-4"}`} onClick={close}>
      <div className={phone ? "flex size-full flex-col bg-[var(--bg)]" : "flex max-h-full w-full max-w-[980px] flex-col rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] px-5 py-4"} style={{ rowGap: 0 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`${plate} ${photo ? "수리 보고서" : "결과 보고서"}`}>
        {/* 휴대폰 머리(시안 5번): ‹ 결과보고서 차량번호 */}
        {phone && (
          <div className="flex h-11 shrink-0 items-center gap-2 border-b border-[var(--line)] px-3.5" style={{ background: "#0b0d10" }}>
            <button type="button" onClick={close} className="text-[22px] leading-none" aria-label="뒤로">
              ‹
            </button>
            <b className="shrink-0 text-base">{photo ? "수리 보고서" : "결과 보고서"}</b>
            <span className="min-w-0 truncate text-xs text-[var(--muted)]">
              <Plate v={plate} />
              {rep?.model ? ` ${shortModel(rep.model)}` : ""}
            </span>
            <span className="flex-1" />
            {photo ? (
              <span className="shrink-0 rounded-full border border-[var(--line-strong)] px-2 py-0.5 text-xs text-[var(--muted)]">
                사진 {nPhoto} · 동영상 {nVideo}
              </span>
            ) : (
              n.warn > 0 && (
                <span className="shrink-0 rounded-full border border-[var(--warn)] px-2 py-0.5 text-xs" style={{ color: "var(--warn)" }}>
                  사진 없음 {n.warn}
                </span>
              )
            )}
          </div>
        )}
        {/* 머리(시안 3번·7번) */}
        <div className={phone ? "hidden" : "mb-3 flex items-center gap-3"}>
          <b className="text-[22px] font-extrabold">
            {photo ? "수리 보고서" : "결과 보고서"} · <Plate v={plate} />
            {rep?.model ? ` ${rep.model}` : ""}
          </b>
          {photo ? (
            <Badge>
              사진 {nPhoto} · 동영상 {nVideo}
            </Badge>
          ) : (
            <>
              {n.pending > 0 && <Badge tone="var(--warn)">부품대기 {n.pending}</Badge>}
              {n.fail > 0 && <Badge tone="var(--danger)">작업불가 {n.fail}</Badge>}
              {n.done > 0 && <Badge tone="var(--ok)">작업완료 {n.done}</Badge>}
              {n.warn > 0 && <Badge tone="var(--warn)">사진 없음 {n.warn}</Badge>}
            </>
          )}
          <span className="flex-1" />
          <button type="button" onClick={close} className="grid size-11 place-items-center rounded-[10px] border border-[var(--line)] bg-[var(--surface-2)] text-[22px]" aria-label="닫기">
            ×
          </button>
        </div>
        {msg && <p className={`${phone ? "mx-2.5 mt-2" : ""} mb-2 rounded-lg border px-3 py-1.5 text-sm ${msg.ok ? "border-[var(--ok)]" : "border-[var(--danger)] text-[var(--danger)]"}`}>{msg.text}</p>}
        {rep?.spOn && rep.spState === "failed" && !rep.locked && (
          <div className={`${phone ? "mx-2.5 mt-2" : ""} mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--danger)] px-3 py-1.5 text-sm`}>
            <span className="min-w-0 flex-1 text-[var(--danger)]">상품화 앱 보내기 멈춤: {rep.spNote ?? "까닭 모름"}</span>
            <button type="button" onClick={() => void retry()} className="min-h-10 shrink-0 rounded-lg border border-[var(--line-strong)] px-3 font-bold">
              다시 보내기
            </button>
          </div>
        )}
        {rep?.locked && <p className={`${phone ? "mx-2.5 mt-2" : ""} mb-2 rounded-lg border border-[var(--line-strong)] px-3 py-1.5 text-sm`}>🔒 {rep.locked}</p>}
        {plates.length > 0 && !rep?.locked && (
          <div className={`${phone ? "mx-2.5 mt-2" : ""} mb-2 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-1.5 text-sm`} style={{ borderColor: "var(--warn)" }}>
            <span className="min-w-0 flex-1" style={{ color: "var(--warn)" }}>
              ⚠ 다른 차 사진 같은 것 {suspect.size}장({plates.map((g) => g.plate).join("·")})
            </span>
            <button type="button" onClick={() => setPlateAsk(true)} className="min-h-10 shrink-0 rounded-lg border border-[var(--line-strong)] px-3 font-bold">
              확인
            </button>
          </div>
        )}
        <div className={`min-h-0 flex-1 overflow-y-auto ${phone ? "space-y-2.5 p-2.5 pb-24" : "space-y-3"}`}>
          {!rep && !msg && <p className="py-8 text-center text-[var(--muted)]">불러오는 중…</p>}
          {rep && !items.length && <p className="py-8 text-center text-[var(--muted)]">{rep.techbay ? "확인한 요청 줄이 없습니다(상품화 접수 화면에서 요청 줄을 확인하세요)" : "진단 부위가 없습니다(수리 건에서 진단을 먼저 하세요)"}</p>}
          {items.map((it) => (
            <Item
              key={it.key}
              it={it}
              photo={photo}
              small={phone}
              progress={rep?.progress[it.key]}
              busy={busy[it.key] ?? 0}
              names={names}
              locked={!!rep?.locked}
              spDone={!!rep?.spDone}
              needResult={!!rep?.needResult && !photo}
              onNeedResult={() => setMsg({ ok: false, text: `${it.no ? `요${it.no} ` : ""}결과(부품대기·작업불가·작업완료)를 먼저 고르세요` })}
              tagOf={tagOf}
              onResult={(v) => {
                // 사진·동영상이 있는 항목은 결과를 비우지 못함(대표 2026-12-16): 같은 단추를 다시 눌러도 그대로, 다른 결과로 바꾸기만
                if (!!rep?.needResult && !photo && it.media.length > 0 && draft[it.key]?.result === v) {
                  setMsg({ ok: false, text: `${it.no ? `요${it.no} ` : ""}사진·동영상이 있어 결과를 비울 수 없습니다(다른 결과로 바꾸세요)` });
                  return;
                }
                setDraft((d) => ({ ...d, [it.key]: { ...(d[it.key] ?? { memo: it.memo, result: "" }), result: d[it.key]?.result === v ? "" : v } }));
              }}
              onMemo={(v) => setDraft((d) => ({ ...d, [it.key]: { ...(d[it.key] ?? { result: it.result, memo: "" }), memo: v } }))}
              onCam={() => {
                askTilt();
                setCam(it.key);
              }}
              onFiles={(f) => void upload(it.key, f, "gallery")}
              suspect={suspect}
              onOpen={(i) => setBig({ key: it.key, i })}
              onMenu={(i) => setMenu({ key: it.key, i })}
              onDropAsk={(m) => setDropAsk({ key: it.key, path: m.path, far: m.spId !== undefined })}
              canDrop={canDrop}
            />
          ))}
          {rep?.acc && acc && !photo && <AccRow list={acc} from={rep.acc.from} suggested={rep.acc.suggested} sp={rep.acc.sp} body={rep.acc.body} color={rep.acc.color} done={rep.spDone} off={rep.acc.off} locked={!!rep.locked || rep.acc.off} small={phone} onChange={(l) => (setAcc(l), setAccTouched(true))} />}
        </div>
        {/* 휴대폰: 아래에 저장 단추(시안 5번), 누를 수 있는 사람이면 왼쪽에 '상품화 완료'(대표 2026-12-12) */}
        {phone && (
          <div className="absolute inset-x-2.5 bottom-3 flex gap-2">
            {canComplete && (
              <button
                type="button"
                disabled={saving || dirty || uploading}
                onClick={() => void openComplete()}
                title={dirty ? "저장 안 한 결과·특이사항·교환/판금을 먼저 저장하세요" : uploading ? "사진 올리기가 끝난 뒤 누르세요" : "상품화 앱에 상품화 완료를 보냅니다(누르기 전 검사·확인)"}
                className="h-14 shrink-0 rounded-xl border-2 bg-[var(--bg)] px-4 text-base font-bold shadow-lg disabled:opacity-50"
                style={{ borderColor: "var(--ok)", color: "var(--ok)" }}
              >
                상품화 완료
              </button>
            )}
            <button type="button" disabled={!rep || saving || !dirty} onClick={() => void save()} className="h-14 min-w-0 flex-1 rounded-xl bg-[var(--accent)] text-lg font-bold text-[var(--accent-fg)] shadow-lg disabled:border disabled:border-[var(--line)] disabled:bg-[var(--surface-2)] disabled:text-[var(--muted)]">
              {saving ? "저장 중…" : uploading ? "사진 올리는 중…" : "저장"}
            </button>
          </div>
        )}
        {/* 아래 줄: 마지막 저장 · 저장 */}
        <div className={phone ? "hidden" : "mt-3 flex items-center gap-3"}>
          <span className="text-sm leading-[1.4] text-[var(--muted)]">
            {savedAt ? `마지막 저장 ${savedAt}${saver ? ` (${saver})` : ""}` : "아직 저장 안 함"} · {photo ? "다시 열어 이어서 찍고 또 저장" : "저장한 뒤에도 다시 열어 사진·동영상·내용을 이어서 넣고 또 저장"}
            <br />
            {uploading
              ? "사진 올리는 중…"
              : photo
                ? "찍는 즉시 우리 서버에 올라감 · 다른 앱으로 보내지 않음"
                : rep?.spOn
                  ? rep.spState === "failed"
                    ? "상품화 앱 보내기 멈춤(위 '다시 보내기')"
                    : rep.spState === "late"
                      ? "상품화 앱에서 먼저 상품화 완료되어 그 뒤 저장한 것은 못 감('미전송' 표시)"
                      : rep.spState === "sent"
                      ? `상품화 앱에 보냄${rep.spNote && /짝 못 찾은|그쪽 값 유지/.test(rep.spNote) ? ` (${rep.spNote.split(" · ").filter((x) => /짝 못 찾은|그쪽 값 유지/.test(x)).join(" · ")})` : ""}`
                      : "찍는 즉시 우리 서버에 올라감 → 저장 때 상품화 앱 결과보고서로"
                  : "찍는 즉시 우리 서버에 올라감(상품화 앱 보내기는 설정에서 켬)"}
          </span>
          <span className="flex-1" />
          {canComplete && (
            <button
              type="button"
              disabled={saving || dirty || uploading}
              onClick={() => void openComplete()}
              title={dirty ? "저장 안 한 결과·특이사항·교환/판금을 먼저 저장하세요" : uploading ? "사진 올리기가 끝난 뒤 누르세요" : "상품화 앱에 상품화 완료를 보냅니다(누르기 전 검사·확인)"}
              className="h-[60px] shrink-0 rounded-xl border-2 px-5 text-lg font-bold disabled:opacity-50"
              style={{ borderColor: "var(--ok)", color: "var(--ok)" }}
            >
              상품화 완료
            </button>
          )}
          {canQc && (
            <button
              type="button"
              disabled={saving || dirty || uploading}
              onClick={openQc}
              title={dirty ? "적은 메모를 먼저 저장하세요" : "최종 검사자를 골라 합격으로 적습니다(보험 차는 정식 검사 화면)"}
              className="h-[60px] shrink-0 rounded-xl border-2 px-5 text-lg font-bold disabled:opacity-50"
              style={{ borderColor: "var(--ok)", color: "var(--ok)" }}
            >
              최종 검사
            </button>
          )}
          <button type="button" disabled={!rep || saving || !dirty} onClick={() => void save()} className="h-[60px] w-[260px] rounded-xl bg-[var(--accent)] text-xl font-bold text-[var(--accent-fg)] disabled:opacity-50">
            {saving ? "저장 중…" : "저장"}
          </button>
        </div>
      </div>
      {ask && (
        <div className="fixed inset-0 z-[97] grid place-items-center bg-black/60 p-4" onClick={(e) => (e.stopPropagation(), setAsk(false))}>
          <div role="alertdialog" aria-label="저장할까요?" className="w-full max-w-sm rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] p-4" onClick={(e) => e.stopPropagation()}>
            <b className="text-lg">저장할까요?</b>
            <div className="mb-3 mt-1 space-y-1.5 text-sm text-[var(--muted)]">
              {itemsDirty && <p>고른 결과·특이사항을 아직 저장하지 않았습니다.</p>}
              {accSend && acc && rep?.acc && (
                <p>
                  {accDirty ? "교환/판금 그림을 고친 것을 아직 저장하지 않았습니다" : "교환/판금은 진단에서 미리 채운 값이라 아직 저장되지 않았습니다"}: <b className="text-[var(--text)]">{accMarksText(acc)}</b>. 저장하면 상품화 앱 교환/판금 칸에 이 값이 들어갑니다. 저장하지 않으면 상품화 앱에는 지금 값({accMarksText(rep.acc.sp)})이 그대로 남습니다.
                </p>
              )}
              <p>사진·동영상은 이미 올라가 있습니다.</p>
            </div>
            <div className="grid gap-2">
              <button type="button" disabled={saving} onClick={() => (setAsk(false), void save(true))} className="h-12 rounded-xl bg-[var(--accent)] text-base font-bold text-[var(--accent-fg)]">
                저장하고 닫기
              </button>
              <button type="button" onClick={() => ((dirtyRef.current = false), setAsk(false), onClose())} className="h-11 rounded-xl border border-[var(--line)] text-sm">
                저장하지 않고 닫기
              </button>
              <button type="button" onClick={() => setAsk(false)} className="h-11 rounded-xl text-sm text-[var(--muted)]">
                계속 쓰기
              </button>
            </div>
          </div>
        </div>
      )}
      {doneAsk && (
        <div className="fixed inset-0 z-[97] grid place-items-center bg-black/60 p-4" onClick={(e) => (e.stopPropagation(), !sending && setDoneAsk(false))}>
          <div role="alertdialog" aria-label="상품화 완료" className="w-full max-w-md rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] p-4" onClick={(e) => e.stopPropagation()}>
            <b className="block text-lg">
              <Plate v={plate} />
              <br />
              상품화 완료
            </b>
            <p className="mt-1 text-sm">모든 상품화 종결 후, 눌러주세요. 상품화 완료 뒤에는 결과보고서·사진을 고칠 수 없고, 되돌리기 어렵습니다.</p>
            <div className="my-3 space-y-1.5 text-sm">
              {!chk && !chkErr && <p className="text-[var(--muted)]">상품화 앱을 새로 읽는 중…</p>}
              {chkErr && <p className="text-[var(--danger)]">✕ {chkErr}</p>}
              {chk?.blockers.map((b) => (
                <p key={b} className="text-[var(--danger)]">
                  ✕ {b}
                </p>
              ))}
              {chk?.warns.map((w) => (
                <p key={w} style={{ color: "var(--warn)" }}>
                  ⚠ {w}
                </p>
              ))}
              {chk && !chk.blockers.length && <p style={{ color: "var(--ok)" }}>✓ 결과·사진 모두 있음</p>}
              {plates.length > 0 && (
                <button type="button" onClick={() => setPlateAsk(true)} className="min-h-10 rounded-lg border px-3 font-bold" style={{ borderColor: "var(--warn)", color: "var(--warn)" }}>
                  ⚠ 다른 차 사진 확인하기
                </button>
              )}
            </div>
            <QcPick qc={qc} err={qcErr} inspector={inspector} setInspector={setInspector} />
            <button
              type="button"
              role="checkbox"
              aria-checked={reviewed}
              disabled={!chk || !!chk.blockers.length}
              onClick={() => setReviewed((v) => !v)}
              className="mb-3 flex w-full items-center gap-3 rounded-lg border border-[var(--line)] p-3 text-left disabled:opacity-50"
              style={reviewed ? { background: "var(--surface-2)" } : undefined}
            >
              <span className="grid size-6 shrink-0 place-items-center rounded border-2 border-[var(--line-strong)] font-bold" style={reviewed ? { background: "var(--ok)", borderColor: "var(--ok)", color: "#fff" } : undefined}>
                {reviewed ? "✓" : ""}
              </span>
              결과보고서 검토 완료
            </button>
            <div className="grid gap-2">
              <button type="button" disabled={!reviewed || sending || !chk || !!chk.blockers.length} onClick={() => void sendComplete()} className="h-12 rounded-xl text-base font-bold text-white disabled:opacity-50" style={{ background: "var(--ok)" }}>
                {sending ? "보내는 중…" : chk?.finish.length ? "대신 끝내고 상품화 완료" : "상품화 완료"}
              </button>
              <button type="button" disabled={sending} onClick={() => setDoneAsk(false)} className="h-11 rounded-xl border border-[var(--line)] text-sm">
                닫기
              </button>
            </div>
          </div>
        </div>
      )}
      {qcAsk && (
        <div className="fixed inset-0 z-[97] grid place-items-center bg-black/60 p-4" onClick={(e) => (e.stopPropagation(), !sending && setQcAsk(false))}>
          <div role="alertdialog" aria-label="최종 검사" className="w-full max-w-md rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] p-4" onClick={(e) => e.stopPropagation()}>
            <b className="block text-lg">
              <Plate v={plate} />
              <br />
              최종 검사
            </b>
            {qc?.insurance ? (
              <>
                <p className="my-3 text-sm">보험 차는 정식 최종 검사 화면에서 검사합니다(검사 항목·사진·합격/불합격).</p>
                <div className="grid gap-2">
                  <a href={`/repairs/${roId}/inspect`} className="grid h-12 place-items-center rounded-xl text-base font-bold text-white" style={{ background: "var(--ok)" }}>
                    정식 최종 검사 열기
                  </a>
                  <button type="button" onClick={() => setQcAsk(false)} className="h-11 rounded-xl border border-[var(--line)] text-sm">
                    닫기
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="mt-1 text-sm">수리 보고서를 보고 차를 확인한 뒤 누르세요. 누르면 고른 검사자로 최종 검사 합격이 적히고 출고 대기로 넘어갑니다.</p>
                <div className="my-3 space-y-1.5 text-sm">
                  {items.filter((i) => !i.media.length).length > 0 && <p style={{ color: "var(--warn)" }}>⚠ 사진 없는 부위 {items.filter((i) => !i.media.length).length}곳(막지 않음)</p>}
                </div>
                <QcPick qc={qc} err={qcErr} inspector={inspector} setInspector={setInspector} />
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={reviewed}
                  disabled={!qc || qc.passed}
                  onClick={() => setReviewed((v) => !v)}
                  className="mb-3 flex w-full items-center gap-3 rounded-lg border border-[var(--line)] p-3 text-left disabled:opacity-50"
                  style={reviewed ? { background: "var(--surface-2)" } : undefined}
                >
                  <span className="grid size-6 shrink-0 place-items-center rounded border-2 border-[var(--line-strong)] font-bold" style={reviewed ? { background: "var(--ok)", borderColor: "var(--ok)", color: "#fff" } : undefined}>
                    {reviewed ? "✓" : ""}
                  </span>
                  수리 보고서 검토 완료
                </button>
                <div className="grid gap-2">
                  <button type="button" disabled={!reviewed || sending || !qc || qc.passed || !inspector} onClick={() => void sendQc()} className="h-12 rounded-xl text-base font-bold text-white disabled:opacity-50" style={{ background: "var(--ok)" }}>
                    {sending ? "적는 중…" : "최종 검사 합격"}
                  </button>
                  <button type="button" disabled={sending} onClick={() => setQcAsk(false)} className="h-11 rounded-xl border border-[var(--line)] text-sm">
                    닫기
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {dropAsk && (
        <div className="fixed inset-0 z-[98] grid place-items-center bg-black/60 p-4" onClick={(e) => (e.stopPropagation(), setDropAsk(null))}>
          <div role="alertdialog" aria-label="이 사진을 뺄까요?" className="w-full max-w-sm rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] p-4" onClick={(e) => e.stopPropagation()}>
            <b className="text-lg">이 사진을 뺄까요?</b>
            <p className="mb-3 mt-1 text-sm text-[var(--muted)]">{dropAsk.far ? "상품화 앱 결과보고서에서도 빠집니다. 되돌릴 수 없습니다." : "되돌릴 수 없습니다."}</p>
            <div className="grid gap-2">
              <button type="button" onClick={() => (setDropAsk(null), void remove(dropAsk.key, dropAsk.path))} className="h-12 rounded-xl text-base font-bold text-white" style={{ background: "var(--danger)" }}>
                빼기
              </button>
              <button type="button" onClick={() => setDropAsk(null)} className="h-11 rounded-xl border border-[var(--line)] text-sm">
                취소
              </button>
            </div>
          </div>
        </div>
      )}
      {cam && <LiveCamera label={items.find((i) => i.key === cam)?.content ?? ""} onShot={(f) => void upload(cam, [f], "camera")} onClose={() => setCam(null)} />}
      {plateAsk && plates.length > 0 && (
        <PlateDialog groups={plates} busy={plateBusy} err={plateErr} plate={plate} locked={!!rep?.locked} to={plateTo} setTo={(ro, k) => setPlateTo((t) => ({ ...t, [ro]: k }))} onDo={(g, a) => void resolvePlates(g, a)} onClose={() => !plateBusy && setPlateAsk(false)} />
      )}
      {menuItem && menuMedia && (
        <PhotoMenu
          m={menuMedia}
          head={`${menuItem.no != null ? (photo ? `${CIRCLED[menuItem.no - 1] ?? menuItem.no} ` : `요${menuItem.no} `) : ""}${menuItem.content} · ${menu!.i + 1}/${menuItem.media.length}`}
          sub={(() => {
            const t = tagOf(menuMedia);
            const who = menuMedia.src === "sp" ? "상품화 앱에서 받음" : menuMedia.by && names[menuMedia.by] ? names[menuMedia.by] : "";
            return [t ? `${TAG_NAME[t.stage] ?? STAGES[t.stage]}${t.sure ? "" : "(찍은 시각으로 맞춤)"}` : "", who].filter(Boolean).join(" · ");
          })()}
          name={`${plate}_${menuItem.no != null ? `${photo ? "" : "요"}${menuItem.no}_` : ""}${menu!.i + 1}`}
          drop={canDrop(menuMedia)}
          onDrop={() => (setMenu(null), setDropAsk({ key: menuItem.key, path: menuMedia.path, far: menuMedia.spId !== undefined }))}
          onClose={() => setMenu(null)}
        />
      )}
      {bigItem && bigMedia && (
        <div className="fixed inset-0 z-[96] flex flex-col bg-black/95" onClick={(e) => (e.stopPropagation(), setBig(null))}>
          <div className="flex items-center gap-2 p-2 text-white" onClick={(e) => e.stopPropagation()}>
            <span className="flex-1 truncate">
              {bigItem.content} · {big!.i + 1}/{bigItem.media.length} {(() => {
                const t = tagOf(bigMedia);
                return t ? `· ${TAG_NAME[t.stage] ?? STAGES[t.stage]}${t.sure ? "" : "(찍은 시각으로 맞춤)"} ` : "";
              })()}{bigMedia.src === "sp" ? "· 상품화 앱에서 받음" : bigMedia.by && names[bigMedia.by] ? `· ${names[bigMedia.by]}` : ""}
              {/* 찍은 시각(대표 2026-12-22): 올린 사람 옆 괄호, 저장된 찍은 시각이 없으면 안 보임 */}
              {bigMedia.takenAt && shotTime(bigMedia.takenAt) ? ` (${shotTime(bigMedia.takenAt)})` : ""}
            </span>
            {/* 누가 빼나 = 설정 › 작업장 태블릿 '사진 빼기'. 상품화 완료·출고 차는 아무도 못 뺌 */}
            {canDrop(bigMedia) && (
              <button type="button" onClick={() => setDropAsk({ key: bigItem.key, path: bigMedia.path, far: bigMedia.spId !== undefined })} className="min-h-11 rounded-lg border border-white/40 px-3 text-sm">
                빼기
              </button>
            )}
            <button type="button" onClick={() => setBig(null)} className="grid size-11 place-items-center rounded-lg border border-white/40 text-2xl" aria-label="닫기">
              ×
            </button>
          </div>
          {/* 확대·축소(대표 2026-12-15 "확대/축소가 안되나?"): 업체 주문 결과보고서와 같은 사진 보기 */}
          <div className="flex min-h-0 flex-1 flex-col" onClick={(e) => e.stopPropagation()}>
            <PhotoViewer
              large
              keys={!dropAsk}
              shots={bigItem.media.map((m, i) => ({ src: fileUrl(m.path), video: m.kind === "video", label: `${bigItem.content} ${i + 1}/${bigItem.media.length}` }))}
              at={big!.i}
              go={(i) => setBig({ key: bigItem.key, i })}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/** 최종 검사자 고르기(상품화 완료·최종 검사 창 공통). 처음 값 = 누르는 사람, 이 차를 작업한 사람이면 알림만 */
function QcPick({ qc, err, inspector, setInspector }: { qc: QcInfo | null; err: string | null; inspector: string; setInspector: (v: string) => void }) {
  if (err) return <p className="mb-3 text-sm text-[var(--danger)]">✕ {err}</p>;
  if (!qc) return <p className="mb-3 text-sm text-[var(--muted)]">최종 검사자 불러오는 중…</p>;
  if (qc.passed) return <p className="mb-3 text-sm" style={{ color: "var(--ok)" }}>✓ 이미 최종 검사 합격</p>;
  if (qc.insurance) return <p className="mb-3 text-sm text-[var(--muted)]">보험 차라 최종 검사는 정식 검사 화면에서 따로 합니다</p>;
  return (
    <div className="mb-3 space-y-1.5 text-sm">
      {/* 최종 검사자: 이름 단추로 고름(태블릿에서 누르기 쉽게) */}
      <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="최종 검사자">
        <b className="mr-1 shrink-0">최종 검사자</b>
        {!qc.choices.length && <span className="text-[var(--danger)]">최종 검사 권한이 있는 직원이 없습니다</span>}
        {qc.choices.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={inspector === c.id}
            onClick={() => setInspector(c.id)}
            className="h-11 rounded-lg border px-3 text-base"
            style={inspector === c.id ? { borderColor: "var(--accent)", background: "var(--accent-soft)", fontWeight: 700 } : { borderColor: "var(--line-strong)" }}
          >
            {c.name}
          </button>
        ))}
      </div>
      {qc.workers.includes(inspector) && <p style={{ color: "var(--warn)" }}>⚠ 이 사람은 이 차를 작업했습니다(검사 독립성, 막지 않음 · 기록에 남음)</p>}
      {qc.left > 0 && <p style={{ color: "var(--warn)" }}>⚠ 작업 칸 {qc.left}개가 아직 안 끝남 — 다 끝나는 때 합격으로 적습니다</p>}
    </div>
  );
}

function Badge({ tone, children }: { tone?: string; children: React.ReactNode }) {
  return (
    <span className="rounded-full border px-2 py-0.5 text-xs" style={tone ? { color: tone, borderColor: tone } : { color: "var(--muted)", borderColor: "var(--line)" }}>
      {children}
    </span>
  );
}

const CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳";
const RESULT_LOOK: Record<string, React.CSSProperties> = {
  pending: { background: "var(--warn-soft)", border: "2px solid var(--warn)", color: "var(--warn)" },
  fail: { background: "var(--danger-soft)", border: "2px solid var(--danger)", color: "var(--danger)" },
  done: { background: "var(--ok-soft)", border: "2px solid var(--ok)", color: "var(--ok)" },
};
const CamIcon = ({ size = 28 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M3 8h4l2-3h6l2 3h4v11H3z" />
    <circle cx="12" cy="13" r="4" />
  </svg>
);
const UpIcon = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M12 16V4M7 9l5-5 5 5" />
    <path d="M4 16v4h16v-4" />
  </svg>
);

/** 항목 하나(시안 3번: 요N·내용, 세 칸, 사진 줄, 특이사항 / 시안 7번: ①부위, 사진 줄, 메모) */
function Item({
  it,
  photo,
  small = false,
  progress,
  busy,
  names,
  locked = false,
  spDone = false,
  needResult = false,
  onNeedResult,
  tagOf,
  onResult,
  onMemo,
  onCam,
  onFiles,
  onOpen,
  onMenu,
  onDropAsk,
  canDrop,
  suspect,
}: {
  it: WorkReportItem;
  photo: boolean;
  small?: boolean;
  progress?: string;
  busy: number;
  names: Record<string, string>;
  locked?: boolean;
  /** 이미 상품화 완료된 차(사진 경고 없음, 상품화 앱 사진 수만 보임) */
  spDone?: boolean;
  /** 결과 고른 뒤에만 사진·동영상·특이사항(대표 2026-12-13, 테크베이 차) */
  needResult?: boolean;
  onNeedResult?: () => void;
  tagOf: (m: { path: string; stage?: string | null; takenAt?: string | null; at?: string }) => PhotoTag | null;
  onResult: (v: string) => void;
  onMemo: (v: string) => void;
  onCam: () => void;
  onFiles: (f: File[]) => void;
  onOpen: (i: number) => void;
  /** 썸네일 길게 누르기·오른쪽 단추 = 사진 메뉴(저장·빼기) */
  onMenu: (i: number) => void;
  /** PC 모서리 ✕ = 빼기 전용: 바로 빼기 확인 창(대표 2026-12-16) */
  onDropAsk: (m: WorkReportItem["media"][number]) => void;
  /** 이 사진을 뺄 수 있나(설정 › 작업장 태블릿 '사진 빼기', 잠긴 차는 아무도) */
  canDrop: (m: WorkReportItem["media"][number]) => boolean;
  suspect?: ReadonlySet<string>;
}) {
  const pick = useRef<HTMLInputElement>(null);
  const warn = photo ? it.media.length === 0 : itemWarn(it) && !spDone;
  // 상품화 완료된 차인데 우리 앱에 사진이 없음: 상품화 앱 쪽 사진 수를 알려 준다
  const spOnly = !photo && spDone && it.media.length === 0 && (it.spMedia ?? 0) > 0;
  // 결과를 안 골랐으면 사진·동영상·특이사항을 막는다(누르면 '결과를 먼저 고르세요')
  const shut = needResult && !it.result;
  const take = (el: HTMLInputElement) => {
    const f = el.files ? Array.from(el.files) : [];
    el.value = "";
    if (f.length) onFiles(f);
  };
  const tile = small ? "flex h-[50px] w-16 shrink-0 flex-col items-center justify-center rounded-md border-2 border-dashed text-[0px]" : "flex h-[78px] w-[104px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border-2 border-dashed text-xs font-bold";
  return (
    <section className={`rounded-xl ${small ? "p-2.5" : "p-3"}`} style={{ border: warn ? "2px solid var(--warn)" : "1px solid var(--line)" }}>
      <div className={`flex flex-wrap items-center ${small ? "mb-2 gap-2" : "mb-2.5 gap-2.5"}`}>
        {it.no != null && <span className="rounded-full border border-[var(--line)] px-2 py-0.5 text-sm">{photo ? (CIRCLED[it.no - 1] ?? it.no) : `요${it.no}`}</span>}
        {it.late && !photo && (
          <span className="rounded-full px-2 py-0.5 text-xs font-bold" style={{ background: "var(--warn-soft, var(--surface-2))", color: "var(--warn)" }} title="견적 승인 뒤 상품화 앱에 새로 생긴 요청입니다. 견적 줄에는 저절로 맞춰 두었습니다">
            새 요청
          </span>
        )}
        <b className={small ? "text-base" : "text-[19px]"}>{it.content}</b>
        {progress && <span className="text-sm text-[var(--muted)]">· {progress}</span>}
        {spOnly && <span className="text-[13px] text-[var(--muted)]">상품화 앱 사진 {it.spMedia}장</span>}
        {warn && !small && <span className="text-[13px] text-[var(--warn)]">{photo ? "⚠ 아직 사진 없음" : "⚠ 작업완료인데 사진·동영상 없음 · 상품화 완료가 막힙니다"}</span>}
      </div>
      {!photo && (
        <div className={`grid grid-cols-3 ${small ? "mb-2 gap-1.5" : "mb-2.5 gap-2"}`}>
          {REPORT_RESULTS.map((r) => (
            <button key={r.key} type="button" disabled={locked} onClick={() => onResult(r.key)} className={small ? "h-[46px] rounded-xl text-sm font-bold" : "h-14 rounded-xl text-lg font-bold"} style={it.result === r.key ? RESULT_LOOK[r.key] : { background: "var(--surface-2)", color: "var(--muted)" }}>
              {it.result === r.key ? `✓ ${r.label}` : r.label}
            </button>
          ))}
        </div>
      )}
      <div className={`flex items-center overflow-x-auto ${small ? "gap-1.5" : "gap-2"}`}>
        {/* 연속 찍기·올리기는 사진 줄 맨 앞(대표 2026-12-11: 사진이 많아도 쓸어 넘기지 않고 바로 누름) */}
        {!locked && (
          <>
        <button type="button" onClick={shut ? onNeedResult : onCam} aria-disabled={shut || undefined} title={shut ? "결과를 먼저 고르세요" : undefined} className={`${tile} ${shut ? "opacity-40" : ""}`} style={{ borderColor: warn ? "var(--warn)" : "var(--line-strong)", color: warn ? "var(--warn)" : "var(--muted)" }}>
          <CamIcon />
          연속 찍기
        </button>
        <button type="button" onClick={shut ? onNeedResult : () => pick.current?.click()} aria-disabled={shut || undefined} title={shut ? "결과를 먼저 고르세요" : undefined} className={`${tile} border-[var(--line-strong)] text-[var(--muted)] ${shut ? "opacity-40" : ""}`}>
          <UpIcon />
          올리기
        </button>
          </>
        )}
        {busy > 0 && <span className={`${tile} border-[var(--line-strong)] text-[var(--muted)]`}>올리는 중 {busy}</span>}
        {it.media.map((m, i) => (
          <Thumb key={m.path} m={m} tag={tagOf(m)} small={small} who={m.src === "sp" ? "상품화 앱에서 받음" : m.by && names[m.by] ? `올린 사람 ${names[m.by]}` : undefined} suspect={!!suspect?.has(m.path)} drop={canDrop(m)} onOpen={() => onOpen(i)} onMenu={() => onMenu(i)} onDrop={() => onDropAsk(m)} />
        ))}
        {small && warn && <span className="ml-1 shrink-0 text-xs text-[var(--warn)]">{photo ? "⚠ 아직 사진 없음" : "⚠ 골랐는데 사진 없음"}</span>}
        <input ref={pick} type="file" data-assist="upload" accept="image/*,video/*" multiple className="hidden" onChange={(e) => take(e.currentTarget)} />
      </div>
      {it.spLate ? (
        <LateMemo sent={it.memo} late={it.spLate.memo} small={small} />
      ) : (
      <input
        type="text"
        data-assist="preview"
        value={it.memo}
        readOnly={locked || (shut && !it.memo)}
        onFocus={shut && !it.memo ? onNeedResult : undefined}
        onChange={(e) => onMemo(e.currentTarget.value)}
        maxLength={500}
        placeholder={photo ? "메모 (말로 넣기 🎤)" : shut ? "결과를 먼저 고르면 특이사항을 적습니다" : "특이사항"}
        aria-label={photo ? "메모" : "특이사항"}
        className={`w-full rounded-lg border border-[var(--line)] bg-transparent px-2.5 ${small ? "mt-1.5 h-9 text-[13px]" : "mt-2 h-10 text-sm"}`}
      />
      )}
    </section>
  );
}

type Media = WorkReportItem["media"][number];

/** 찍은 시각 '12-21 14:32:00'(서울 시각) */
function shotTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}
/** 길게 누르기로 보는 시간·손가락이 이만큼 움직이면(옆으로 밀기) 취소 */
const HOLD_MS = 600;
const HOLD_SLOP = 10;

/**
 * 길게 눌러 메뉴를 연 뒤 손(마우스)을 뗄 때 생기는 클릭 하나를 버린다.
 * 누른 곳(썸네일)과 뗀 곳(새로 뜬 메뉴 바탕)이 다르면 브라우저가 둘을 함께 감싼 결과보고서 창 바탕에 클릭을 보내
 * 창이 닫혔다(대표 2026-12-15 "오래 누르고 있으면 결과보고서 창이 닫힌다").
 */
function swallowNextClick() {
  const eat = (e: Event) => {
    e.stopPropagation();
    e.preventDefault();
    done();
  };
  const up = () => setTimeout(done, 80);
  const done = () => {
    window.removeEventListener("click", eat, true);
    window.removeEventListener("pointerup", up, true);
    clearTimeout(safety);
  };
  const safety = setTimeout(done, 15_000);
  window.addEventListener("click", eat, true);
  window.addEventListener("pointerup", up, true);
}

/**
 * 사진 줄 썸네일(대표 2026-12-15): 누르면 크게 보기, 길게 누르면(0.6초) 사진 메뉴(저장·빼기).
 * 누르는 동안 테두리가 차오르고, 옆으로 밀면(사진 줄 넘기기) 취소된다. 브라우저 기본 길게 누르기 메뉴(이미지 저장 등)는 막는다.
 * PC: 마우스로는 길게 누르기 없음, 오른쪽 단추 = 사진 메뉴, 빼기 권한이 있으면 마우스를 올렸을 때 모서리에 작은 ✕(빼기 전용, 누르면 빼기 확인 창만, 대표 2026-12-16).
 */
function Thumb({ m, tag, small, who, suspect, drop, onOpen, onMenu, onDrop }: { m: Media; tag: PhotoTag | null; small: boolean; who?: string; suspect: boolean; drop: boolean; onOpen: () => void; onMenu: () => void; onDrop: () => void }) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const long = useRef(false);
  const [hold, setHold] = useState(false);
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
    setHold(false);
  };
  useEffect(() => stop, []);
  const fire = () => {
    stop();
    long.current = true;
    swallowNextClick();
    navigator.vibrate?.(15);
    onMenu();
  };
  return (
    <button
      type="button"
      data-photo-thumb
      onPointerDown={(e) => {
        long.current = false;
        // 마우스는 길게 누르기 없음(대표 2026-12-16): 길게 누르기 메뉴는 휴대폰·태블릿 손가락만
        if (e.pointerType === "mouse") return;
        start.current = { x: e.clientX, y: e.clientY };
        setHold(true);
        timer.current = setTimeout(fire, HOLD_MS);
      }}
      onPointerMove={(e) => {
        const s0 = start.current;
        if (s0 && Math.hypot(e.clientX - s0.x, e.clientY - s0.y) > HOLD_SLOP) stop();
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onContextMenu={(e) => {
        // 휴대폰 기본 길게 누르기 메뉴 대신, PC 오른쪽 단추도 같은 사진 메뉴
        e.preventDefault();
        if (!long.current) fire();
      }}
      onClick={() => {
        if (long.current) return void (long.current = false);
        onOpen();
      }}
      className={`group relative shrink-0 select-none overflow-hidden bg-black ${small ? "h-[50px] w-16 rounded-md" : "h-[78px] w-[104px] rounded-lg"}`}
      style={{ WebkitTouchCallout: "none", outline: hold ? "3px solid var(--accent)" : "3px solid transparent", outlineOffset: -3, transition: hold ? `outline-color ${HOLD_MS}ms ease-in` : undefined }}
      title={who ? `${who} · 길게 누르면 저장${drop ? "·빼기" : ""}` : `길게 누르면 저장${drop ? "·빼기" : ""}`}
    >
      {m.kind === "video" ? <span className="grid size-full place-items-center text-[13px] text-white">▶</span> : <img src={`/api/files/${m.path}`} alt="" draggable={false} className="pointer-events-none size-full object-cover" loading="lazy" />}
      {tag && <TagBadge tag={tag} small={small} />}
      {/* 상품화 완료 뒤라 상품화 앱에 못 간 사진(대표 2026-12-11) */}
      {m.late && <span className="absolute inset-x-0 bottom-0 bg-[var(--danger)] py-px text-center text-[11px] font-bold text-white">미전송</span>}
      {/* 다른 차 사진 같음(대표 2026-12-13) */}
      {suspect && <span className="absolute right-1 top-1 rounded px-1 text-[11px] font-bold text-black" style={{ background: "var(--warn)" }} title="다른 차 사진 같음">⚠</span>}
      {/* PC: 빼기 권한이 있으면 마우스를 올렸을 때 모서리 ✕ = 빼기 전용 → 빼기 확인 창만(바로 빼지 않음) */}
      {drop && (
        <span
          role="button"
          tabIndex={-1}
          aria-label="이 사진 빼기"
          title="이 사진 빼기"
          data-confirm="off"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => (e.stopPropagation(), onDrop())}
          className="absolute right-0.5 top-0.5 hidden size-6 place-items-center rounded-full bg-black/70 text-sm leading-none text-white [@media(hover:hover)]:group-hover:grid"
        >
          ✕
        </span>
      )}
    </button>
  );
}

/** 사진 메뉴(대표 2026-12-15): 작은 미리보기 + 저장(누구나, 원래 파일 그대로) + 빼기(권한 있는 사람만, 누르면 확인 창 한 번 더) */
function PhotoMenu({ m, head, sub, name, drop, onDrop, onClose }: { m: Media; head: string; sub: string; name: string; drop: boolean; onDrop: () => void; onClose: () => void }) {
  const ext = m.path.match(/\.([a-z0-9]+)$/i)?.[1] ?? (m.kind === "video" ? "mp4" : "jpg");
  return (
    <div className="fixed inset-0 z-[97] grid place-items-center bg-black/60 p-4" onClick={(e) => (e.stopPropagation(), onClose())}>
      <div role="dialog" aria-label="사진 메뉴" className="w-full max-w-sm rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] p-4" onClick={(e) => e.stopPropagation()}>
        {/* 사진 전체가 보이게(잘리지 않게): 틀 안에 꽉 채우되 비율 그대로(대표 2026-12-15 "사진이 잘린다") */}
        <div className="relative mb-3 h-56 max-h-[40vh] overflow-hidden rounded-xl bg-black">
          {m.kind === "video" ? <video src={`/api/files/${m.path}`} preload="metadata" muted playsInline className="absolute inset-0 size-full object-contain" /> : <img src={`/api/files/${m.path}`} alt="" className="absolute inset-0 size-full object-contain" />}
        </div>
        <b className="block truncate text-base">{head}</b>
        {sub && <p className="truncate text-sm text-[var(--muted)]">{sub}</p>}
        <div className="mt-3 grid gap-2">
          <a href={`/api/files/${m.path}`} download={`${name}.${ext}`} onClick={() => setTimeout(onClose, 300)} className="grid h-12 place-items-center rounded-xl bg-[var(--accent)] text-base font-bold text-[var(--accent-fg)]">
            {m.kind === "video" ? "동영상 저장" : "사진 저장"}
          </a>
          {drop && (
            <button type="button" onClick={onDrop} className="h-12 rounded-xl border-2 border-[var(--danger)] text-base font-bold text-[var(--danger)]">
              빼기
            </button>
          )}
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-[var(--line)] text-sm">
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}

/** 상품화 앱에 못 간 특이사항(대표 2026-12-11 "일부만 미전송일 수 있다"): 들어간 글은 그대로, 못 간 부분만 취소줄 + 미전송.
 *  덧붙인 글이 아니라 앞뒤를 못 나누면 위 줄 = 상품화 앱 글, 아래 줄 = 우리 글 전체 취소줄 */
function LateMemo({ sent, late, small }: { sent: string; late: string; small: boolean }) {
  const s = lateMemoSplit(sent, late);
  const tag = <span className="ml-1.5 rounded bg-[var(--danger)] px-1 text-[11px] font-bold text-white no-underline">미전송</span>;
  return (
    <div className={`w-full rounded-lg border border-[var(--line)] px-2.5 py-2 ${small ? "mt-1.5 text-[13px]" : "mt-2 text-sm"}`} aria-label="특이사항">
      {"extra" in s ? (
        <p>
          {s.sent}
          <s className="text-[var(--danger)]">{s.extra}</s>
          {tag}
        </p>
      ) : (
        <>
          {s.sent && <p>{s.sent}</p>}
          <p>
            <s className="text-[var(--danger)]">{s.whole}</s>
            {tag}
          </p>
        </>
      )}
    </div>
  );
}

/** 지금 화면이 돈 각도(0·90·180·270). 옛 아이폰은 window.orientation */
const screenAngle = () => {
  const a = screen.orientation?.angle ?? Number((window as { orientation?: number }).orientation ?? 0);
  return ((a % 360) + 360) % 360;
};

/** 아이폰은 기울기 센서를 쓰려면 단추를 누를 때 한 번 물어야 한다(안드로이드는 묻지 않음). 거절하면 돌리지 않고 찍는다 */
function askTilt() {
  const D = (globalThis as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
  if (typeof D?.requestPermission === "function") void D.requestPermission().catch(() => {});
}

/** 연속 찍기: 창을 연 채로 셔터만 누르면 한 장씩 바로 올라간다(뒤 카메라). 카메라를 못 쓰면 기본 카메라 앱으로 한 장 */
function LiveCamera({ label, onShot, onClose }: { label: string; onShot: (f: File) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const fallback = useRef<HTMLInputElement>(null);
  const vid = useRef<HTMLInputElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [count, setCount] = useState(0);
  const [flash, setFlash] = useState(false);
  // 찍는 순간 휴대폰 기울기(가로로 들었나). 평평하게 눕혀 알 수 없을 땐 마지막으로 안 값을 쓴다
  const tilt = useRef<number | null>(null);
  useEffect(() => {
    const on = (e: DeviceOrientationEvent) => {
      const a = tiltAngle(e.beta, e.gamma);
      if (a != null) tilt.current = a;
    };
    window.addEventListener("deviceorientation", on);
    return () => window.removeEventListener("deviceorientation", on);
  }, []);
  useEffect(() => {
    let stream: MediaStream | null = null;
    let gone = false;
    if (typeof navigator.mediaDevices?.getUserMedia !== "function") {
      setFailed(true);
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then((s) => {
        if (gone) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play().catch(() => {});
        }
        setReady(true);
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  const snap = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    // 화면이 안 돌아도(자동 회전 꺼짐) 가로로 들고 찍었으면 사진을 바로 세운다(대표 2026-12-12)
    const turn = uprightTurn(tilt.current, screenAngle());
    const side = turn === 90 || turn === 270;
    const c = document.createElement("canvas");
    c.width = side ? v.videoHeight : v.videoWidth;
    c.height = side ? v.videoWidth : v.videoHeight;
    const g = c.getContext("2d")!;
    g.translate(c.width / 2, c.height / 2);
    g.rotate((turn * Math.PI) / 180);
    g.drawImage(v, -v.videoWidth / 2, -v.videoHeight / 2);
    c.toBlob(
      (b) => {
        if (!b) return;
        onShot(new File([b], `shot-${Date.now()}.jpg`, { type: "image/jpeg", lastModified: Date.now() }));
        setCount((n) => n + 1);
        setFlash(true);
        setTimeout(() => setFlash(false), 120);
      },
      "image/jpeg",
      0.9,
    );
  };
  return (
    <div className="fixed inset-0 z-[95] flex flex-col bg-black text-white" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-2 p-2">
        <span className="flex-1 truncate">📷 {label} · {count}장 올림</span>
        <button type="button" onClick={onClose} className="grid size-12 place-items-center rounded-lg border border-white/40 text-2xl" aria-label="닫기">
          ×
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        <video ref={video} playsInline muted className={`max-h-full max-w-full ${flash ? "opacity-30" : ""}`} />
        {!ready && !failed && <p className="absolute">카메라를 켜는 중… 카메라 사용을 물으면 '허용'을 누릅니다.</p>}
        {failed && (
          <div className="absolute space-y-3 text-center">
            <p>카메라를 열지 못했습니다. 기본 카메라 앱으로 찍습니다.</p>
            <button type="button" onClick={() => fallback.current?.click()} className="min-h-12 rounded-xl bg-white px-6 font-bold text-black">
              카메라 앱 열기
            </button>
            <input
              ref={fallback}
              type="file"
              data-assist="upload"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                const f = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (f) {
                  onShot(f);
                  setCount((n) => n + 1);
                }
              }}
            />
          </div>
        )}
      </div>
      <div className="relative flex items-center justify-center p-4">
        <button type="button" disabled={!ready} onClick={snap} className="size-20 rounded-full border-4 border-white bg-white/30 disabled:opacity-30" aria-label="찍기" />
        {/* 동영상은 기본 카메라 앱으로(찍고 나면 바로 올라감) */}
        <button type="button" onClick={() => vid.current?.click()} className="absolute right-4 min-h-12 rounded-xl border border-white/40 px-4">
          🎬 동영상
        </button>
        <input
          ref={vid}
          type="file"
          data-assist="upload"
          accept="video/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (f) {
              onShot(f);
              setCount((n) => n + 1);
            }
          }}
        />
      </div>
    </div>
  );
}

/**
 * 다른 차 사진 확인 창(대표 2026-12-13): 번호판을 읽어 공장 안 다른 차로 나온 사진 묶음마다 [그 차로 옮기기]·[빼기]·[이 차가 맞음].
 * 닫으면(나중에) 그대로 두고, 상품화 완료를 누를 때 다시 묻는다.
 */
function PlateDialog({ groups, busy, err, plate, locked, to, setTo, onDo, onClose }: { groups: PlateGroup[]; busy: boolean; err: string | null; plate: string; locked: boolean; to: Record<string, string>; setTo: (ro: string, key: string) => void; onDo: (g: PlateGroup, a: "ok" | "move" | "drop") => void; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[98] grid place-items-center bg-black/60 p-4" onClick={(e) => (e.stopPropagation(), onClose())}>
      <div role="alertdialog" aria-label="다른 차 사진 확인" className="max-h-full w-full max-w-lg overflow-y-auto rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] p-4" onClick={(e) => e.stopPropagation()}>
        <b className="block text-lg" style={{ color: "var(--warn)" }}>
          ⚠ 다른 차 사진 같습니다
        </b>
        <p className="mt-1 text-sm text-[var(--muted)]">사진 속 번호판이 <Plate v={plate} />{josa(plate, "이")} 아니라 공장 안 다른 차 번호로 읽혔습니다.</p>
        {err && <p className="mt-2 text-sm text-[var(--danger)]">✕ {err}</p>}
        {groups.map((g) => (
          <section key={g.roId} className="mt-3 rounded-xl border border-[var(--line)] p-3">
            <p className="font-bold">
              사진 {g.paths.length}장 → <Plate v={g.plate} />
              {g.model ? ` ${g.model}` : ""}
              {g.why === "dup" ? " (같은 사진이 그 차에도 있음)" : ""}
            </p>
            <div className="my-2 flex gap-1.5 overflow-x-auto">
              {g.paths.map((p) => (
                <img key={p} src={`/api/files/${p}`} alt="" className="h-16 w-20 shrink-0 rounded-md bg-black object-cover" loading="lazy" />
              ))}
            </div>
            {g.sp ? (
              <p className="mb-2 text-sm text-[var(--muted)]">상품화 앱에서 받은 사진이라 우리 앱에서 옮기거나 뺄 수 없습니다. 틀렸으면 상품화 앱에서 고치고, 맞으면 '이 차가 맞음'을 누르세요.</p>
            ) : (
              !locked &&
              g.targetItems.length > 1 && (
<span className="mb-2 flex items-center gap-2 text-sm" onChange={(e) => setTo(g.roId, (e.target as HTMLSelectElement).value)}>
                  <span className="shrink-0">옮길 항목</span>
                  <MiniSelect help="tablet.plateMoveTo" name={`plateTo_${g.roId}`} defaultValue={to[g.roId] ?? g.targetItems[0].key} options={g.targetItems.map((t) => ({ value: t.key, label: t.label }))} />
                </span>
              )
            )}
            <div className="grid grid-cols-3 gap-2">
              {!g.sp && !locked && (
                <>
                  <button type="button" disabled={busy || !g.targetItems.length} onClick={() => onDo(g, "move")} title={g.targetItems.length ? undefined : "그 차 결과보고서를 고칠 수 없습니다(출고·상품화 완료)"} className="min-h-12 rounded-xl text-sm font-bold text-white disabled:opacity-50" style={{ background: "var(--accent)" }}>
                    <Plate v={g.plate} />{josa(g.plate, "으로")} 옮기기
                  </button>
                  <button type="button" disabled={busy} data-confirm={`사진 ${g.paths.length}장을 이 결과보고서에서 뺄까요?\n상품화 앱에 이미 갔으면 그쪽에서도 빠집니다. 되돌릴 수 없습니다.`} onClick={() => onDo(g, "drop")} className="min-h-12 rounded-xl border border-[var(--danger)] text-sm font-bold text-[var(--danger)] disabled:opacity-50">
                    빼기
                  </button>
                </>
              )}
              <button type="button" disabled={busy} onClick={() => onDo(g, "ok")} className={`min-h-12 rounded-xl border border-[var(--line-strong)] text-sm font-bold disabled:opacity-50 ${g.sp || locked ? "col-span-3" : ""}`}>
                이 차가 맞음
              </button>
            </div>
          </section>
        ))}
        <button type="button" disabled={busy} onClick={onClose} className="mt-3 h-11 w-full rounded-xl border border-[var(--line)] text-sm">
          나중에(상품화 완료 때 다시 묻습니다)
        </button>
      </div>
    </div>
  );
}
