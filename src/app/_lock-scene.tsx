"use client";
// 잠금 화면 배경 그림(대표 2026-12-05 "잠금화면도 예쁘게 현재 접속 아이피 날씨/시각 정보로 애니메이션").
// 낮·밤과 날씨(맑음·구름·흐림·안개·비·눈·뇌우)에 맞춰 하늘 색과 움직이는 그림(해·달·별·구름·빗줄기·눈송이·번개)을 그린다.
// 그림은 모두 CSS 로만 그리고(바깥 그림 파일 없음), '움직임 줄이기'를 켠 기기에서는 멈춰 있다(globals.css).
import type { CSSProperties } from "react";
import type { LockWeather, WeatherKind } from "@/modules/platform/lock-weather";

/** 0~1 사이 고정 난수(그릴 때마다 같은 자리) */
const rnd = (i: number, k: number) => {
  const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

const SKY: Record<"day" | "night", Partial<Record<WeatherKind, string>> & { base: string }> = {
  day: {
    base: "linear-gradient(180deg,#3b82c4 0%,#7fb5e6 55%,#d9ecf7 100%)",
    cloudy: "linear-gradient(180deg,#5d6b7a 0%,#8996a3 60%,#b9c2ca 100%)",
    fog: "linear-gradient(180deg,#8c959e 0%,#b3bac1 60%,#d6dade 100%)",
    rain: "linear-gradient(180deg,#3e4a57 0%,#5f6d7b 60%,#87939e 100%)",
    storm: "linear-gradient(180deg,#22272f 0%,#3a424d 60%,#59626d 100%)",
    snow: "linear-gradient(180deg,#8fa3b8 0%,#bccad8 60%,#e8eef4 100%)",
  },
  night: {
    base: "linear-gradient(180deg,#070b1a 0%,#131c3a 55%,#27335a 100%)",
    cloudy: "linear-gradient(180deg,#0d1118 0%,#1d2430 60%,#2e3644 100%)",
    fog: "linear-gradient(180deg,#151a21 0%,#2a3038 60%,#3d444d 100%)",
    rain: "linear-gradient(180deg,#0a0e15 0%,#18202b 60%,#283240 100%)",
    storm: "linear-gradient(180deg,#05070b 0%,#11161e 60%,#1d242e 100%)",
    snow: "linear-gradient(180deg,#121a2b 0%,#26334a 60%,#3b4a63 100%)",
  },
};

/** 시각만 보일 때(날씨 없음)의 하늘: 시각으로 낮·밤 */
export function dayNow(d: Date) {
  const h = Number(d.toLocaleString("en-US", { timeZone: "Asia/Seoul", hour: "2-digit", hour12: false })) % 24;
  return h >= 7 && h < 18;
}

const WEATHER_ICON: Record<WeatherKind, string> = { clear: "☀️", partly: "⛅", cloudy: "☁️", fog: "🌫️", rain: "🌧️", snow: "❄️", storm: "⛈️" };
/** 날씨 그림 글자(밤의 맑음은 달) */
export const weatherIcon = (k: WeatherKind, day: boolean) => (!day && k === "clear" ? "🌙" : !day && k === "partly" ? "☁️" : WEATHER_ICON[k]);

function Clouds({ n, dark }: { n: number; dark: boolean }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => {
        const w = 180 + rnd(i, 1) * 260;
        const st: CSSProperties = {
          top: `${4 + rnd(i, 2) * 45}%`,
          width: w,
          height: w * 0.34,
          opacity: 0.55 + rnd(i, 3) * 0.35,
          animationDuration: `${70 + rnd(i, 4) * 80}s`,
          animationDelay: `-${rnd(i, 5) * 150}s`,
          background: dark ? "rgba(120,130,145,0.55)" : "rgba(255,255,255,0.85)",
        };
        return <span key={i} className="lock-cloud" style={st} />;
      })}
    </>
  );
}

function Drops({ n, snow }: { n: number; snow: boolean }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => {
        const st: CSSProperties = {
          left: `${rnd(i, 6) * 100}%`,
          animationDuration: snow ? `${7 + rnd(i, 7) * 8}s` : `${0.6 + rnd(i, 7) * 0.5}s`,
          animationDelay: `-${rnd(i, 8) * (snow ? 15 : 1.2)}s`,
          ...(snow ? { width: 4 + rnd(i, 9) * 6, height: 4 + rnd(i, 9) * 6, opacity: 0.6 + rnd(i, 10) * 0.4 } : { opacity: 0.25 + rnd(i, 10) * 0.35 }),
        };
        return <span key={i} className={snow ? "lock-snow" : "lock-rain"} style={st} />;
      })}
    </>
  );
}

function Stars({ n }: { n: number }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => {
        const s = 1 + rnd(i, 11) * 2.2;
        const st: CSSProperties = { left: `${rnd(i, 12) * 100}%`, top: `${rnd(i, 13) * 70}%`, width: s, height: s, animationDuration: `${2 + rnd(i, 14) * 4}s`, animationDelay: `-${rnd(i, 15) * 6}s` };
        return <span key={i} className="lock-star" style={st} />;
      })}
    </>
  );
}

/** 하늘과 움직이는 그림(화면 전체, 글자 뒤) */
export function LockScene({ wx, day }: { wx: LockWeather | null; day: boolean }) {
  const kind: WeatherKind = wx?.kind ?? "clear";
  const isDay = wx ? wx.day : day;
  const sky = SKY[isDay ? "day" : "night"];
  const bg = sky[kind] ?? sky.base;
  const open = kind === "clear" || kind === "partly";
  const clouds = { clear: 0, partly: 3, cloudy: 7, fog: 4, rain: 6, snow: 5, storm: 7 }[kind];
  return (
    <div aria-hidden className="lock-scene absolute inset-0 overflow-hidden" style={{ background: bg }}>
      {open && isDay && <span className="lock-sun" />}
      {open && !isDay && (
        <>
          <Stars n={70} />
          <span className="lock-moon" />
        </>
      )}
      {clouds > 0 && <Clouds n={clouds} dark={!isDay || kind === "rain" || kind === "storm"} />}
      {kind === "fog" && (
        <>
          <span className="lock-fog" style={{ top: "35%" }} />
          <span className="lock-fog" style={{ top: "60%", animationDelay: "-20s" }} />
        </>
      )}
      {(kind === "rain" || kind === "storm") && <Drops n={kind === "storm" ? 110 : 80} snow={false} />}
      {kind === "snow" && <Drops n={70} snow />}
      {kind === "storm" && <span className="lock-flash" />}
      <span className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(0,0,0,0.35)_100%)]" />
    </div>
  );
}
