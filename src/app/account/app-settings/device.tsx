"use client";
// 앱 설정 › 내 설정의 '이 기기' 칸들: 앱으로 쓰기(설치 상태)·이 기기가 기억해 둔 것(보기·지우기).
// 기억해 둔 것은 그동안 화면마다 이 기기(브라우저)에 말없이 적어 두던 값이다. 지우면 그 화면이 처음 모양으로 돌아간다.
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { setSharedDeviceAction } from "../../lock/actions";
import { AWAKE_EVENT, AWAKE_KEY, awakeOn } from "../../_keep-awake";
import { setStartPageAction } from "./actions";
import { isStandalone } from "../../_app-alerts";
import { InstallHint } from "../../_install-hint";
import { josa } from "@/modules/platform/josa";

export function InstallCard({ appName, children }: { appName: string; children?: React.ReactNode }) {
  const [standalone, setStandalone] = useState<boolean | null>(null);
  useEffect(() => setStandalone(isStandalone()), []);
  if (standalone === null) return null;
  return (
    <div className="text-sm">
      {standalone ? (
        <p className="font-medium text-[var(--ok)]">✓ 홈 화면 앱으로 쓰는 중입니다</p>
      ) : (
        <>
          <p className="mb-2 text-[var(--muted)]">지금은 브라우저로 열었습니다. 홈 화면(또는 PC 바탕 화면)에 앱으로 넣으면 주소줄 없이 바로 열리고, 휴대폰으로 알림을 받습니다.</p>
          <InstallHint appName={appName} what="결재·업무지시·작업 배정" always />
        </>
      )}
      {children}
      <p className="mt-2 border-t border-[var(--line)] pt-2 text-xs text-[var(--muted)]">새 버전이 올라가면 앱이 스스로 새로 고칩니다. 쓰던 입력은 지켜 둡니다.</p>
    </div>
  );
}

type Mem = { keys: (k: string) => boolean; label: string; value: (get: (k: string) => string | null, keys: string[]) => string };

const json = <T,>(v: string | null, d: T): T => {
  try {
    return v == null ? d : (JSON.parse(v) as T);
  } catch {
    return d;
  }
};

/** 기억해 둔 것 목록. 새로 기억하는 값을 만들면 여기에도 더한다 */
const MEMS: Mem[] = [
  { keys: (k) => k === "fit-paper", label: "인쇄 종이 맞춤", value: (g) => (g("fit-paper") === "page" ? "한 장 맞춤" : "화면 폭 맞춤") },
  { keys: (k) => k === "est.miniMap.folded", label: "견적 화면 차 그림", value: (g) => (g("est.miniMap.folded") === "1" ? "접어 둠" : "펼쳐 둠") },
  { keys: (k) => k === "menu:open", label: "사이드 메뉴 펼친 묶음", value: (g) => `${json<string[]>(g("menu:open"), []).length}개` },
  // ☆ 메뉴는 내 계정(서버)에 저장한다(2026-12-05). 여기는 최근 연 메뉴만
  { keys: (k) => k === "menu:recent", label: "최근 연 메뉴", value: (g) => `${json<unknown[]>(g("menu:recent"), []).length}개` },
  { keys: (k) => k === "menu:future", label: "개발 예정 메뉴도 보기", value: (g) => (g("menu:future") === "false" ? "숨김" : "보기") },
  { keys: (k) => k.startsWith("assist:draft:"), label: "쓰다 만 입력", value: (_g, ks) => `${ks.length}건` },
  {
    keys: (k) => k === "alert:horn" || k === "alert:horn-kind" || k === "alert:horn-vol" || k === "alert:quiet",
    label: "새 알림 소리",
    value: (g) => `${g("alert:horn") === "off" ? "끔" : "켬"}${g("alert:quiet") ? ` · 조용한 시간 ${g("alert:quiet")}` : ""}`,
  },
  { keys: (k) => k === "screen:awake", label: "화면 안 꺼짐", value: (g) => (g("screen:awake") === "1" ? "켬" : "끔") },
  {
    keys: (k) => k === "install-hint:closed" || k === "alert:asked" || k === "my:push-asked",
    label: "설치·알림 안내 '나중에'",
    value: (g) => {
      const t = Number(g("install-hint:closed") ?? 0);
      return t ? `${new Date(t).toLocaleDateString("ko-KR", { month: "long", day: "numeric" })} 닫음` : "닫음";
    },
  },
];

export function DeviceMemory() {
  const [rows, setRows] = useState<{ i: number; keys: string[]; value: string }[] | null>(null);
  const read = () => {
    try {
      const all = Object.keys(localStorage);
      const g = (k: string) => localStorage.getItem(k);
      setRows(
        MEMS.map((m, i) => {
          const keys = all.filter(m.keys);
          return { i, keys, value: keys.length ? m.value(g, keys) : "" };
        }).filter((r) => r.keys.length),
      );
    } catch {
      setRows([]);
    }
  };
  useEffect(read, []);
  const drop = (keys: string[]) => {
    try {
      keys.forEach((k) => localStorage.removeItem(k));
    } catch {
      /* 못 지워도 그대로 */
    }
    read();
  };
  if (rows === null) return null;
  if (!rows.length) return <p className="text-sm text-[var(--muted)]">이 기기가 따로 기억해 둔 것이 없습니다.</p>;
  return (
    <div className="text-sm">
      <ul className="divide-y divide-[var(--line)]">
        {rows.map((r) => (
          <li key={r.i} className="flex min-h-10 items-center gap-2">
            <span>{MEMS[r.i].label}</span>
            <span className="ml-auto text-[var(--muted)]">{r.value}</span>
            <button type="button" className="inline-flex size-9 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--danger)]" title="지우기" aria-label={`${MEMS[r.i].label} 지우기`} data-confirm={`이 기기가 기억해 둔 ‘${MEMS[r.i].label}’${josa(MEMS[r.i].label, "을")} 지울까요?\n지운 값은 되돌릴 수 없고, 다음에 쓰면 다시 기억합니다.`} onClick={() => drop(r.keys)}>
              🗑
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex justify-end">
        <button type="button" className="rounded-md border border-[var(--line-strong)] px-3 py-1.5 text-sm hover:bg-[var(--surface-2)]" data-confirm={"이 기기가 기억해 둔 것을 전부 지울까요?\n지운 값은 되돌릴 수 없고, 다음에 쓰면 다시 기억합니다."} onClick={() => drop(rows.flatMap((r) => r.keys))}>
          전부 지우기
        </button>
      </div>
    </div>
  );
}

/** 이 기기는 공용 기기(사무실 공용 PC 등): 손을 안 대면 잠금 대신 로그아웃 */
export function SharedToggle({ on: initial }: { on: boolean }) {
  const [on, setOn] = useState(initial);
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
      <input
        type="checkbox"
        data-assist="preview"
        className="size-4"
        checked={on}
        disabled={pending}
        onChange={(e) => {
          const v = e.target.checked;
          setOn(v);
          start(async () => {
            await setSharedDeviceAction(v);
            router.refresh();
          });
        }}
      />
      <span>이 기기는 공용 기기</span>
      <span className="text-xs text-[var(--muted)]">여러 직원이 같이 쓰는 PC면 켭니다. 손을 안 대면 잠금 대신 로그아웃합니다.</span>
    </label>
  );
}

/** 첫 화면·화면 안 꺼짐(이 기기) */
export function StartAndAwake({ start, companyStart, pages }: { start: string; companyStart: string; pages: [string, string][] }) {
  const [page, setPage] = useState(start);
  const [awake, setAwake] = useState(false);
  const [supported, setSupported] = useState(true);
  useEffect(() => {
    setAwake(awakeOn());
    setSupported("wakeLock" in navigator);
  }, []);
  const sel = "h-9 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-sm";
  const company = pages.find(([k]) => k === companyStart)?.[1] ?? "홈";
  return (
    <div className="space-y-2 border-t border-[var(--line)] pt-2 text-sm">
      <label className="flex flex-wrap items-center gap-2">
        <span className="w-24 shrink-0 text-[var(--muted)]">첫 화면</span>
        <select
          data-assist="preview"
          className={sel}
          value={page}
          onChange={(e) => {
            setPage(e.target.value);
            void setStartPageAction(e.target.value);
          }}
        >
          <option value="">회사 시작 화면({company})</option>
          {pages.map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <span className="text-xs text-[var(--muted)]">앱을 켜거나 로그인하면 여기로</span>
      </label>
      <label className="flex min-h-10 cursor-pointer flex-wrap items-center gap-2">
        <input
          type="checkbox"
          data-assist="preview"
          className="size-4"
          checked={awake}
          disabled={!supported}
          onChange={(e) => {
            setAwake(e.target.checked);
            try {
              localStorage.setItem(AWAKE_KEY, e.target.checked ? "1" : "0");
            } catch {}
            window.dispatchEvent(new Event(AWAKE_EVENT));
          }}
        />
        <span>화면 안 꺼짐</span>
        <span className="text-xs text-[var(--muted)]">{supported ? "작업장 태블릿·TV 용. 앱이 열려 있는 동안 화면이 꺼지지 않습니다" : "이 브라우저는 지원하지 않습니다"}</span>
      </label>
    </div>
  );
}
