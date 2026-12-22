"use client";
import { Plate } from "@/app/_plate";
// 공정 칸 진행 색 = 설정 › 견적 기준 › 수리 방법 › 그림 색·모양(차 그림 진행 색과 같은 값, 대표 2026-12-15)
import { lookNow } from "@/modules/repair/method-reg";
// 작업장 태블릿 화면 — 제안서 시안(/mnt/project-files/worker-tablet 2·6·9번, 대표 2026-12-10 "시안대로 화면을 만들라") 그대로.
// 맨 위: 출근한 작업자 이름(칸 안 ●숫자 = 그 사람 작업 중 칸) · 상품화 앱·관제 연결 점 · 시각 · 설정(톱니바퀴).
// 둘째 줄: 왼쪽 '내가 할 수 있는 차 N / 전체 N', 오른쪽 현황(작업 중 · 대기 중 · 작업 끝 = 본인/전체 칸 수).
// 차마다 한 덩어리: 차량번호(누르면 견적 항목)·차종·출고 | 파츠 | 작업 칸 | 결과보고서(테크베이) 또는 사진(일반 고객).
// 칸: 끝 = 초록+✓+이름·자리, 작업 중 = 노랑+걸린 시간+이름·자리, 내가 시작할 수 있는 대기 = 파란 테두리, 역량 밖 = 어둡게+🔒. 테크베이 차·일반 차 칸 구분 없음(점선 없음).
// 칸 누르기: 대기 → 장소 고르기(기본 구역이 골라져 있음) → 시작 → 끝. 작업 중 칸 길게 누르면 대기로. 어두운 화면이 기본(⚙에서 바꿈).
import { useEffect, useRef, useState } from "react";
import { askConfirm } from "@/app/_confirm";
import { useBackClose } from "@/app/_back-close";
import { Gear } from "./gear-icon";
import { useRouter } from "next/navigation";
import { cellLevel, type JamLevel } from "@/modules/repair/board-jam";
import type { JamCfg } from "@/modules/repair/parts-task";
import { findInCar, findWords } from "@/modules/repair/board-find";
import { clockText, wallClock, needsPlace, shortModel, type TabletCount } from "@/modules/repair/tablet-rules";
import { processLabel } from "@/modules/repair/work-rules";
import type { PageHelpKey } from "@/modules/help/pages";
import { PasswordField } from "../../_input";
import { pickWorkerAction, tapAction } from "./actions";
import { FaceSetup } from "./face-setup";
import { FaceCheck } from "./face-check";
import { openCam, preloadFace, stopCam } from "../../_face";
import { VERIFY_LABEL, type VerifyMode } from "@/modules/auth/face-rules";
import { ReportWindow } from "./report-window";
import { SideButton as BoardSide } from "../board/board-report";
import { punchInAction } from "../../attendance/actions";
import { EstimateWindow } from "./estimate-window";
import { MineMenu, type MineData, type Punch } from "../mine/mine-menu";
import { AWAKE_EVENT, AWAKE_KEY, awakeOn } from "../../_keep-awake";
import { circled } from "@/modules/repair/damage-text";
import { aheadOf, type AheadCfg, type AheadItem } from "@/modules/repair/parts-task";
import { useLiveRefresh } from "../../_live";
import { josa } from "@/modules/platform/josa";

export type TCell = {
  id: string;
  process: string;
  state: "done" | "now" | "wait";
  locked: boolean;
  /** 관제 잠금(테크베이 차인데 이 사람은 관제 보내기가 안 됨): 아무것도 못 누름 */
  lockRsc?: boolean;
  /** 역량 잠금(역량표 혼자 맡는 단계 미만): 새로 시작·이어서 작업만 막음. 끝·대신 끝냄은 됨(대표 2026-12-14) */
  skill?: boolean;
  /** 남의 작업 중 칸 두 단추가 흐린 까닭(대표 2026-12-14 "작업 중인 칸은 늘 모두에게 잠금 해제"): set = 설정 허락 없음 · skill = 역량 · rsc = 내 관제 계정 없음 */
  contWhy?: "set" | "skill" | "rsc" | null;
  forWhy?: "set" | null;
  rsc: boolean;
  who: string | null;
  mine: boolean;
  place: string | null;
  placeId: string | null;
  mins: number | null;
  waitMin: number | null;
  tap: "start" | "finish" | "takeover" | "none";
  undo: boolean;
  /** app = 앱만(관제에 없음) · rsc = 관제만(우리 견적으론 안 생김). 둘 다 오른쪽 위 삼각형, 색으로 가름(설정, 대표 2026-12-15) */
  mark?: "app" | "rsc" | null;
  /** 관제만(실제 작업 아님): 다른 칸의 앞 공정으로 세지 않음 */
  rscOnly?: boolean;
  /** 차체 탈거·장착 자동 칸(누르지 않음) */
  auto?: boolean;
  /** 차 전체 줄의 차 단위 작업(외주·보정·재작업): 열 제목 대신 칸 안에 작업 이름 */
  label?: string;
};
export type TCar = {
  id: string;
  roId: string;
  plate: string;
  model: string | null;
  due: string | null;
  late: boolean;
  /** 칸은 다 끝났고 상품화 완료·최종 검사 대기(대표 2026-12-13) */
  checkWait?: boolean;
  rsc: boolean;
  colorCode: string | null;
  report: { techbay: boolean; items: number; none: number; media: number; done?: boolean } | null;
  rows: { part: string; /** 같은 이름 파츠가 여럿일 때 그 파츠가 맡은 요청 글 */ tag?: string | null; cells: (TCell | null)[] }[];
};
type Worker = { id: string; name: string; skills: string[]; inToday: boolean };
type Place = { id: string; name: string };

const LEVEL_COLOR: Record<JamLevel, string> = { ok: "#5fcf86", warn: "#f0b45a", jam: "#f2837a" };
const LEVEL_BG: Record<JamLevel, string> = { ok: "rgb(95 207 134 / 0.10)", warn: "rgb(240 180 90 / 0.14)", jam: "rgb(242 131 122 / 0.16)" };
/** 휴대폰 열 제목 바탕(시안 1번 값) */
const PHONE_LEVEL_BG: Record<JamLevel, string> = { ok: "rgb(95 207 134 / 0.10)", warn: "rgb(240 180 90 / 0.16)", jam: "rgb(242 131 122 / 0.20)" };
const LEVEL_WORD: Record<JamLevel, string> = { ok: "원활", warn: "주의", jam: "정체" };
const PERSON = ["#f0b45a", "#6aa8ff", "#5fcf86", "#c79bff", "#f2837a", "#5fd3d3", "#ff9fc8"];
const MINE_BG = "#13203a";
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const dueText = (d: string | null) => {
  if (!d) return "약속 없음";
  const [y, m, dd] = d.split("-").map(Number);
  return `${String(m).padStart(2, "0")}-${String(dd).padStart(2, "0")}(${WEEK[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()]})`;
};


function useClock() {
  const [t, setT] = useState("");
  useEffect(() => {
    const f = () => setT(wallClock(new Date()));
    f();
    const i = setInterval(f, 1000);
    return () => clearInterval(i);
  }, []);
  return t;
}

/** 이 태블릿만의 화면·글자·알림 소리(시안 9번, 누구나 바꿈). 처음 = 어둡게·보통·소리 켬 */
type Look = { theme: "light" | "dark" | "system"; font: "s" | "m" | "l"; sound: boolean };
const LOOK_KEY = "tablet.look";
const FONT_ZOOM = { s: 0.9, m: 1, l: 1.12 } as const;
function useLook(embed = false): [Look, (l: Look) => void] {
  const [look, setLook] = useState<Look>({ theme: "dark", font: "m", sound: true });
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(LOOK_KEY) ?? "null");
      if (v) setLook((l) => ({ ...l, ...v }));
    } catch {}
  }, []);
  // 어두운 화면이 기본: 이 화면에 있는 동안만 html data-theme 를 바꾸고 나가면 되돌린다.
  // 다른 화면 안에 넣어 쓸 때(공정 관리 embed)는 바꾸지 않고 그 사람의 앱 설정을 따른다(대표 2026-12-15)
  useEffect(() => {
    if (embed) return;
    const h = document.documentElement;
    const before = h.getAttribute("data-theme");
    if (look.theme === "system") h.removeAttribute("data-theme");
    else h.setAttribute("data-theme", look.theme);
    return () => {
      if (before) h.setAttribute("data-theme", before);
      else h.removeAttribute("data-theme");
    };
  }, [look.theme, embed]);
  const save = (l: Look) => {
    setLook(l);
    try {
      localStorage.setItem(LOOK_KEY, JSON.stringify(l));
    } catch {}
  };
  return [look, save];
}

function beep() {
  try {
    const a = new AudioContext();
    const o = a.createOscillator();
    const g = a.createGain();
    o.frequency.value = 880;
    g.gain.value = 0.08;
    o.connect(g).connect(a.destination);
    o.start();
    o.stop(a.currentTime + 0.12);
  } catch {}
}

export type { Punch } from "../mine/mine-menu";
type BIP = Event & { prompt: () => Promise<void> };

export function TabletScreen(p: {
  help: PageHelpKey;
  cars: TCar[];
  tasks: { key: string; label: string; level: JamLevel | null }[];
  workers: Worker[];
  worker: string | null;
  places: Place[];
  zones: Record<string, string>;
  counts: TabletCount;
  links: { sp: boolean; rsc: boolean };
  idleMin: number;
  /** 이름 고른 뒤 본인 확인(설정): 안 함 · PIN · 얼굴(동의·등록한 사람만, 나머지 PIN) */
  verify: VerifyMode;
  faceFails: number;
  faceCamOn: boolean;
  faceIds: string[];
  fullscreen: boolean;
  /** 휴대폰 '내 작업'(시안 5번): 로그인한 본인이 누름. 오늘 출퇴근(머리 오른쪽 출근·퇴근 단추) */
  phone?: { punch: Punch; mine: MineData } | null;
  /** 공정 관리 화면 안(대표 2026-12-15 "태블릿에서 하는 작업을 이 화면에서"): 차 한 대 칸만, 로그인한 본인이 누름. 이름 줄·거르기·전체 화면 없음 */
  embed?: boolean;
  /** 사무실 작업 공정 보드(대표 2026-12-16 "규칙은 태블릿과 동일하게"): embed 와 함께. 칸 모양은 작업 공정 보드 그대로, 누르기는 태블릿 규칙 */
  pc?: { jamCfg: JamCfg; jamInfo: Record<string, { cells: number; maxMin: number }>; nobody: string[] };
  /** 휴대폰 출고 배지: 오늘 날짜(서울)·오늘 출고 끝낸 차 수 */
  /** 오늘 날짜·오늘 출고 끝낸 차·오늘 입고 수리 건(대표 2026-12-12 '태블릿에도 오늘 현황') */
  out?: { day: string; done: number; in?: number; ready?: number };
  /** 실시간 반영(설정 › 앱 설정, 대표 2026-12-12): 다른 기기에서 바꾼 칸이 바로 보임 */
  live?: { on: boolean; backupSec: number };
  /** 출근해야 칸을 누름(설정): 지금 누르는 사람이 출근 전·퇴근 뒤 */
  blocked?: boolean;
  /** 남의 작업 중 칸: 이어서 작업(cont)·대신 끝냄(finishFor) 허락. 대신 끝냄은 역량과 상관없이, 대표는 늘(대표 2026-12-14) */
  take?: { cont: boolean; finishFor: boolean };
  /** 앞 공정 기준(설정 › 작업·검사 기준): 시작 누를 때 같은 파츠의 남은 앞 공정 */
  ahead?: AheadCfg;
  notice: string | null;
  error: string | null;
}) {
  const router = useRouter();
  const clock = useClock();
  const [look, setLook] = useLook(p.embed);
  // before = 확인 창에서 '대신 끝내고 시작'을 고른 앞 공정 칸(대표 2026-12-14)
  const [pick, setPick] = useState<{ car: TCar; cell: TCell; part: string; before?: string[] } | null>(null);
  // 앞 공정이 남은 칸의 시작 확인(대표 2026-12-14): 남은 공정을 보여 주고 '대신 끝내고 시작'
  const [ahead, setAhead] = useState<{ car: TCar; cell: TCell; part: string; list: AheadItem<TCell>[] } | null>(null);
  // 이어 받아 끝내기 확인(설정 › 작업장 태블릿 '이어 받아 끝내기', 대표 2026-12-11)
  // only = 이어 받기가 허락되지 않은 사람이 남의 작업 중 칸을 누름 → 알림 창만(대표 2026-12-12 "다른 작업자 작업 중인 거 누를 때 확인 창")
  const [take, setTake] = useState<{ car: TCar; cell: TCell; part: string; only?: boolean } | null>(null);
  const [pinFor, setPinFor] = useState<{ w: Worker; afterFace: boolean } | null>(null);
  // 얼굴 확인(대표 2026-12-11): 누른 때(걸린 시간 재기)
  const [faceFor, setFaceFor] = useState<{ w: Worker; t0: number } | null>(null);
  const [enrolling, setEnrolling] = useState(false);
  const camRef = useRef<MediaStream | null>(null);
  const [camOn, setCamOn] = useState<MediaStream | null>(null);
  const [report, setReport] = useState<TCar | null>(null);
  const [est, setEst] = useState<TCar | null>(null);
  const [gear, setGear] = useState(false);
  // 화면 안 꺼짐(시안 9번): 이 기기에만 기억. 태블릿은 처음 열 때 켬(앱 설정 › 기기와 같은 값)
  const [awake, setAwakeState] = useState(true);
  const setAwake = (on: boolean) => {
    setAwakeState(on);
    try {
      localStorage.setItem(AWAKE_KEY, on ? "1" : "0");
    } catch {}
    window.dispatchEvent(new Event(AWAKE_EVENT));
  };
  useEffect(() => {
    let first = false;
    try {
      first = localStorage.getItem(AWAKE_KEY) == null;
    } catch {}
    if (first && !p.phone && !p.embed) setAwake(true);
    else setAwakeState(awakeOn());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [all, setAll] = useState(false);
  // 즉시 찾기(대표 2026-12-11 "거르기 버튼 옆에 즉시찾기 칸"): 치는 대로 차량번호·차종·색·파츠·작업·작업자로 거름(작업 보드 찾기 칸과 같은 규칙)
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(p.error ? { ok: false, text: p.error } : p.notice ? { ok: true, text: p.notice } : null);
  const clearRef = useRef<HTMLFormElement>(null);
  // 누르는 중(서버 답 기다림): 같은 칸 두 번 누름 막기
  const busy = useRef(false);
  const [installEvt, setInstallEvt] = useState<BIP | null>(null);
  const [standalone, setStandalone] = useState(false);
  const open = !!(pick || ahead || pinFor || faceFor || enrolling || gear || report || est);

  // 얼굴 인식 모델은 태블릿을 켤 때 미리 불러 둔다(이름 누른 뒤 기다리지 않게)
  const faceUse = !p.phone && !p.embed && p.verify === "face";
  useEffect(() => {
    if (faceUse) void preloadFace().catch(() => {});
  }, [faceUse]);
  // 카메라 늘 켜 두기(설정, 처음 끔): 이름이 안 골라져 있고 화면이 보일 때만. 화면은 어디에도 저장하지 않음
  const camWanted = faceUse && p.faceCamOn && !p.worker && !enrolling;
  useEffect(() => {
    if (!camWanted) return;
    let alive = true;
    const on = () => {
      if (document.hidden || camRef.current) return;
      openCam()
        .then((s) => {
          if (!alive) return stopCam(s);
          camRef.current = s;
          setCamOn(s);
        })
        .catch(() => {});
    };
    const off = () => {
      stopCam(camRef.current);
      camRef.current = null;
      setCamOn(null);
    };
    const vis = () => (document.hidden ? off() : on());
    on();
    document.addEventListener("visibilitychange", vis);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", vis);
      off();
    };
  }, [camWanted]);

  // 안내 글은 몇 초 뒤 사라짐, 주소의 ?notice 도 지움. 누름이 되면 알림 소리
  useEffect(() => {
    if (!msg) return;
    if (msg.ok && look.sound) beep();
    if (location.search) history.replaceState(null, "", location.pathname + location.hash);
    const t = setTimeout(() => setMsg(null), msg.ok ? 3500 : 8000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msg]);

  // 실시간 반영(대표 2026-12-12 "30초면 너무 긴 시간"): 다른 기기에서 칸이 바뀌면 서버가 바로 알려 이 화면만 조용히 다시 받음
  // (깜빡임·스크롤 이동 없음). 창이 열려 있으면 닫힐 때 한 번에. 끊겼으면 예비 간격마다
  useLiveRefresh({ on: p.live?.on ?? true, backupSec: p.live?.backupSec ?? 60, paused: !!open });

  // 손 안 대면 이름 풀림(설정 분)
  useEffect(() => {
    if (!p.worker || p.phone || p.embed) return;
    let t = setTimeout(() => clearRef.current?.requestSubmit(), p.idleMin * 60_000);
    const poke = () => {
      clearTimeout(t);
      t = setTimeout(() => clearRef.current?.requestSubmit(), p.idleMin * 60_000);
    };
    window.addEventListener("pointerdown", poke);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointerdown", poke);
    };
  }, [p.worker, p.idleMin, p.phone, p.embed]);

  // 전체 화면이 기본(대표 2026-12-10). 브라우저는 사람이 누를 때만 전체 화면을 허락하므로 첫 누름 때 들어간다
  useEffect(() => {
    const sa = matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches;
    setStandalone(sa);
    const onBip = (e: Event) => {
      e.preventDefault();
      setInstallEvt(e as BIP);
    };
    window.addEventListener("beforeinstallprompt", onBip);
    if (!p.fullscreen || sa || p.phone || p.embed) return () => window.removeEventListener("beforeinstallprompt", onBip);
    const go = () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    };
    window.addEventListener("pointerdown", go);
    return () => {
      window.removeEventListener("pointerdown", go);
      window.removeEventListener("beforeinstallprompt", onBip);
    };
  }, [p.fullscreen, p.phone, p.embed]);

  // 칸 누름: 화면을 새로 열지 않고 결과만 받아 그 자리에서 값만 바꾼다(스크롤 그대로, 대표 2026-12-11)
  const submit = (intent: string, car: TCar, cell: TCell, workplaceId = "", before: string[] = []) => {
    if (busy.current) return;
    busy.current = true;
    tapAction({ intent, woId: car.id, cellId: cell.id, workplaceId, phone: p.embed ? "board" : !!p.phone, ...(before.length ? { before } : {}) })
      .then((r) => {
        setMsg(r);
        router.refresh();
      })
      .catch(() => setMsg({ ok: false, text: "서버와 연결되지 않았습니다. 잠시 뒤 다시 누르세요" }))
      .finally(() => {
        busy.current = false;
      });
  };

  const onTap = (car: TCar, cell: TCell, part: string) => {
    if (p.blocked) {
      setMsg({ ok: false, text: p.phone || p.embed ? "출근을 먼저 누르세요(출근해야 칸을 누릅니다)" : "오늘 출근을 누른 사람만 칸을 누릅니다" });
      return;
    }
    if (!p.worker) {
      setMsg({ ok: false, text: "맨 위에서 내 이름을 먼저 누르세요" });
      return;
    }
    if (cell.auto) {
      setMsg({ ok: false, text: "차체 탈거·장착은 다른 파츠 칸으로 저절로 채웁니다(누르지 않음)" });
      return;
    }
    if (cell.lockRsc ?? (cell.rsc && cell.locked && !cell.skill)) {
      setMsg({ ok: false, text: "테크베이 차는 관제에서 누릅니다. 여기서 누르려면 내 계정에 관제 계정을 넣고, 대표가 설정 › 작업장 태블릿 '관제로 보내기'에서 이 작업자를 켜야 합니다" });
      return;
    }
    if (cell.tap === "none") {
      if (cell.locked) setMsg({ ok: false, text: "역량표에서 아직 혼자 맡지 않는 작업입니다" });
      else if (cell.state === "now" && !cell.mine) setTake({ car, cell, part, only: true });
      return;
    }
    if (cell.tap === "start") {
      // 앞 공정이 남았으면 먼저 묻는다(대표 2026-12-14): 어떤 공정이 남았는지 보여 주고 '대신 끝내고 시작'
      const row = car.rows.find((r) => r.cells.some((x) => x?.id === cell.id));
      const list = row && p.ahead ? aheadOf<TCell & { part?: string }>(p.ahead, row.cells, { ...cell, part }) : [];
      if (list.length) return setAhead({ car, cell, part, list });
      return startNow(car, cell, part, []);
    }
    if (cell.tap === "takeover") setTake({ car, cell, part });
    else submit(cell.tap, car, cell);
  };
  const startNow = (car: TCar, cell: TCell, part: string, before: string[]) => {
    if (needsPlace(cell.process) && p.places.length) setPick({ car, cell, part, before });
    else submit("start", car, cell, "", before);
  };

  const me = p.workers.find((w) => w.id === p.worker) ?? null;
  const shown = p.workers.filter((w) => w.inToday || w.id === p.worker);
  const names = shown.length ? shown : p.workers;
  // 사람마다 이름 딱지 테두리 색(시안: 정민섭 노랑·김은주 파랑…)
  const color = (name: string | null) => (name ? PERSON[Math.max(0, p.workers.findIndex((w) => w.name === name)) % PERSON.length] : "var(--line-strong)");
  const myCars = p.cars.filter((c) => c.rows.some((r) => r.cells.some((x) => x && ((x.tap !== "none" && x.tap !== "takeover") || x.undo))));
  const words = findWords(q);
  const label = new Map(p.tasks.map((t) => [t.key, t.label]));
  const found = (c: TCar) => findInCar(words, [c.plate, c.model, c.colorCode].filter(Boolean).join(" "), c.rows.flatMap((r) => r.cells.filter((x): x is TCell => !!x).map((x) => [r.part, r.tag, label.get(x.process) ?? x.process, x.who].filter(Boolean).join(" ")))).show;
  const list = p.pc ? p.cars : (me && !all ? myCars : p.cars).filter(found);
  const jump = useJump(list, p.tasks, (text) => setMsg({ ok: true, text }));
  // 이름마다 ●숫자(대표 2026-12-12 "다른 작업자도 이름 옆에 같이 표시"): 그 사람이 지금 작업 중인 칸 수.
  // 누를 때마다 그 칸이 있는 다음 차를 맨 위로. 그 차가 지금 거르기로 숨어 있으면 '전체'로 바꾸고 옮긴다
  const nowOf = (name: string) => p.cars.flatMap((car) => car.rows.flatMap((r) => r.cells.filter((c) => c?.state === "now" && c.who === name).map(() => car)));
  const whoAt = useRef<{ name: string; i: number }>({ name: "", i: 0 });
  const goWho = (name: string) => {
    const hit = [...new Map(nowOf(name).map((c) => [c.id, c])).values()];
    if (!hit.length) return;
    const i = whoAt.current.name === name ? whoAt.current.i % hit.length : 0;
    whoAt.current = { name, i: i + 1 };
    const car = hit[i];
    if (list.some((c) => c.id === car.id)) return jump.toTop(car.id);
    setAll(true);
    setQ("");
    setTimeout(() => jump.toTop(car.id), 120);
  };
  // '어디서 하나요?' 자리마다 지금 있는 차(시안 6번: 비어 있음 / 차량번호)
  const busyAt = new Map<string, string>();
  for (const c of p.cars) for (const r of c.rows) for (const x of r.cells) if (x?.state === "now" && x.placeId && !busyAt.has(x.placeId)) busyAt.set(x.placeId, c.plate);

  return (
    <div className={p.embed ? "text-[var(--fg)] select-none" : "fixed inset-0 z-[80] flex flex-col overflow-hidden bg-[var(--bg)] text-[var(--fg)] select-none"} style={p.embed ? undefined : { zoom: FONT_ZOOM[look.font], rowGap: 0 }}>
      <form ref={clearRef} action={pickWorkerAction} className="hidden">
        <input type="hidden" name="worker" value="" />
      </form>

      {p.embed && p.pc ? (
        <PcBoard cars={p.cars} tasks={p.tasks} pc={p.pc} jump={jump} blocked={!!p.blocked} onTap={onTap} onUndo={(car, c) => submit("unstart", car, c)} />
      ) : p.embed ? (
        // 공정 관리 화면: 태블릿과 같은 칸·같은 누르기(시작 자리 고르기·앞 공정 확인·이어서 작업/대신 끝냄·길게 눌러 되돌리기·결과/수리 보고서)
        <div className="overflow-x-auto">
          <div className="min-w-[44rem] space-y-1.5">
            <div className="flex gap-3">
              <div className="grid min-w-0 flex-1 items-center gap-1.5" style={{ gridTemplateColumns: `150px repeat(${p.tasks.length}, minmax(0,1fr))` }}>
                <div className="text-xs text-[var(--muted)]">파츠</div>
                {p.tasks.map((t) => (
                  <div key={t.key} className="rounded-lg border border-[var(--line)] py-1.5 text-center text-sm font-bold">
                    {t.label}
                  </div>
                ))}
              </div>
              <div className="w-[108px] flex-none" />
            </div>
            {p.cars.map((car) => (
              <section key={car.id} id={`car-${car.id}`} className="flex items-stretch gap-3">
                <div className="grid min-w-0 flex-1 items-center gap-1.5" style={{ gridTemplateColumns: `150px repeat(${p.tasks.length}, minmax(0,1fr))` }}>
                  {car.rows.map((r, ri) => (
                    <Row key={r.part + (r.tag ?? "")} no={ri + 1} car={car} part={r.part} tag={r.tag} cells={r.cells} color={color} onTap={onTap} onUndo={(c) => submit("unstart", car, c)} />
                  ))}
                </div>
                <SideButton car={car} me={!!me} onOpen={() => setReport(car)} />
              </section>
            ))}
            {p.blocked && <p className="text-sm text-[var(--warn)]">출근을 먼저 누르세요(설정 › 작업장 태블릿 &apos;출근해야 칸을 누름&apos;)</p>}
          </div>
        </div>
      ) : p.phone ? (
        <PhoneBody
          cars={list}
          allCars={p.cars}
          out={p.out ?? { day: "", done: 0 }}
          total={p.cars.length}
          all={all}
          setAll={setAll}
          tasks={p.tasks}
          punch={p.phone.punch}
          mine={p.phone.mine}
          name={me?.name ?? ""}
          sub={me?.skills.length ? `할 수 있는 작업 ${me.skills.join("·")}` : "작업자"}
          blocked={!!p.blocked}
          say={(text) => setMsg({ ok: true, text })}
          onGear={() => setGear(true)}
          color={color}
          onTap={onTap}
          onUndo={(car, c) => submit("unstart", car, c)}
          onEst={setEst}
          onReport={setReport}
        />
      ) : (
        <>
      {/* 이름 줄(시안 2번: .names) */}
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--line)] px-3 py-2" style={{ background: "var(--bg)" }}>
        {/* '출근 N명' 글 없음(대표 2026-12-12) */}
        {/* 이름이 많으면 이름만 옆으로 밀림 — 시계·⚙는 늘 보임 */}
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto">
        {names.map((w) => (
          <form
            key={w.id}
            action={pickWorkerAction}
            className={`flex h-12 shrink-0 items-center rounded-full border ${w.id === p.worker ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]" : "border-[var(--line)] bg-[var(--surface-2)]"} ${w.inToday ? "" : "opacity-60"}`}
          >
            <input type="hidden" name="worker" value={w.id === p.worker ? "" : w.id} />
            <button
              type={p.verify !== "none" && w.id !== p.worker ? "button" : "submit"}
              onClick={
                p.verify !== "none" && w.id !== p.worker
                  ? () => (p.verify === "face" && p.faceIds.includes(w.id) ? setFaceFor({ w, t0: performance.now() }) : setPinFor({ w, afterFace: false }))
                  : undefined
              }
              className="flex h-full items-center whitespace-nowrap px-3.5 text-[17px] font-semibold"
            >
              {/* 이름만(대표 2026-12-12 "이름 옆에 역량 지우고 휴대폰처럼") */}
              {w.name}
            </button>
            {/* 내 이름 칸 안에 ●숫자(대표 2026-12-12 "이름과 묶는 게"): 내가 작업 중인 칸 수, 누를 때마다 그 칸이 있는 다음 차를 맨 위로 */}
            {(() => {
              // 검정 바탕 위라 밝은 화면에서도 어두운 화면의 노랑 그대로(대표 2026-12-12 "밝은 화면에선 잘 안 보임")
              const n = nowOf(w.name).length;
              const meNow = w.id === p.worker;
              if (!n && !meNow) return null;
              return (
                <button type="button" onClick={() => goWho(w.name)} disabled={!n} className="-ml-1 mr-1.5 inline-flex h-9 items-center gap-1.5 rounded-full px-2.5 text-[17px] font-bold tabular-nums" style={{ background: "#0f1115", color: "#f0b45a" }} aria-label={n ? `${w.name} 작업 중인 칸 ${n}개 · 누르면 그 차로` : "내가 작업 중인 칸 없음"}>
                  <span className="size-3 rounded-full" style={{ background: n ? "#f0b45a" : "#6b7280" }} />
                  {n > 0 && n}
                </button>
              );
            })()}
          </form>
        ))}
        </div>
        <span className="flex shrink-0 items-center gap-1 text-[13px]" style={{ color: p.links.sp ? "var(--ok)" : "var(--danger)" }} title={p.links.sp ? "상품화 앱 연결됨" : "상품화 앱 연결 끊김"}>
          ●<span>상품화 앱</span>
        </span>
        <span className="ml-2.5 flex shrink-0 items-center gap-1 text-[13px]" style={{ color: p.links.rsc ? "var(--ok)" : "var(--danger)" }} title={p.links.rsc ? "관제 연결됨" : "관제 연결 끊김"}>
          ●<span>관제</span>
        </span>
        <span className="ml-4 shrink-0 whitespace-nowrap text-[20px] font-bold tabular-nums">{clock}</span>
        <button type="button" onClick={() => setGear(true)} className="ml-1 grid size-11 shrink-0 place-items-center rounded-[10px] border border-[var(--line)] bg-[var(--surface-2)] text-[22px]" aria-label="앱 설정">
          <Gear />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2 px-3.5 py-2.5">
        {/* 거르기 · 현황 줄 */}
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {me ? (
            <>
              <Chip on={!all} onClick={() => setAll(false)}>
                내가 할 수 있는 차 {myCars.length}
              </Chip>
              <Chip on={all} onClick={() => setAll(true)}>
                전체 {p.cars.length}
              </Chip>
            </>
          ) : (
            <span className="text-sm font-semibold text-[var(--accent)]">맨 위에서 내 이름을 누르세요</span>
          )}
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.currentTarget.value)}
            placeholder="찾기: 차량번호·차종·파츠·작업자"
            aria-label="찾기"
            className="h-10 w-64 rounded-full border border-[var(--line-strong)] bg-[var(--surface-2)] px-4 text-[15px] select-text"
          />
          <div className="flex-1" />
          {/* 칸 현황(대표 2026-12-13): 작업 중·대기 중·작업 끝 = 본인/전체 칸 수(이름 고르기 전엔 전체만). 대기 중 본인 = 내가 시작할 수 있는 칸 */}
          <div className="flex flex-wrap items-center gap-x-[18px] text-sm text-[var(--muted)]" title="본인/전체 칸 수">
            <span className="font-semibold">진행 공정</span>
            <MineAll sq={<Sq bg="var(--warn)" />} label="작업 중" mine={me ? p.counts.mineNow : null} all={p.counts.now} color="var(--warn)" />
            <MineAll sq={<Sq border />} label="대기 중" mine={me ? p.counts.canStart : null} all={p.counts.wait} color="var(--accent)" />
            <MineAll sq={<Sq bg={lookNow().progress.done} />} label="작업 끝" mine={me ? p.counts.mineDone : null} all={p.counts.done} color="var(--ok)" />
          </div>
        </div>
        {/* 열 제목 고정 줄(대표 2026-12-12 휴대폰과 같게): 차마다 두지 않고 목록 위에. 누르면 그 작업 대기 칸이 있는 차를 차례로 맨 위로. 칸 자리는 차 카드와 같은 폭 */}
        {list.length > 0 && (
          // 목록 세로 스크롤 막대 폭만큼 열 제목 줄도 비워 둔다(대표 2026-12-15 "열 제목과 공정 칸 정렬이 안 됨": PC는 스크롤 막대만큼 칸이 좁아짐)
          <div className="flex shrink-0 gap-3.5 overflow-y-hidden border-x border-transparent px-3 [scrollbar-gutter:stable]">
            {/* 오늘 현황(대표 2026-12-12, 작업 공정 화면과 같음): 열 제목 줄 왼쪽 빈 자리(차·파츠 칸 위)에 입고·출고·지연·작업 중 차 대수. 줄을 늘리지 않음 */}
            <div className="relative w-[150px] flex-none">
              {p.out && <TodayBadges flow={todayBadges(p.out, p.cars)} />}
            </div>
            <div className="grid min-w-0 flex-1 items-center gap-1.5" style={{ gridTemplateColumns: `170px repeat(${p.tasks.length}, minmax(0,1fr))` }}>
              <div />
              {p.tasks.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => jump.goWait(t)}
                  className="flex items-center justify-center gap-1.5 rounded-lg border px-0.5 py-1.5"
                  style={t.level ? { background: LEVEL_BG[t.level], borderColor: `${LEVEL_COLOR[t.level]}55` } : { borderColor: "var(--line)" }}
                  aria-label={`${t.label}${t.level ? ` · ${LEVEL_WORD[t.level]}` : ""} · 누르면 ${t.label} 대기 중인 차로`}
                >
                  {/* 입 모양 기호 없음(대표 2026-12-12 "열 제목 옆에 기호 지우기") — 원활·주의·정체는 바탕색만 */}
                  <span className="text-sm font-bold">{t.label}</span>
                </button>
              ))}
            </div>
            {/* 결과보고서 단추 폭(대표 2026-12-12 "결과보고서 칸을 줄이고 파츠 이름 열을 늘리면") */}
            {/* 장착 오른쪽 '검사 대기(n)'(대표 2026-12-15·16): 칸은 다 끝나고 합격(테크베이 차 = 상품화 완료, 일반 차 = 최종 검사)을 기다리는 차 수, 누를 때마다 다음 차를 맨 위로 */}
            <button
              type="button"
              onClick={jump.goCheck}
              className="w-[108px] flex-none self-center whitespace-nowrap rounded-lg border px-0.5 py-1.5 text-center text-sm font-bold"
              style={jump.checkCars.length ? { background: `color-mix(in srgb, ${lookNow().progress.done} 22%, transparent)`, borderColor: lookNow().progress.done } : { borderColor: "var(--line)", color: "var(--muted)" }}
              aria-label={`검사 대기 ${jump.checkCars.length}대 · 누르면 상품화 완료·최종 검사를 기다리는 차로`}
            >
              검사 대기({jump.checkCars.length})
            </button>
          </div>
        )}
        <div ref={jump.listRef} onScroll={jump.onScroll} className="min-h-0 flex-1 space-y-2 overflow-y-auto pb-6 [scrollbar-gutter:stable]">
          {list.length === 0 && <p className="py-12 text-center text-[var(--muted)]">{words.length ? `'${q.trim()}'에 맞는 차가 없습니다` : p.cars.length ? "지금 내가 할 수 있는 차가 없습니다('전체'를 누르면 모두 봅니다)" : "진행 중인 파츠×작업 지시서가 없습니다"}</p>}
          {list.map((car) => (
            <section key={car.id} id={`car-${car.id}`} className="scroll-mt-0 flex items-stretch gap-3.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2.5">
              {/* 차 정보: 차량번호(누르면 견적 항목)·차종·출고 */}
              <div className="w-[150px] flex-none self-center">
                <button type="button" onClick={() => setEst(car)} className="block text-left text-[21px] font-bold" title="견적 항목 보기(금액 없음)">
                  <Plate v={car.plate} />
                </button>
                <div className="text-[13px] text-[var(--muted)]">{car.model}</div>
                <div className={`text-[13px] ${car.late ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}>출고 {dueText(car.due)}</div>
                {car.checkWait && (
                  <div className="mt-0.5 inline-block rounded px-1.5 text-[12px] font-semibold" style={{ background: lookNow().progress.done, color: "#fff" }}>
                    {car.report?.techbay ? "상품화 완료 대기" : "최종 검사 대기"}
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="grid items-center gap-1.5" style={{ gridTemplateColumns: `170px repeat(${p.tasks.length}, minmax(0,1fr))` }}>
                  {car.rows.map((r, ri) => (
                    <Row key={r.part} no={ri + 1} car={car} part={r.part} tag={r.tag} cells={r.cells} color={color} onTap={onTap} onUndo={(c) => submit("unstart", car, c)} />
                  ))}
                </div>
              </div>
              <SideButton car={car} me={!!me} onOpen={() => setReport(car)} />
            </section>
          ))}
          {jump.tail > 0 && <div style={{ height: jump.tail }} aria-hidden />}
        </div>
      </div>

        </>
      )}
      {est && <EstimateWindow roId={est.roId} plate={est.plate} phone={!!p.phone} onClose={() => setEst(null)} />}
      {report && <ReportWindow roId={report.roId} plate={report.plate} phone={!!p.phone} board={!!p.embed} onClose={() => setReport(null)} />}
      {pick && p.phone && (
        <Sheet onClose={() => setPick(null)}>
          <b className="text-[19px]">어디서 하나요?</b>
          <div className="mb-3 mt-1 text-[13px] text-[var(--muted)]">
            <Plate v={pick.car.plate} /> · {pick.part} · {p.tasks.find((t) => t.key === pick.cell.process)?.label} 시작
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {[...p.places]
              .sort((a, b) => Number(b.id === (p.zones[pick.cell.process] ?? pick.cell.placeId)) - Number(a.id === (p.zones[pick.cell.process] ?? pick.cell.placeId)))
              .map((pl) => {
                const def = pl.id === (p.zones[pick.cell.process] ?? pick.cell.placeId);
                return (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => {
                      const { car, cell, before } = pick;
                      setPick(null);
                      submit("start", car, cell, pl.id, before ?? []);
                    }}
                    className={`flex h-16 flex-col items-center justify-center gap-0.5 rounded-xl border-2 text-[17px] font-bold ${def ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line-strong)] bg-[var(--surface-2)]"}`}
                  >
                    {pl.name}
                    <span className="text-[11px] font-medium text-[var(--muted)]">{def ? `${p.tasks.find((t) => t.key === pick.cell.process)?.label} 기본 구역` : (busyAt.get(pl.id) ?? "비어 있음")}</span>
                  </button>
                );
              })}
          </div>
        </Sheet>
      )}
      {ahead &&
        (() => {
          // 앞 공정이 남은 칸 시작(대표 2026-12-14): 남은 공정을 보여 준다. 기준(설정)이 막는 칸이 있으면 경고만,
          // 작업 중인 앞 공정은 '대신 끝내고 시작'(기준 '묻기'), 알림 기준이면 '그냥 시작'
          const name = (k: string) => p.tasks.find((t) => t.key === k)?.label ?? k;
          const target = `${ahead.car.plate} · ${ahead.part} ${name(ahead.cell.process)}`;
          const blocked = ahead.list.filter((x) => x.block);
          const ask = ahead.list.filter((x) => x.started && p.ahead?.started === "ask");
          const forOk = p.take ? p.take.finishFor : true;
          const title = blocked.length ? "앞 공정부터 하세요" : "앞 공정이 남았습니다";
          const go = (finish: boolean) => {
            const { car, cell, part } = ahead;
            setAhead(null);
            startNow(car, cell, part, finish ? ask.map((x) => x.cell.id) : []);
          };
          const why = blocked.length
            ? blocked.some((x) => !x.cell.state || x.cell.state === "wait")
              ? `${blocked.filter((x) => x.cell.state === "wait").map((x) => name(x.cell.process)).join("·")}${josa(blocked.filter((x) => x.cell.state === "wait").map((x) => name(x.cell.process)).join("·"), "이")} 아직 시작 전이라 ${name(ahead.cell.process)}${josa(name(ahead.cell.process), "을")} 시작할 수 없습니다.`
              : `앞 공정이 작업 중이라 ${name(ahead.cell.process)}${josa(name(ahead.cell.process), "을")} 시작할 수 없습니다.`
            : ask.length
              ? forOk
                ? `작업 중인 앞 공정을 대신 끝내고 ${name(ahead.cell.process)}${josa(name(ahead.cell.process), "을")} 시작할까요?`
                : "앞 공정을 대신 끝내는 것은 대표가 설정에서 허락한 사람만 합니다. 앞 공정을 먼저 끝내 주세요."
              : `그래도 ${name(ahead.cell.process)}${josa(name(ahead.cell.process), "을")} 시작할까요?`;
          const body = (
            <>
              <ul className="mb-3 space-y-1.5">
                {ahead.list.map(({ cell: x, block }) => (
                  <li key={x.id} className={`flex items-center justify-between gap-2 rounded-lg border-2 px-3 py-2 text-[17px] ${block ? "border-[var(--danger)]" : "border-[var(--line-strong)]"} bg-[var(--surface-2)]`}>
                    <b>{name(x.process)}</b>
                    <span className="text-[15px] text-[var(--muted)]">{x.state === "now" ? `${x.who ?? "다른 작업자"} 작업 중${x.mins != null ? ` ${clockText(x.mins)}` : ""}` : "시작 전"}</span>
                  </li>
                ))}
              </ul>
              <p className="mb-3 text-[15px]">{why}</p>
              <div className="grid grid-cols-2 gap-2.5">
                <button type="button" onClick={() => setAhead(null)} className="h-14 rounded-xl border-2 border-[var(--line-strong)] bg-[var(--surface-2)] text-lg font-bold">
                  {blocked.length ? "확인" : "취소"}
                </button>
                {!blocked.length &&
                  (ask.length ? (
                    <button type="button" disabled={!forOk} onClick={() => go(true)} className="h-14 rounded-xl bg-[var(--accent)] text-lg font-bold text-[var(--accent-fg)] disabled:opacity-40">
                      대신 끝내고 시작
                    </button>
                  ) : (
                    <button type="button" onClick={() => go(false)} className="h-14 rounded-xl bg-[var(--accent)] text-lg font-bold text-[var(--accent-fg)]">
                      그냥 시작
                    </button>
                  ))}
              </div>
            </>
          );
          return p.phone ? (
            <Sheet onClose={() => setAhead(null)} label={title}>
              <b className="mb-1 block text-[19px]">⚠ {title}</b>
              <p className="mb-3 text-[var(--muted)]">{target}</p>
              {body}
            </Sheet>
          ) : (
            <Dialog title={`⚠ ${title}`} onClose={() => setAhead(null)} width="max-w-[560px]">
              <p className="-mt-2 mb-3.5 text-[var(--muted)]">{target}</p>
              {body}
            </Dialog>
          );
        })()}
      {take &&
        (() => {
          const label = `${take.car.plate} · ${take.part} ${p.tasks.find((t) => t.key === take.cell.process)?.label ?? ""}`;
          // 남의 작업 중 칸 누름(대표 2026-12-12): 두 단추 — 이어서 작업(작업자만 나로, 시작 시각 그대로·작업 중 유지) / 대신 끝냄(작업자 이름 그대로, 지금 끝)
          // 허락(설정 › 작업장 태블릿 '이어 받기')이 없는 사람은 단추가 흐리고 안내만
          // 태블릿도 같은 두 단추(태블릿 시안, 대표 2026-12-12)
          const who = take.cell.who ?? "다른 작업자";
          const title = `${who}님이 작업 중입니다`;
          const info = [take.cell.mins != null ? `작업 시간 ${clockText(take.cell.mins)}` : "", take.cell.place ?? ""].filter(Boolean).join(" · ");
          const off = !!take.only;
          // 이어서 작업 = 내가 그 작업을 함 → 설정 허락 + 역량. 대신 끝냄 = 역량과 상관없이, 대표는 늘(대표 2026-12-14)
          const c = take.cell;
          const noCont = off || (c.contWhy !== undefined ? !!c.contWhy : (p.take ? !p.take.cont : false) || !!c.skill);
          const noFor = off || (c.forWhy !== undefined ? !!c.forWhy : p.take ? !p.take.finishFor : false);
          const why =
            c.forWhy === "set" || (off && c.forWhy === undefined)
              ? "대신 끝냄은 대표가 설정 › 작업장 태블릿 '이어 받아 끝내기'에서 허락한 사람만 누릅니다."
              : c.contWhy === "skill" || (noCont && c.skill)
                  ? "역량표에서 아직 혼자 맡지 않는 작업이라 대신 끝냄만 됩니다."
                  : c.contWhy === "rsc"
                    ? "이어서 작업은 내 계정에 관제 계정이 있어야 합니다. 대신 끝냄은 됩니다."
                    : c.contWhy === "set"
                      ? "이어서 작업은 설정에서 허락한 사람만 합니다. 대신 끝냄은 됩니다."
                      : null;
          const btn = "flex h-[72px] flex-col items-center justify-center gap-0.5 rounded-xl text-lg font-bold disabled:opacity-40";
          const body = (
            <>
              {info && <p className="mb-3 text-[15px] text-[var(--muted)]">{info}</p>}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={noCont}
                  onClick={() => {
                    const { car, cell } = take;
                    setTake(null);
                    submit("continue", car, cell);
                  }}
                  className={`${btn} bg-[var(--accent)] text-[var(--accent-fg)]`}
                >
                  이어서 작업
                  <span className="whitespace-nowrap text-xs font-medium opacity-85">{me?.name ?? "나"}{josa(me?.name ?? "나", "으로")} · 시간 그대로</span>
                </button>
                <button
                  type="button"
                  disabled={noFor}
                  onClick={() => {
                    const { car, cell } = take;
                    setTake(null);
                    submit("finish_for", car, cell);
                  }}
                  className={`${btn} border-2 border-[var(--line-strong)] bg-[var(--surface-2)]`}
                >
                  대신 끝냄
                  <span className="whitespace-nowrap text-xs font-medium text-[var(--muted)]">{who} 이름 그대로</span>
                </button>
              </div>
              {why && <p className="mt-3 text-sm text-[var(--muted)]">{why}</p>}
            </>
          );
          return p.phone ? (
            <Sheet onClose={() => setTake(null)} label={title}>
              <b className="mb-1 block text-[19px]">{title}</b>
              <p className="mb-3 text-[var(--muted)]">{label}</p>
              {body}
            </Sheet>
          ) : (
            <Dialog title={title} onClose={() => setTake(null)} width="max-w-[560px]">
              <p className="-mt-2 mb-3.5 text-[var(--muted)]">{label}</p>
              {body}
            </Dialog>
          );
        })()}
      {pick && !p.phone && (
        <Dialog title="어디서 하나요?" onClose={() => setPick(null)} width="max-w-[880px]">
          <p className="-mt-2 mb-3.5 text-[var(--muted)]">
            <Plate v={pick.car.plate} /> · {pick.part} · {p.tasks.find((t) => t.key === pick.cell.process)?.label} 시작 · {me?.name}
          </p>
          <div className="grid grid-cols-3 gap-2.5">
            {[...p.places]
              .sort((a, b) => Number(b.id === (p.zones[pick.cell.process] ?? pick.cell.placeId)) - Number(a.id === (p.zones[pick.cell.process] ?? pick.cell.placeId)))
              .map((pl) => {
                const def = pl.id === (p.zones[pick.cell.process] ?? pick.cell.placeId);
                return (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => {
                      const { car, cell, before } = pick;
                      setPick(null);
                      submit("start", car, cell, pl.id, before ?? []);
                    }}
                    className={`flex h-24 flex-col items-center justify-center gap-1 rounded-xl border-2 text-[22px] font-bold ${def ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line-strong)] bg-[var(--surface-2)]"}`}
                  >
                    {pl.name}
                    <span className="text-[13px] font-medium text-[var(--muted)]">{def ? `${p.tasks.find((t) => t.key === pick.cell.process)?.label} 기본 구역` : (busyAt.get(pl.id) ?? "비어 있음")}</span>
                  </button>
                );
              })}
          </div>
          <p className="mt-3.5 text-[13px] text-[var(--muted)]">누르면 바로 시작. 작업별 기본 구역은 설정 › 작업장 태블릿</p>
        </Dialog>
      )}

      {faceFor && (
        <Dialog title={`${faceFor.w.name} 얼굴 확인`} sub="화면 가운데 동그라미에 얼굴을 비추세요" onClose={() => setFaceFor(null)} width="max-w-[480px]">
          <FaceCheck
            worker={faceFor.w.id}
            t0={faceFor.t0}
            fails={p.faceFails}
            stream={camOn}
            onPass={() => {
              setFaceFor(null);
              router.refresh();
            }}
            onPin={() => {
              const w = faceFor.w;
              setFaceFor(null);
              setPinFor({ w, afterFace: true });
            }}
          />
        </Dialog>
      )}

      {enrolling && (
        <Dialog title="🙂 얼굴 등록" sub="이 태블릿 카메라로 등록합니다(얼굴 등록은 여기서만)" onClose={() => setEnrolling(false)} width="max-w-[560px]">
          <FaceSetup
            workers={p.workers}
            faceIds={p.faceIds}
            onClose={() => setEnrolling(false)}
            onDone={(r) => {
              setEnrolling(false);
              setMsg({ ok: r.ok, text: r.msg });
              router.refresh();
            }}
          />
        </Dialog>
      )}

      {pinFor && (
        <Dialog title={`${pinFor.w.name} PIN`} sub={pinFor.afterFace ? "얼굴이 맞지 않아 PIN 으로 확인합니다" : undefined} onClose={() => setPinFor(null)}>
          <form action={pickWorkerAction} className="flex gap-2">
            <input type="hidden" name="worker" value={pinFor.w.id} />
            {pinFor.afterFace && <input type="hidden" name="afterFace" value="1" />}
            <div className="flex-1">
              <PasswordField help="lock.pin" name="pin" label="PIN" required autoComplete="off" />
            </div>
            <button className="h-12 self-end rounded-lg bg-[var(--accent)] px-5 font-bold text-[var(--accent-fg)]">확인</button>
          </form>
        </Dialog>
      )}

      {gear && (
        <Dialog title="앱 설정" sub={p.phone ? "이 휴대폰" : "이 태블릿"} onClose={() => setGear(false)} width="max-w-[940px]">
          <div className="mb-3 flex flex-wrap items-center gap-3.5 rounded-xl border-2 border-[var(--accent)] bg-[var(--accent-soft)] p-3.5">
            <span className="text-[30px]">📲</span>
            <div className="min-w-[12rem] flex-1">
              <b className="text-lg">홈 화면에 설치</b>
              <p className="text-[13px] text-[var(--muted)]">홈 화면 아이콘으로 열고, 주소창·상태 줄 없이 전체 화면 · {standalone ? "설치됨 ✓" : "아직 설치 안 됨"}</p>
            </div>
            {!standalone &&
              (installEvt ? (
                <button type="button" onClick={() => installEvt.prompt().then(() => setInstallEvt(null))} className="h-12 rounded-xl bg-[var(--accent)] px-[22px] text-[17px] font-bold text-[var(--accent-fg)]">
                  설치
                </button>
              ) : (
                <span className="basis-full text-xs text-[var(--muted)] sm:basis-auto sm:max-w-60">크롬 메뉴(⋮) › &apos;홈 화면에 추가&apos;, 아이패드는 공유 › &apos;홈 화면에 추가&apos;</span>
              ))}
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-x-[18px] gap-y-2">
            <span className="flex items-center gap-2">
              <span className="text-[var(--muted)]">화면</span>
              <Seg
                value={look.theme}
                onPick={(v) => setLook({ ...look, theme: v as Look["theme"] })}
                options={[
                  ["light", "☀ 밝게"],
                  ["dark", "☾ 어둡게"],
                  ["system", "◐ 기기 따라"],
                ]}
              />
            </span>
            <span className="flex items-center gap-2">
              <span className="text-[var(--muted)]">글자</span>
              <Seg
                value={look.font}
                onPick={(v) => setLook({ ...look, font: v as Look["font"] })}
                options={[
                  ["s", "가−"],
                  ["m", "보통"],
                  ["l", "가+"],
                ]}
              />
            </span>
            <span className="flex items-center gap-2">
              <span className="text-[var(--muted)]">알림 소리</span>
              <Toggle on={look.sound} onClick={() => setLook({ ...look, sound: !look.sound })} />
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {!p.phone && (
              <>
                <Fixed title="작업장 태블릿" sub="출근한 작업자 이름 줄로 시작, 이름만 고름" on />
                <Fixed title={`이름 고른 뒤 본인 확인 · ${VERIFY_LABEL[p.verify]}`} sub={p.verify === "face" ? `얼굴이 ${p.faceFails}번 안 맞으면 PIN(잠금 화면 PIN과 같음)` : "PIN 은 잠금 화면 PIN과 같음"} on={p.verify !== "none"} />
                <Fixed title={`손 안 대면 이름 풀림 · ${p.idleMin}분`} sub="작업자 선택이 풀리고 이름 줄로" on />
              </>
            )}
            <div className="flex items-center gap-3 rounded-[10px] border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2.5">
              <div className="flex-1">
                <div className="text-base font-semibold">화면 안 꺼짐</div>
                <p className="text-[12.5px] text-[var(--muted)]">앱이 열려 있는 동안 화면을 켜 둠 · {p.phone ? "이 휴대폰만" : "이 태블릿만"}</p>
              </div>
              <Toggle on={awake} onClick={() => setAwake(!awake)} />
            </div>
            {!p.phone && <Fixed title="전체 화면" sub="주소창 없이 화면 가득" on={p.fullscreen} />}
            {!p.phone && p.verify === "face" && (
              <button
                type="button"
                onClick={() => {
                  setGear(false);
                  setEnrolling(true);
                }}
                className="flex items-center gap-3 rounded-[10px] border-2 border-[var(--accent)] bg-[var(--accent-soft)] px-3.5 py-2.5 text-left"
              >
                <span className="text-[26px]">🙂</span>
                <span className="flex-1">
                  <span className="block text-base font-semibold">얼굴 등록</span>
                  <span className="block text-[12.5px] text-[var(--muted)]">이름 → PIN → 동의 → 세 번 찍기 · 등록 {p.faceIds.length}명</span>
                </span>
              </button>
            )}
          </div>
          <p className={p.phone ? "hidden" : "mt-3 text-[13px] text-[var(--muted)]"}>
            이름·PIN·이름 풀림·전체 화면은 대표·공장장이{" "}
            <a href="/settings/tablet" className="text-[var(--accent)] underline">
              설정 › 작업장 태블릿
            </a>
            에서 고칩니다 · 화면·글자 크기·알림 소리·화면 안 꺼짐은 누구나 ·{" "}
            <button type="button" onClick={() => document.exitFullscreen?.().catch(() => {})} className="underline">
              전체 화면 나가기
            </button>
          </p>
        </Dialog>
      )}
      {/* 안내 띠: 목록을 밀지 않게 화면 아래에 떴다 사라짐(대표 2026-12-11 스크롤 튐) */}
      {msg && (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-[99] flex justify-center px-4">
          <p role="status" className={`max-w-[90%] rounded-xl border-2 bg-[var(--surface)] px-4 py-2 text-[15px] font-semibold shadow-lg ${msg.ok ? "border-[var(--ok)]" : "border-[var(--danger)] text-[var(--danger)]"}`}>
            {msg.text}
          </p>
        </div>
      )}
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded-full border px-2 py-0.5 text-xs" style={on ? { background: "var(--accent-soft)", color: "var(--accent)", borderColor: "var(--accent)" } : { borderColor: "var(--line)", color: "var(--muted)" }}>
      {children}
    </button>
  );
}

function Sq({ bg, border }: { bg?: string; border?: boolean }) {
  return <span className="inline-block size-3.5 rounded-[3px]" style={border ? { border: "2px solid var(--accent)" } : { background: bg }} />;
}

/** 차 줄 오른쪽: 테크베이 차 = 결과보고서(요 N건 · 미입력 N), 일반 고객 차 = 사진 */
function SideButton({ car, me, onOpen }: { car: TCar; me: boolean; onOpen: () => void }) {
  const r = car.report;
  const techbay = r?.techbay ?? car.rsc;
  return (
    <button
      type="button"
      disabled={!me}
      onClick={onOpen}
      className="flex h-[72px] w-[108px] flex-none flex-col items-center justify-center gap-0.5 self-center whitespace-nowrap rounded-xl border font-bold disabled:opacity-40"
      style={techbay ? { background: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--accent)", fontSize: 17 } : { background: "var(--surface-2)", borderColor: "var(--line-strong)", fontSize: 16 }}
      title={me ? undefined : "맨 위에서 이름을 먼저 고르세요"}
    >
      {techbay ? (
        <>
          결과 보고서
          {/* 상품화 완료(대표 2026-12-11): 잠긴 차는 미입력 대신 '상품화 완료' */}
          <span className="text-[11px] font-medium" style={{ color: r?.done ? "var(--ok)" : "var(--muted)" }}>{r?.done ? "✓ 상품화 완료" : r ? `요 ${r.items}건 · 미입력 ${r.none}` : "요청 줄 확인 전"}</span>
        </>
      ) : (
        <>
          {/* 아이콘 없음(대표 2026-12-12) */}
          <span>수리 보고서</span>
          <span className="text-[11px] font-medium text-[var(--muted)]">사진{r?.media ? ` ${r.media}` : ""}</span>
        </>
      )}
    </button>
  );
}

function Row({ no, car, part, tag, cells, color, onTap, onUndo }: { no: number; car: TCar; part: string; tag?: string | null; cells: (TCell | null)[]; color: (n: string | null) => string; onTap: (car: TCar, c: TCell, part: string) => void; onUndo: (c: TCell) => void }) {
  // 시작 확인 창 등에 보일 이름: 같은 이름 파츠면 맡은 요청 글까지(대표 2026-12-12)
  const full = tag ? `${part} · ${tag}` : part;
  return (
    <>
      {/* 앞 작은 원숫자 = 차 안 줄 차례(휴대폰과 같게) */}
      <b className="flex min-w-0 flex-col justify-center text-base leading-tight">
        <span className="truncate">
          <span className="text-xs font-semibold">{circled(no)}</span> {part}
        </span>
        {tag && <span className="truncate text-xs font-normal text-[var(--muted)]">{tag}</span>}
      </b>
      {cells.map((c, i) => (c ? <Cell key={c.id} car={car} part={full} c={c} color={color} onTap={onTap} onUndo={onUndo} /> : <div key={i} className="h-12 rounded-[9px]" style={{ border: "2px solid var(--line-strong)" }} aria-hidden />))}
    </>
  );
}

/** 길게 누르기 = 되돌리기(확인 창을 거침, 대표 2026-12-13). 태블릿 칸·사무실 보드 칸 같음 */
function useHold(c: TCell, part: string, onUndo: (c: TCell) => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const long = useRef(false);
  const down = () => {
    long.current = false;
    if (!c.undo) return;
    timer.current = setTimeout(async () => {
      long.current = true;
      // 길게 눌러 되돌리기는 모두 확인 창을 거친다(대표 2026-12-13)
      const what = `${part} ${processLabel(c.process)}`;
      const msg =
        c.state === "done"
          ? c.process === "parts"
            ? `${what}${josa(what, "을")} 대기로 되돌릴까요?\n부품 도착 기록이 취소됩니다.`
            : `${what} 끝을 되돌릴까요?\n작업 중으로 돌아갑니다(시작 시각·작업자는 그대로, 끝 시각·걸린 시간만 지움). 기록이 남습니다.`
          : `${what}${josa(what, "을")} 대기로 되돌릴까요?\n시작이 취소되고, 그 시작 시각은 작업 시간에서 빠집니다.`;
      if (await askConfirm(msg, { ok: c.state === "done" && c.process !== "parts" ? "끝 되돌리기" : "대기로 되돌리기" })) onUndo(c);
    }, 700);
  };
  const up = () => {
    if (timer.current) clearTimeout(timer.current);
  };
  return { long, props: { onPointerDown: down, onPointerUp: up, onPointerLeave: up, onContextMenu: (e: React.MouseEvent) => e.preventDefault() } };
}

/** 칸(시안 2번 그대로): 끝 = 초록+✓, 작업 중 = 노랑+걸린 시간, 대기 = 파란 테두리(+기다린 시간), 역량 밖 = 어둡게+🔒. 테크베이·일반 구분 없음 */
function Cell({ car, part, c, color, onTap, onUndo, small = false }: { car: TCar; part: string; c: TCell; color: (n: string | null) => string; onTap: (car: TCar, c: TCell, part: string) => void; onUndo: (c: TCell) => void; small?: boolean }) {
  const { long, props: holdProps } = useHold(c, part, onUndo);
  // 테크베이 차와 일반 차 칸을 구분하지 않는다(대표 2026-12-12 "구분 두지 마라"): 점선 없이 모두 실선
  const dash = "solid";
  const style: React.CSSProperties =
    c.state === "done"
      ? { background: lookNow().progress.done, color: "#d9ffe7", border: `2px ${dash} ${lookNow().progress.done}` }
      : c.state === "now"
        ? { background: lookNow().progress.doing, color: "#2a1a00", border: `2px solid ${lookNow().progress.doing}`, ...(c.mine ? { outline: "3px solid var(--accent)", outlineOffset: 1 } : {}) }
        : { background: MINE_BG, border: `2px ${dash} var(--accent)` };
  const ink = c.state === "now" ? "#2a1a00" : "#d9ffe7";
  return (
    <button
      type="button"
      {...holdProps}
      onClick={() => {
        if (long.current) return;
        onTap(car, c, part);
      }}
      className={`relative flex min-w-0 flex-col items-center justify-center gap-px overflow-hidden rounded-[9px] h-12`}
      style={style}
      title={c.mark === "app" ? "앱만: 관제에 없는 작업(우리 앱에만 기록, 관제로 안 보냄)" : c.mark === "rsc" ? "관제만: 견적에는 없고 관제에만 있는 작업" : c.locked ? "누를 수 없는 칸" : c.undo ? (c.process === "parts" && c.state === "done" ? "길게 누르면 대기로 되돌림(부품 도착 취소)" : c.state === "done" ? "길게 누르면 끝 되돌리기(작업 중으로)" : "길게 누르면 대기로 되돌림") : undefined}
    >
      {/* 누를 수 없는 칸은 어둡게 덮되, 앱만·관제만 삼각형과 자물쇠는 덮개 위에 그대로 밝게(대표 2026-12-15 "흐린 칸에서 색 표시가 잘 안 보인다") */}
      {c.locked && <span aria-hidden className="pointer-events-none absolute inset-0 z-[1]" style={{ background: "rgba(0,0,0,.58)" }} />}
      {/* 앱만·관제만 모두 오른쪽 위 모서리 삼각형, 색으로 가름(설정 › 수리 방법 › 그림 색·모양, 대표 2026-12-15) */}
      {(c.mark === "app" || c.mark === "rsc") && <span aria-label={c.mark === "app" ? "앱만" : "관제만"} className="absolute right-0 top-0 z-[2] size-0" style={{ borderTop: `18px solid ${lookNow().marks[c.mark]}`, borderLeft: "18px solid transparent" }} />}
      {c.locked && <span className={`absolute left-1 top-px z-[2] ${small ? "text-xs" : "text-[10px]"}`}>🔒</span>}
      {/* 차 전체 줄의 차 단위 작업 이름(외주·보정·재작업) */}
      {/* 차 전체 줄의 차 단위 작업 이름(외주·보정·재작업): 시간과 겹치지 않게 글 흐름 안에 */}
      {c.state === "wait" ? (
        <>
          {c.label && <span className="text-[13px] font-bold leading-tight" style={{ color: "#9fc3ff" }}>{c.label}</span>}
          {c.waitMin != null && c.waitMin >= 30 && <span className={`${small ? "text-[15px]" : "text-[13px]"} font-semibold tabular-nums`} style={{ color: "#9fc3ff" }}>{clockText(c.waitMin)}</span>}
        </>
      ) : small ? (
        // 휴대폰(시안 5번): 걸린 시간 위·이름 아래, 자리 없음. 글씨 12px 이상(휴대폰 점검 2026-12-11)
        <span className="flex w-full flex-col items-center gap-1 px-0.5">
          {/* ✓ 없이 끝난 칸도 걸린 시간(대표 2026-12-12) — 끝은 초록 바탕으로 구별 */}
          {(c.mins != null || c.label) && (
            <span className="flex items-baseline gap-px whitespace-nowrap leading-none tracking-tighter">
              {c.label && <span className="text-[11px] font-bold">{c.label}</span>}
              {c.mins != null && <span className={`${c.label ? "text-[13px]" : "text-[15px]"} font-extrabold tabular-nums`}>{clockText(c.mins)}</span>}
            </span>
          )}
          {c.who && (
            <span className="inline-block h-[18px] max-w-full truncate whitespace-nowrap rounded-full px-1 text-xs font-bold leading-[18px] tracking-tighter text-white" style={{ background: "#0f1115" }}>
              {c.who}
            </span>
          )}
        </span>
      ) : (
        // 시간은 늘 다 보이게: 긴 장소(샌딩룸#12…)는 장소만 …로 줄인다(대표 2026-12-15 "시간 잘리는 건 왜?")
        <span className="flex min-w-0 max-w-full items-center gap-2 px-1">
          {c.label && <span className="shrink-0 text-[13px] font-bold leading-none">{c.label}</span>}
          <span className="shrink-0 text-2xl font-extrabold leading-none tabular-nums">{c.mins != null ? clockText(c.mins) : ""}</span>
          {c.who && (
            <span className="flex min-w-0 flex-col items-start gap-0.5">
              <span className="inline-block h-[18px] max-w-full truncate rounded-full px-1.5 text-xs font-bold leading-[18px] text-white" style={{ background: "#0f1115" }}>
                {c.who}
              </span>
              {c.place && <span className="max-w-full truncate text-[11px] font-medium leading-none" style={{ color: ink }} title={c.place}>{c.place}</span>}
            </span>
          )}
        </span>
      )}
    </button>
  );
}

function Seg({ value, options, onPick }: { value: string; options: [string, string][]; onPick: (v: string) => void }) {
  return (
    <span className="inline-flex overflow-hidden rounded-[10px] border border-[var(--line-strong)]">
      {options.map(([v, l]) => (
        <button key={v} type="button" onClick={() => onPick(v)} className={`px-3.5 py-2 text-[15px] font-semibold ${value === v ? "bg-[var(--accent)] text-[var(--accent-fg)]" : ""}`}>
          {l}
        </button>
      ))}
    </span>
  );
}

function Toggle({ on, onClick }: { on: boolean; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} disabled={!onClick} className="relative h-[30px] w-[52px] shrink-0 rounded-full transition-colors" style={{ background: on ? lookNow().progress.done : "#3a414b" }} aria-pressed={on}>
      <span className="absolute top-[3px] size-6 rounded-full bg-white transition-all" style={{ left: on ? 25 : 3 }} />
    </button>
  );
}

function Fixed({ title, sub, on }: { title: string; sub: string; on: boolean }) {
  return (
    <div className="flex items-center gap-3 rounded-[10px] border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2.5">
      <div className="flex-1">
        <div className="text-base font-semibold">{title}</div>
        <p className="text-[12.5px] text-[var(--muted)]">{sub}</p>
      </div>
      <Toggle on={on} />
    </div>
  );
}

function Dialog({ title, sub, onClose, children, width = "max-w-3xl" }: { title: string; sub?: string; onClose: () => void; children: React.ReactNode; width?: string }) {
  useBackClose(true, onClose); // 휴대폰 뒤로 단추 = 창 닫기
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  // 닫기 단추 없이 ×, 창 밖을 눌러도 닫힘(대표 2026-12-10)
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div className={`w-full ${width} rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] p-5`} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="mb-3.5 flex items-center gap-2.5">
          <b className="text-[22px] font-extrabold">{title}</b>
          {sub && <span className="text-sm text-[var(--muted)]">{sub}</span>}
          <span className="flex-1" />
          <button type="button" onClick={onClose} className="grid size-11 place-items-center rounded-[10px] border border-[var(--line)] bg-[var(--surface-2)] text-[22px]" aria-label="닫기">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** 아래에서 올라오는 창(휴대폰 장소 고르기, 시안 5번). 창 밖을 누르면 닫힘 */
function Sheet({ onClose, children, label = "어디서 하나요?" }: { onClose: () => void; children: React.ReactNode; label?: string }) {
  useBackClose(true, onClose);
  return (
    <div className="fixed inset-0 z-[90] bg-black/55" onClick={onClose}>
      <div className="absolute inset-x-0 bottom-0 rounded-t-[18px] border-t border-[var(--line-strong)] bg-[var(--surface)] p-4 pb-6" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={label}>
        {children}
      </div>
    </div>
  );
}

/** 차를 맨 위로 옮기기(휴대폰·태블릿 같음, 대표 2026-12-12): ●N = 내 작업 중 칸이 있는 차를 차례로, 열 제목 = 그 작업 대기 칸이 있는 차를 차례로 */
function useJump(cars: TCar[], tasks: { key: string; label: string }[], say: (text: string) => void) {
  // 내 작업 중 칸(대표 2026-12-12 "이름 뒤 ● 이어서 작업 중 숫자, 누르면 해당 차량이 상단으로"): 숫자 = 칸 수, 누를 때마다 그 칸이 있는 다음 차를 맨 위로
  const nowCells = cars.flatMap((car) => car.rows.flatMap((r) => r.cells.filter((c): c is TCell => !!c && c.state === "now" && c.mine)));
  const nowCars = cars.filter((car) => car.rows.some((r) => r.cells.some((c) => c?.state === "now" && c.mine)));
  const nowAt = useRef(0);
  // 차를 맨 위로: 뒤쪽 차도 맨 위까지 오르게 목록 끝에 빈 자리를 잠깐 둔다(맨 위로 다시 올리면 없어짐)
  const listRef = useRef<HTMLDivElement | null>(null);
  const [tail, setTail] = useState(0);
  const away = useRef(false);
  const toTop = (id: string) => {
    const box = listRef.current;
    const el = document.getElementById(`car-${id}`);
    if (!el) return;
    // 사무실 보드(PC): 목록 상자 없이 화면이 스크롤 → 그 차를 화면 가운데로
    if (!box) return el.scrollIntoView({ behavior: "smooth", block: "center" });
    // 뒤쪽 차: 그 차 아래 남은 높이가 화면보다 작으면 모자란 만큼 빈 자리
    const below = box.scrollHeight - tail - (el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop);
    setTail(Math.max(0, box.clientHeight - below));
    // 빈 자리가 화면에 그려진 뒤 옮긴다
    setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "start" }), 40);
  };
  const goNow = () => {
    if (!nowCars.length) return;
    const car = nowCars[nowAt.current % nowCars.length];
    nowAt.current++;
    toTop(car.id);
  };
  // 열 제목 누르기(대표 2026-12-12 "해당 공정 대기 중인 첫 차량으로 스크롤"): 그 작업 대기 칸이 있는 차를 맨 위로, 또 누르면 다음 차
  const waitAt = useRef<{ key: string; i: number }>({ key: "", i: 0 });
  const goWait = (t: { key: string; label: string }) => {
    const idx = tasks.findIndex((x) => x.key === t.key);
    const hit = cars.filter((car) => car.rows.some((r) => r.cells[idx]?.state === "wait"));
    if (!hit.length) return say(`${t.label} 대기 중인 차가 없습니다`);
    const i = waitAt.current.key === t.key ? waitAt.current.i % hit.length : 0;
    waitAt.current = { key: t.key, i: i + 1 };
    toTop(hit[i].id);
  };
  // 검사 대기(대표 2026-12-15 "장착 오른쪽에 대기(n), 누르면 순서대로 순환", 12-16 "검사 대기로 변경"): 칸은 다 끝나고 상품화 완료·최종 검사를 기다리는 차
  const checkCars = cars.filter((car) => car.checkWait);
  const checkAt = useRef(0);
  const goCheck = () => {
    if (!checkCars.length) return say("검사 대기 중인 차가 없습니다");
    const car = checkCars[checkAt.current % checkCars.length];
    checkAt.current++;
    toTop(car.id);
  };
  // 빈 자리는 손으로 맨 위까지 다시 올리면 없앤다(옮기는 중 처음 몇 px는 무시)
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const y = e.currentTarget.scrollTop;
    if (y > 40) away.current = true;
    else if (tail && away.current && y < 8) {
      away.current = false;
      setTail(0);
    }
  };
  return { nowCells, goNow, goWait, checkCars, goCheck, toTop, listRef, tail, onScroll };
}

/** 휴대폰 '내 작업'(시안 5번, 대표 2026-12-10 고침): 맨 위 줄(대표 2026-12-12: ☰ 메뉴 · 이름 · ●내 작업 중 수 · 🔍 · 알림 · ⚙), 출근해야 칸이 켜짐,
 *  차마다 카드 한 장(차량번호·차종·컬러코드·출고 한 줄 + 오른쪽 카메라 아이콘), 파츠×작업 칸. 열 제목은 바탕색만, 입 모양 없음 */
function PhoneBody(p: {
  cars: TCar[];
  allCars: TCar[];
  out: { day: string; done: number; ready?: number };
  total: number;
  all: boolean;
  setAll: (v: boolean) => void;
  tasks: { key: string; label: string; level: JamLevel | null }[];
  punch: Punch;
  mine: MineData;
  name: string;
  sub: string;
  blocked: boolean;
  say: (text: string) => void;
  color: (n: string | null) => string;
  onTap: (car: TCar, c: TCell, part: string) => void;
  onUndo: (car: TCar, c: TCell) => void;
  onEst: (car: TCar) => void;
  onReport: (car: TCar) => void;
  onGear: () => void;
}) {
  const [me, setMe] = useState<null | "home" | "notice" | "tasks">(null);
  // 차량번호 거르기(대표 2026-12-12 "돋보기 버튼 숫자패드만 차량번호 거르기"): 숫자만, 번호판 숫자에 들어 있으면 보임
  const [find, setFind] = useState<string | null>(null);
  const digits = (find ?? "").replace(/\D/g, "");
  const cars = digits ? p.cars.filter((c) => c.plate.replace(/\D/g, "").includes(digits)) : p.cars;
  const { nowCells, goNow, goWait, listRef, tail, onScroll } = useJump(cars, p.tasks, p.say);
  // 출고 배지(대표 2026-12-12): 누를 때마다 오늘 출고(녹색, 오늘 출고 처리 끝낸 차) → 오늘 예정(파랑, 진행 중 출고일 오늘)
  // → 출고 지연(빨강, 진행 중 출고일 지남) → 작업 진행(노랑, 공정 진행 중인 차 전체, 대표 2026-12-13). 지연 차가 있으면 어느 칸이든 빨간 점. 마지막 고른 칸은 이 기기에 기억
  const today = p.out.day;
  const [kind, setKind] = useState(0);
  useEffect(() => {
    const v = Number(localStorage.getItem("mine.outBadge"));
    if (v >= 0 && v < 4) setKind(v);
  }, []);
  const late = today ? p.allCars.filter((c) => c.due && c.due < today).length : 0;
  const badge = [
    // 출고 대기/완료(대표 2026-12-13): 합격하고 아직 안 나간 차 / 오늘 출고 끝낸 차
    { label: "출고", n: (p.out.ready ?? 0) + p.out.done, show: `${p.out.ready ?? 0}+${p.out.done}`, bg: "#1e7a4a", fg: "#fff", say: `출고 대기 ${p.out.ready ?? 0}대 · 오늘 출고 완료` },
    { label: "예정", n: today ? p.allCars.filter((c) => c.due === today).length : 0, bg: "#2f6fdb", fg: "#fff", say: "오늘 출고 예정인 진행 중 차" },
    { label: "지연", n: late, bg: "#c8372d", fg: "#fff", say: "출고일 지난 진행 중 차" },
    { label: "작업", n: p.allCars.length, bg: "#f0b45a", fg: "#2a1a00", say: "공정이 아직 안 끝난 차 전체" },
  ];
  const nextKind = () => {
    const k = (kind + 1) % 4;
    setKind(k);
    try {
      localStorage.setItem("mine.outBadge", String(k));
    } catch {}
  };
  const bd = badge[kind];
  return (
    <>
      {/* 맨 위 줄(대표 2026-12-12): 메뉴 맨 앞 · 이름 앞 ● = 지금 작업 중(노랑)/아님(회색), 출퇴근 시각은 뺌 · 돋보기 · 알림 · ⚙. 바탕은 화면 색을 따름 */}
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-[var(--line)] bg-[var(--surface)] px-1.5">
        <button type="button" onClick={() => setMe("home")} className="grid size-9 shrink-0 place-items-center text-xl" aria-label="내 메뉴·출퇴근">
          ☰
        </button>
        <b className="min-w-0 truncate text-base">{p.name}</b>
        <button type="button" onClick={goNow} disabled={!nowCells.length} className="flex h-9 shrink-0 items-center gap-1 px-1 text-[15px] font-bold tabular-nums" style={{ color: "var(--warn)" }} aria-label={nowCells.length ? `내가 작업 중인 칸 ${nowCells.length}개 · 누르면 그 칸으로` : "작업 중인 칸 없음"}>
          <span className="size-2.5 rounded-full" style={{ background: nowCells.length ? "var(--warn)" : "var(--line-strong)" }} />
          {nowCells.length > 0 && nowCells.length}
        </button>
        <span className="flex min-w-0 flex-1 justify-center">
          <button
            type="button"
            onClick={nextKind}
            className="relative flex h-7 shrink-0 items-center gap-1 rounded-full px-3 text-[13px] font-bold tabular-nums"
            style={{ background: bd.bg, color: bd.fg }}
            aria-label={`${bd.say} ${bd.n}대${late && kind !== 2 ? ` · 출고 지연 ${late}대` : ""} · 누르면 다음 숫자`}
          >
            {bd.label} <span className="text-[15px]">{"show" in bd ? bd.show : bd.n}</span>
            {late > 0 && kind !== 2 && <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-[var(--surface)]" style={{ background: "#e5484d" }} />}
          </button>
        </span>
        <button type="button" onClick={() => setFind(find == null ? "" : null)} className={`grid size-9 shrink-0 place-items-center rounded-lg text-xl ${find != null ? "bg-[var(--accent-soft)]" : ""}`} aria-label="차량번호 찾기">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d="M15.5 15.5 21 21" />
          </svg>
        </button>
        {p.mine.tasks.length > 0 && (
          <button type="button" onClick={() => setMe("tasks")} className="relative grid size-9 place-items-center text-xl" aria-label={`받은 업무지시 ${p.mine.tasks.length}건`}>
            📋
            <span className="absolute right-0 top-0.5 grid h-4 min-w-4 place-items-center rounded-full px-[3px] text-[10px] font-extrabold" style={{ background: "var(--warn)", color: "#2a1a00" }}>{p.mine.tasks.length}</span>
          </button>
        )}
        <button type="button" onClick={() => setMe("notice")} className="relative grid size-9 place-items-center text-xl" aria-label={`알림 ${p.mine.unread}건`}>
          🔔
          {p.mine.unread > 0 && <span className="absolute right-0 top-0.5 grid h-4 min-w-4 place-items-center rounded-full px-[3px] text-[10px] font-extrabold" style={{ background: "var(--danger)", color: "#fff" }}>{p.mine.unread}</span>}
        </button>
        <button type="button" onClick={p.onGear} className="grid size-9 place-items-center text-xl text-[var(--muted)]" aria-label="앱 설정">
          <Gear />
        </button>
      </div>
      {find != null && (
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--line)] bg-[var(--surface)] px-2 py-1.5">
          <input
            type="search"
            autoFocus
            inputMode="numeric"
            pattern="[0-9]*"
            value={find}
            onChange={(e) => setFind(e.target.value.replace(/\D/g, ""))}
            placeholder="차량번호 숫자"
            className="h-10 min-w-0 flex-1 rounded-full border border-[var(--line-strong)] bg-[var(--surface-2)] px-4 text-base tabular-nums select-text"
            aria-label="차량번호 숫자"
          />
          <span className="shrink-0 text-sm text-[var(--muted)]">{cars.length}대</span>
          <button type="button" onClick={() => setFind(null)} className="grid size-9 shrink-0 place-items-center text-xl text-[var(--muted)]" aria-label="찾기 닫기">
            ×
          </button>
        </div>
      )}
      {/* 열 제목 고정 줄(대표 2026-12-12 "열 제목을 차마다 두지 않고 상단에 고정"): 원활·주의·정체 바탕색만(입 모양 없음). 좌우 여백 = 차 카드 안쪽 칸 자리(6+1+8px) */}
      {p.cars.length > 0 && (
        <div className="grid shrink-0 items-center gap-x-1 border-b border-[var(--line)] px-[15px] py-1.5" style={{ gridTemplateColumns: `repeat(${p.tasks.length}, minmax(0,1fr))` }}>
          {p.tasks.map((t) => (
            <button key={t.key} type="button" onClick={() => goWait(t)} className="rounded-md py-1 text-center text-[13px] font-bold" style={t.level ? { background: PHONE_LEVEL_BG[t.level] } : undefined} aria-label={`${t.label}${t.level ? ` · ${LEVEL_WORD[t.level]}` : ""} · 누르면 ${t.label} 대기 중인 차로`}>
              {t.label}
            </button>
          ))}
        </div>
      )}
      <div ref={listRef} onScroll={onScroll} className="min-h-0 flex-1 space-y-2 overflow-y-auto p-1.5 pb-6">
        {p.blocked && (
          <div className="flex items-center gap-2 rounded-xl border border-[var(--warn)] px-3 py-2.5" style={{ background: "var(--warn-soft)" }}>
            <span className="flex-1 text-sm">{p.punch.punched && !p.punch.open ? "오늘은 퇴근했습니다. 칸은 내일 출근 뒤에 누릅니다" : "출근해야 칸을 누를 수 있습니다"}</span>
            {!p.punch.punched && (
              <form action={punchInAction}>
                <input type="hidden" name="back" value="/work/mine" />
                <button className="h-10 rounded-xl bg-[var(--accent)] px-[18px] text-[15px] font-bold text-[var(--accent-fg)]">출근</button>
              </form>
            )}
          </div>
        )}
        {cars.length === 0 && <p className="py-12 text-center text-[var(--muted)]">{digits ? `'${digits}'${josa(digits, "이")} 들어간 차가 없습니다` : p.total ? "지금 내가 할 수 있는 차가 없습니다" : "진행 중인 파츠×작업 지시서가 없습니다"}</p>}
        {cars.map((car) => {
          const r = car.report;
          const techbay = r?.techbay ?? car.rsc;
          const left = techbay && r && !r.done ? r.none : 0;
          return (
            <section key={car.id} id={`car-${car.id}`} className="scroll-mt-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2" style={p.blocked ? { filter: "brightness(.5) saturate(.6)" } : undefined}>
              {/* 한 줄: 차량번호(누르면 견적 항목) · 차종(제조사·연식 뺌) · 컬러코드 · 출고, 오른쪽 카메라 */}
              {/* 차량번호 줄 따라오기(대표 2026-12-12): 그 차 파츠 줄이 다 지나갈 때까지 맨 위에 붙어 있다가, 다음 차가 오면 같이 밀려 올라감(sticky, 카드 안에서만) */}
              <div className="sticky -top-1.5 z-[5] -mx-2 -mt-2 mb-0.5 flex items-center gap-1.5 whitespace-nowrap rounded-t-xl border-b border-transparent bg-[var(--surface)] px-2 pb-1.5 pt-2">
                <button type="button" onClick={() => p.onEst(car)} className="shrink-0 text-[17px] font-bold" title="견적 항목 보기(금액 없음)">
                  <Plate v={car.plate} />
                </button>
                {car.model && (
                  <span className="min-w-0 truncate text-xs" title={car.model}>
                    {shortModel(car.model)}
                  </span>
                )}
                {car.colorCode && (
                  <>
                    <span className="text-xs text-[var(--muted)]">·</span>
                    <b className="shrink-0 text-xs">{car.colorCode}</b>
                  </>
                )}
                <span className={`shrink-0 text-xs ${car.late ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}>· 출고 {dueText(car.due)}</span>
                <span className="flex-1" />
                <button
                  type="button"
                  onClick={() => p.onReport(car)}
                  className="relative grid h-[30px] w-[34px] shrink-0 place-items-center rounded-lg border"
                  style={techbay ? { background: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--accent)" } : { background: "var(--surface-2)", borderColor: "var(--line-strong)" }}
                  aria-label={techbay ? `결과 보고서${r?.done ? " · 상품화 완료" : r ? ` · 요 ${r.items}건 · 미입력 ${r.none}` : ""}` : `수리 보고서${r?.media ? ` ${r.media}장` : ""}`}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                    <path d="M3 8h4l2-3h6l2 3h4v11H3z" />
                    <circle cx="12" cy="13" r="4" />
                  </svg>
                  {techbay && r?.done && <span className="absolute -right-1.5 -top-1.5 grid size-4 place-items-center rounded-full text-[10px] font-extrabold text-white" style={{ background: "var(--ok)" }} aria-hidden>✓</span>}
                  {left > 0 && <span className="absolute -right-1.5 -top-1.5 grid h-4 min-w-4 place-items-center rounded-full px-[3px] text-[10px] font-extrabold" style={{ background: "var(--warn)", color: "#2a1a00" }}>{left}</span>}
                </button>
              </div>
              {/* 칸 크게(휴대폰 점검 2026-12-11): 파츠 이름 열(62px)을 없애고 이름은 줄 위 한 줄로 → 작업 칸이 폭을 다 씀. 열 제목은 맨 위 고정 줄 하나(대표 2026-12-12) */}
              <div className="grid items-center gap-x-1" style={{ gridTemplateColumns: `repeat(${p.tasks.length}, minmax(0,1fr))` }}>
                {car.rows.map((row, i) => (
                  <PhoneRow key={row.part} no={i + 1} car={car} part={row.part} tag={row.tag} cells={row.cells} color={p.color} onTap={p.onTap} onUndo={(c) => p.onUndo(car, c)} />
                ))}
              </div>
            </section>
          );
        })}
        {p.total > p.cars.length || p.all ? (
          <button type="button" onClick={() => p.setAll(!p.all)} className="w-full rounded-xl border border-dashed border-[var(--line-strong)] py-2.5 text-sm text-[var(--muted)]">
            {p.all ? "내가 할 수 있는 차만 보기" : `전체 차 보기(${p.total}대)`}
          </button>
        ) : null}
        {tail > 0 && <div style={{ height: tail }} aria-hidden />}
      </div>
      {me && (
        <MineMenu
          key={me}
          name={p.name}
          sub={p.sub}
          punch={p.punch}
          data={p.mine}
          start={me}
          onClose={() => setMe(null)}
          onGear={() => {
            setMe(null);
            p.onGear();
          }}
        />
      )}
    </>
  );
}

function PhoneRow({ no, car, part, tag, cells, color, onTap, onUndo }: { no: number; car: TCar; part: string; tag?: string | null; cells: (TCell | null)[]; color: (n: string | null) => string; onTap: (car: TCar, c: TCell, part: string) => void; onUndo: (c: TCell) => void }) {
  const full = tag ? `${part} · ${tag}` : part;
  return (
    <>
      {/* 파츠 이름 앞 원숫자(대표 2026-12-12): 이 차 안 줄 차례. 같은 이름 파츠면 맡은 요청 글을 옆에 */}
      <b className="col-span-full truncate pb-0.5 pt-1 text-sm leading-5">
        <span className="text-[11px] font-semibold">{circled(no)}</span> {part}
        {tag && <span className="ml-1 text-xs font-normal text-[var(--muted)]">{tag}</span>}
      </b>
      {cells.map((c, i) => (c ? <Cell key={c.id} car={car} part={full} c={c} color={color} onTap={onTap} onUndo={onUndo} small /> : <div key={i} className="h-12 rounded-[9px]" style={{ border: "2px solid var(--line-strong)" }} aria-hidden />))}
    </>
  );
}


function todayBadges(out: { day: string; done: number; in?: number; ready?: number }, cars: TCar[]) {
  return [
    { label: "입고", n: out.in ?? 0, bg: "#2f6fdb", fg: "#fff", say: "오늘 들어온 수리 건" },
    { label: "출고", n: (out.ready ?? 0) + out.done, show: `${out.ready ?? 0}+${out.done}`, bg: "#1e7a4a", fg: "#fff", say: `출고 대기 ${out.ready ?? 0}대 · 오늘 출고 완료` },
    { label: "지연", n: out.day ? cars.filter((c) => c.due && c.due < out.day).length : 0, bg: "#c8372d", fg: "#fff", say: "출고일 지난 진행 중 차" },
    { label: "작업 중", n: cars.length, bg: "#f0b45a", fg: "#2a1a00", say: "공정이 아직 안 끝난 차 전체" },
  ];
}

function TodayBadges({ flow }: { flow: ReturnType<typeof todayBadges> }) {
  return (
    <div className="absolute left-0 top-1/2 flex -translate-y-1/2 items-center gap-1 whitespace-nowrap">
      <span className="text-[13px] font-semibold text-[var(--muted)]">오늘 차량</span>
      {flow.map((f) => (
        <span
          key={f.label}
          className="inline-flex h-8 items-center gap-1 rounded-full border px-2 text-[13px] font-bold tabular-nums"
          style={f.n ? { background: f.bg, color: f.fg, borderColor: f.bg } : { borderColor: "var(--line-strong)", color: "var(--muted)" }}
          aria-label={`${f.say} ${f.n}대`}
        >
          {f.label} <span className="text-[15px]">{"show" in f ? f.show : f.n}</span>
        </span>
      ))}
    </div>
  );
}

/** 현황 한 칸: '작업 중 본인/전체'(대표 2026-12-13). 이름을 안 골랐으면 전체만 */
function MineAll({ sq, label, mine, all, color }: { sq: React.ReactNode; label: string; mine: number | null; all: number; color: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 tabular-nums" aria-label={mine === null ? `${label} 전체 ${all}칸` : `${label} 본인 ${mine}칸 / 전체 ${all}칸`}>
      {sq}
      {label}
      {mine !== null && <b className="text-[17px]" style={{ color }}>{mine}</b>}
      <span className="text-[var(--fg)]">{mine !== null && "/ "}<b className="text-[17px]">{all}</b></span>
    </span>
  );
}

// ── 사무실 작업 공정 보드(대표 2026-12-16 "규칙은 태블릿과 동일하게 하고 장착 열 제목 오른쪽에 검사 대기") ──
// 누르기는 태블릿과 같은 규칙·같은 창(시작 자리 고르기·앞 공정 확인·이어서 작업/대신 끝냄·길게 눌러 되돌리기·관제 보내기·역량 잠금·출근해야 누름),
// 모양은 작업 공정 보드 그대로(표, 차 칸·파츠 칸·작업 칸·결과보고서). 테크베이 차와 일반 차 칸 구분 없음(태블릿과 같게 모두 실선).
// 찾기 칸(board-find)이 tr[data-car]·[data-chip]을 보므로 차 하나 = 표 한 줄.
const PC_LEVEL_COLOR: Record<JamLevel, string> = { ok: "#22a05a", warn: "#d99a1e", jam: "#e0534a" };
const PC_LEVEL_BG: Record<JamLevel, string> = { ok: "rgb(22 163 74 / 0.10)", warn: "rgb(234 179 8 / 0.18)", jam: "rgb(220 38 38 / 0.13)" };
/** 끝 칸 바탕 = 끝 색을 옅게, 대기 칸 바탕 = 파랑을 옅게(대표 2026-12-16 "배경색을 파란색으로") */
const pcDoneSoft = () => `color-mix(in srgb, ${lookNow().progress.done} 16%, var(--surface))`;
const pcWaitSoft = () => "color-mix(in srgb, var(--accent) 14%, var(--surface))";

function PcBoard(p: {
  cars: TCar[];
  tasks: { key: string; label: string; level: JamLevel | null }[];
  pc: NonNullable<Parameters<typeof TabletScreen>[0]["pc"]>;
  jump: ReturnType<typeof useJump>;
  blocked: boolean;
  onTap: (car: TCar, c: TCell, part: string) => void;
  onUndo: (car: TCar, c: TCell) => void;
}) {
  const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];
  const due = (d: string | null) => {
    if (!d) return "약속 없음";
    const [y, m, dd] = d.split("-").map(Number);
    return `${String(m).padStart(2, "0")}-${String(dd).padStart(2, "0")}(${WEEKDAY[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()]})`;
  };
  const checkN = p.jump.checkCars.length;
  const narrow = useNarrow();
  // 휴대폰(대표 2026-12-16 "휴대폰에서 작업을 할 수가 없다"): 넓은 표 대신 '내 작업'과 같은 차 카드 — 파츠 이름 위, 공정 칸 아래 한 줄, 열 제목은 위에 고정
  // 같은 div#parts-board 를 그대로 두어 찾기 칸이 보는 자리가 바뀌지 않게
  if (narrow)
    return (
      <div id="parts-board">
        <PcPhone {...p} due={due} checkN={checkN} />
      </div>
    );
  return (
    <div id="parts-board" className="overflow-x-auto">
      <table className="w-full min-w-[60rem] table-fixed border-separate border-spacing-0 text-sm">
        <colgroup>
          <col className="w-44" />
          <col className="w-[170px]" />
          {p.tasks.map((t) => (
            <col key={t.key} />
          ))}
          <col className="w-36" />
        </colgroup>
        <thead>
          <tr className="text-left">
            <th className="sticky left-0 !z-20 bg-[var(--surface)] pb-1.5 text-xs font-medium text-[var(--muted)]">차량 · 출고</th>
            <th className="bg-[var(--surface)] pb-1.5 text-xs font-medium text-[var(--muted)]">파츠</th>
            {p.tasks.map((t) => {
              const j = p.pc.jamInfo[t.key];
              return (
                <th key={t.key} className="bg-[var(--surface)] px-[3px] pb-1.5">
                  {/* 열 제목 누르기 = 그 작업 대기 칸이 있는 차로 차례로(태블릿과 같음) */}
                  <button
                    type="button"
                    onClick={() => p.jump.goWait(t)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border px-1 py-1.5 hover:brightness-95"
                    style={t.level ? { background: PC_LEVEL_BG[t.level], borderColor: `${PC_LEVEL_COLOR[t.level]}66` } : { borderColor: "var(--line)" }}
                    title={`${t.level && j ? `${LEVEL_WORD[t.level]} · 기다리는 칸 ${j.cells} · 가장 오래 ${clockText(j.maxMin)}(업무 시간만) · ` : ""}누르면 ${t.label} 대기 중인 차로`}
                  >
                    <span className="text-sm font-bold">{t.label}</span>
                  </button>
                  {p.pc.nobody.includes(t.key) && (
                    <a href="/staff/competency" className="mt-0.5 block text-center text-[10px] font-normal text-[var(--danger)] hover:underline" title="역량표에서 이 작업을 혼자 맡을 수 있는 사람이 없습니다. 잡으면 공장장에게 알림이 갑니다">
                      맡을 사람 없음
                    </a>
                  )}
                </th>
              );
            })}
            {/* 장착 오른쪽 '검사 대기(n)'(대표 2026-12-16, 태블릿과 같음): 칸은 다 끝나고 합격(테크베이 = 상품화 완료, 일반 = 최종 검사)을 기다리는 차, 누를 때마다 다음 차로 */}
            <th className="bg-[var(--surface)] pb-1.5 pl-2">
              <button
                type="button"
                onClick={p.jump.goCheck}
                className="w-full whitespace-nowrap rounded-lg border px-1 py-1.5 text-center text-sm font-bold hover:brightness-95"
                style={checkN ? { background: `color-mix(in srgb, ${lookNow().progress.done} 22%, transparent)`, borderColor: lookNow().progress.done } : { borderColor: "var(--line)", color: "var(--muted)" }}
                aria-label={`검사 대기 ${checkN}대 · 누르면 상품화 완료·최종 검사를 기다리는 차로`}
              >
                검사 대기({checkN})
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          {p.cars.map((c, i) => (
            <tr key={c.id} id={`car-${c.id}`} data-car={`${c.plate} ${c.model ?? ""} ${c.colorCode ?? ""} ${c.due ?? ""}`} data-odd={i % 2 ? "1" : "0"} className="group align-top">
              <td className="sticky left-0 z-10 border-t border-[var(--line-strong)] bg-[var(--surface)] py-1.5 pr-2 group-data-[odd='1']:bg-[var(--surface-2)]">
                {/* 차량번호 = 그 차 공정 관리(차 그림·공정 진행·특이 사항, 대표 2026-12-15) */}
                <a href={`/work/${c.id}`} title="이 차 공정 관리(차 그림·공정 진행·특이 사항)" className="block text-[17px] font-bold leading-tight text-[var(--accent)] hover:underline">
                  <Plate v={c.plate} />
                </a>
                {c.model && <p className="truncate text-xs text-[var(--muted)]" title={c.model}>{c.model}</p>}
                <p className={`text-xs ${c.late ? "font-semibold text-[var(--danger)]" : "text-[var(--muted)]"}`}>
                  출고 {due(c.due)}
                  {c.late ? " 지남" : ""}
                  {c.rsc && <span className="ml-1 rounded border border-[var(--line-strong)] px-1 text-[11px]">관제</span>}
                </p>
                {c.checkWait && (
                  <p className="mt-0.5 inline-block rounded px-1.5 text-[11px] font-semibold" style={{ background: "var(--ok-soft)", color: "var(--ok)" }}>
                    {c.report?.techbay ? "상품화 완료 대기" : "최종 검사 대기"}
                  </p>
                )}
              </td>
              <td className="border-t border-[var(--line-strong)] py-1.5 group-data-[odd='1']:bg-[var(--surface-2)]">
                <div className="flex flex-col gap-1">
                  {c.rows.map((r, ri) => (
                    <b key={r.part + (r.tag ?? "")} className="flex h-9 min-w-0 flex-col justify-center text-[15px] leading-tight">
                      <span className="truncate">
                        <span className="text-xs font-semibold">{circled(ri + 1)}</span> {r.part}
                      </span>
                      {r.tag && <span className="truncate text-[11px] font-normal text-[var(--muted)]">{r.tag}</span>}
                    </b>
                  ))}
                </div>
              </td>
              {p.tasks.map((t, ti) => (
                <td key={t.key} className="border-t border-[var(--line-strong)] px-[3px] py-1.5 group-data-[odd='1']:bg-[var(--surface-2)]">
                  <div className="flex flex-col gap-1">
                    {c.rows.map((r) => {
                      const x = r.cells[ti];
                      const full = r.tag ? `${r.part} · ${r.tag}` : r.part;
                      return x ? (
                        <PcCell key={r.part + (r.tag ?? "")} car={c} part={full} c={x} jamCfg={p.pc.jamCfg} onTap={p.onTap} onUndo={(y) => p.onUndo(c, y)} />
                      ) : (
                        <div key={r.part + (r.tag ?? "")} className="h-9 rounded-lg border border-[var(--line-strong)] opacity-80" aria-hidden />
                      );
                    })}
                  </div>
                </td>
              ))}
              <td className="border-t border-[var(--line-strong)] py-1.5 pl-2 align-middle group-data-[odd='1']:bg-[var(--surface-2)]">
                <BoardSide roId={c.roId} plate={c.plate} rsc={c.rsc} r={c.report} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p data-find-none hidden className="py-6 text-center text-sm text-[var(--muted)]">
        찾는 말에 맞는 차가 없습니다.
      </p>
      {p.blocked && <p className="mt-2 text-sm text-[var(--warn)]">출근을 먼저 누르세요(설정 › 작업장 태블릿 &apos;출근해야 칸을 누름&apos;)</p>}
    </div>
  );
}

/** 휴대폰 폭(640px 미만)인지. 처음 그릴 때(서버)는 넓은 표 */
function useNarrow() {
  const [n, setN] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(max-width: 639px)");
    const on = () => setN(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return n;
}

/** 작업 공정 보드 휴대폰 모양: 차 카드마다 파츠 줄(이름 위·칸 아래), 열 제목은 화면 위에 붙어 따라옴 */
function PcPhone(p: Parameters<typeof PcBoard>[0] & { due: (d: string | null) => string; checkN: number }) {
  const cols = `repeat(${p.tasks.length}, minmax(0,1fr))`;
  return (
    <div>
      <div className="sticky top-14 z-20 -mx-1 grid items-center gap-1 border-b border-[var(--line)] bg-[var(--surface)] px-1 py-1.5" style={{ gridTemplateColumns: cols }}>
        {p.tasks.map((t) => (
          <button key={t.key} type="button" onClick={() => p.jump.goWait(t)} className="rounded-md border py-1 text-center text-[13px] font-bold" style={t.level ? { background: PC_LEVEL_BG[t.level], borderColor: `${PC_LEVEL_COLOR[t.level]}66` } : { borderColor: "var(--line)" }} aria-label={`${t.label} · 누르면 ${t.label} 대기 중인 차로`}>
            {t.label}
          </button>
        ))}
        <button
          type="button"
          onClick={p.jump.goCheck}
          className="col-span-full mt-1 rounded-md border py-1 text-center text-[13px] font-bold"
          style={p.checkN ? { background: `color-mix(in srgb, ${lookNow().progress.done} 22%, transparent)`, borderColor: lookNow().progress.done } : { borderColor: "var(--line)", color: "var(--muted)" }}
          aria-label={`검사 대기 ${p.checkN}대 · 누르면 상품화 완료·최종 검사를 기다리는 차로`}
        >
          검사 대기({p.checkN})
        </button>
      </div>
      <div className="mt-2 space-y-2">
        {p.cars.map((c) => (
          <section key={c.id} id={`car-${c.id}`} data-car={`${c.plate} ${c.model ?? ""} ${c.colorCode ?? ""} ${c.due ?? ""}`} className="scroll-mt-32 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] p-2">
            <div className="mb-1 flex items-center gap-1.5">
              <div className="min-w-0 flex-1">
                <p className="flex items-baseline gap-1.5 whitespace-nowrap">
                  <a href={`/work/${c.id}`} className="shrink-0 text-[17px] font-bold text-[var(--accent)]">
                    <Plate v={c.plate} />
                  </a>
                  {c.model && <span className="min-w-0 truncate text-xs text-[var(--muted)]">{shortModel(c.model)}</span>}
                </p>
                <p className={`text-xs ${c.late ? "font-semibold text-[var(--danger)]" : "text-[var(--muted)]"}`}>
                  출고 {p.due(c.due)}
                  {c.late ? " 지남" : ""}
                  {c.rsc && <span className="ml-1 rounded border border-[var(--line-strong)] px-1 text-[11px]">관제</span>}
                  {c.checkWait && (
                    <span className="ml-1 rounded px-1 text-[11px] font-semibold" style={{ background: "var(--ok-soft)", color: "var(--ok)" }}>
                      {c.report?.techbay ? "상품화 완료 대기" : "최종 검사 대기"}
                    </span>
                  )}
                </p>
              </div>
              <BoardSide roId={c.roId} plate={c.plate} rsc={c.rsc} r={c.report} compact />
            </div>
            <div className="grid gap-1" style={{ gridTemplateColumns: cols }}>
              {c.rows.map((r, ri) => {
                const full = r.tag ? `${r.part} · ${r.tag}` : r.part;
                return [
                  <b key={`n${ri}`} className="col-span-full truncate pt-0.5 text-sm leading-5">
                    <span className="text-[11px] font-semibold">{circled(ri + 1)}</span> {r.part}
                    {r.tag && <span className="ml-1 text-xs font-normal text-[var(--muted)]">{r.tag}</span>}
                  </b>,
                  ...r.cells.map((x, ti) => (x ? <PcCell key={`${ri}-${ti}`} car={c} part={full} c={x} jamCfg={p.pc.jamCfg} onTap={p.onTap} onUndo={(y) => p.onUndo(c, y)} small /> : <div key={`${ri}-${ti}`} className="h-12 rounded-lg border border-[var(--line-strong)] opacity-80" aria-hidden />)),
                ];
              })}
            </div>
          </section>
        ))}
      </div>
      <p data-find-none hidden className="py-6 text-center text-sm text-[var(--muted)]">
        찾는 말에 맞는 차가 없습니다.
      </p>
      {p.blocked && <p className="mt-2 text-sm text-[var(--warn)]">출근을 먼저 누르세요(설정 › 작업장 태블릿 &apos;출근해야 칸을 누름&apos;)</p>}
    </div>
  );
}

/** 사무실 보드 칸: 누르기·길게 누르기는 태블릿 칸과 같고, 모양은 작업 공정 보드(끝 = 옅은 초록, 작업 중 = 노랑, 대기 = 옅은 파랑+파란 테두리) */
function PcCell({ car, part, c, jamCfg, onTap, onUndo, small = false }: { car: TCar; part: string; c: TCell; jamCfg: JamCfg; onTap: (car: TCar, c: TCell, part: string) => void; onUndo: (c: TCell) => void; small?: boolean }) {
  const hold = useHold(c, part, onUndo);
  const look = lookNow();
  // 테두리는 모든 칸 같은 두께·실선(대표 2026-12-16 "외곽선은 다른 공정 칸과 같게"), 대기 칸은 바탕만 파랑
  const style: React.CSSProperties =
    c.state === "done"
      ? { background: pcDoneSoft(), border: `1.5px solid ${look.progress.done}` }
      : c.state === "now"
        ? { background: look.progress.doing, color: "#2a1a00", border: `1.5px solid ${look.progress.doing}`, ...(c.mine ? { outline: "2px solid var(--accent)", outlineOffset: 1 } : {}) }
        : { background: pcWaitSoft(), border: "1.5px solid var(--accent)" };
  const big = c.state === "wait" ? (c.waitMin != null && c.waitMin >= 30 ? clockText(c.waitMin) : "") : c.mins != null ? clockText(c.mins) : c.state === "done" ? "✓" : "";
  const bigColor = c.state === "done" ? "var(--ok)" : c.state === "now" ? "#2a1a00" : c.waitMin != null ? PC_LEVEL_COLOR[cellLevel(c.waitMin, jamCfg)] : undefined;
  return (
    <button
      type="button"
      {...hold.props}
      onClick={() => {
        if (hold.long.current) return;
        onTap(car, c, part);
      }}
      data-chip={`${part} ${c.label ?? ""} ${processLabel(c.process)} ${c.who ?? ""}`}
      className={`relative flex w-full min-w-0 items-center justify-center overflow-hidden rounded-lg px-1 hover:brightness-95 data-[hit='1']:ring-2 data-[hit='1']:ring-[var(--warn)] data-[hit='0']:opacity-40 ${small ? "h-12 flex-col gap-0.5" : "h-9 gap-2"}`}
      style={style}
      title={c.mark === "app" ? "앱만: 관제에 없는 작업(우리 앱에만 기록, 관제로 안 보냄)" : c.mark === "rsc" ? "관제만: 견적에는 없고 관제에만 있는 작업" : c.locked ? "누를 수 없는 칸" : c.undo ? (c.process === "parts" && c.state === "done" ? "길게 누르면 대기로 되돌림(부품 도착 취소)" : c.state === "done" ? "길게 누르면 끝 되돌리기(작업 중으로)" : "길게 누르면 대기로 되돌림") : undefined}
    >
      {/* 누를 수 없는 칸은 흐리게 덮되 삼각형·자물쇠는 위에 그대로 */}
      {c.locked && <span aria-hidden className="pointer-events-none absolute inset-0 z-[1]" style={{ background: "color-mix(in srgb, var(--surface) 55%, transparent)" }} />}
      {(c.mark === "app" || c.mark === "rsc") && <span aria-label={c.mark === "app" ? "앱만" : "관제만"} className="pointer-events-none absolute right-0 top-0 z-[2] size-0" style={{ borderTop: `14px solid ${look.marks[c.mark]}`, borderLeft: "14px solid transparent" }} />}
      {c.locked && <span className="absolute left-0.5 top-0 z-[2] text-[10px]">🔒</span>}
      {/* 차 전체 줄의 차 단위 작업 이름(외주·보정·재작업) */}
      {small ? (
        // 휴대폰: 작업 이름·시간 위, 사람 아래(좁은 칸에서 겹치지 않게)
        <>
          {(c.label || big) && (
            <span className="flex items-baseline gap-px whitespace-nowrap leading-none tracking-tighter">
              {c.label && <span className={`${big ? "text-[11px]" : "text-[13px]"} font-bold`} style={{ color: c.state === "wait" ? "var(--accent)" : undefined }}>{c.label}</span>}
              {big && <span className={`${c.label ? "text-[13px]" : "text-[15px]"} font-extrabold tabular-nums`} style={{ color: bigColor }}>{big}</span>}
            </span>
          )}
          {c.who && c.state !== "wait" && <span className="max-w-full truncate text-xs font-semibold leading-tight tracking-tighter">{c.who}</span>}
        </>
      ) : (
        <>
          {c.label && <span className="shrink-0 text-xs font-bold" style={{ color: c.state === "wait" ? "var(--accent)" : undefined }}>{c.label}</span>}
          {big && <span className="text-[17px] font-extrabold leading-none tabular-nums" style={{ color: bigColor }}>{big}</span>}
          {c.who && c.state !== "wait" && <span className="min-w-0 truncate text-sm font-semibold">{c.who}</span>}
        </>
      )}
    </button>
  );
}
