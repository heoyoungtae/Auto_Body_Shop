// 잠금 화면(화면 보호기) 날씨(대표 2026-12-05 "현재 접속 아이피 날씨/시각 정보로 애니메이션").
// - 지역: 설정 › 앱 설정 '날씨 지역'에 이름을 적으면 그곳(Open-Meteo 지명 찾기), 비우면 접속한 IP 의 위치(ipwho.is).
// - 날씨(대표 2026-12-05 "공공데이터에서 날씨 정보도 받을 수 있게 설정"): 설정에서 고른다.
//   기상청 = 공공데이터포털 '기상청_단기예보 조회서비스' 초단기예보(공휴일과 같은 인증키). 키가 없거나 실패하면 Open-Meteo 로 대신.
//   Open-Meteo = 열쇠 필요 없음. 서버가 가져와 20분 기억한다(브라우저는 바깥 주소로 나가지 않음 — 화면 보호 정책).
// - 어느 하나라도 실패하면 날씨 없이 시각만 보인다(잠금 화면을 막지 않음).

import type { WeatherSource } from "./app-look-rules";
import { normalizeKey } from "./holidays";

export type WeatherKind = "clear" | "partly" | "cloudy" | "fog" | "rain" | "snow" | "storm";
export type LockWeather = { place: string; temp: number; kind: WeatherKind; label: string; day: boolean; /** 어디서 받았나 */ src: "기상청" | "Open-Meteo" };
export const KMA_API = "https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getUltraSrtFcst";
export const KMA_GUIDE = "https://www.data.go.kr/data/15084084/openapi.do";

/** 위도·경도 → 기상청 동네예보 격자(nx, ny). 기상청 안내 문서의 람베르트 정각원추도법 */
export function kmaGrid(lat: number, lon: number): { nx: number; ny: number } {
  const RE = 6371.00877, GRID = 5.0, SLAT1 = 30.0, SLAT2 = 60.0, OLON = 126.0, OLAT = 38.0, XO = 43, YO = 136;
  const D = Math.PI / 180;
  const re = RE / GRID;
  const s1 = SLAT1 * D, s2 = SLAT2 * D, olon = OLON * D, olat = OLAT * D;
  let sn = Math.tan(Math.PI * 0.25 + s2 * 0.5) / Math.tan(Math.PI * 0.25 + s1 * 0.5);
  sn = Math.log(Math.cos(s1) / Math.cos(s2)) / Math.log(sn);
  let sf = Math.tan(Math.PI * 0.25 + s1 * 0.5);
  sf = (Math.pow(sf, sn) * Math.cos(s1)) / sn;
  let ro = Math.tan(Math.PI * 0.25 + olat * 0.5);
  ro = (re * sf) / Math.pow(ro, sn);
  let ra = Math.tan(Math.PI * 0.25 + lat * D * 0.5);
  ra = (re * sf) / Math.pow(ra, sn);
  let theta = lon * D - olon;
  if (theta > Math.PI) theta -= 2 * Math.PI;
  if (theta < -Math.PI) theta += 2 * Math.PI;
  theta *= sn;
  return { nx: Math.floor(ra * Math.sin(theta) + XO + 0.5), ny: Math.floor(ro - ra * Math.cos(theta) + YO + 0.5) };
}

/** 초단기예보 발표 시각: 매시 30분 발표, 45분 뒤부터 받을 수 있다 → 그 전이면 한 시간 앞 */
export function kmaBase(now: Date): { date: string; time: string } {
  const k = new Date(now.getTime() + 9 * 3600_000 - 45 * 60_000);
  const iso = k.toISOString();
  return { date: iso.slice(0, 10).replace(/-/g, ""), time: iso.slice(11, 13) + "30" };
}

/** 초단기예보 → 가장 가까운 시각의 기온·하늘·강수 형태 */
export function parseKma(body: unknown): { temp: number; kind: WeatherKind; label: string } | null {
  const items = (body as { response?: { body?: { items?: { item?: { category: string; fcstTime: string; fcstValue: string }[] } } } })?.response?.body?.items?.item;
  if (!Array.isArray(items) || !items.length) return null;
  const first = [...new Set(items.map((i) => i.fcstTime))].sort()[0];
  const at = (c: string) => items.find((i) => i.category === c && i.fcstTime === first)?.fcstValue;
  const t = Number(at("T1H"));
  if (!Number.isFinite(t)) return null;
  const pty = Number(at("PTY") ?? 0);
  const sky = Number(at("SKY") ?? 1);
  const w: { kind: WeatherKind; label: string } =
    pty === 1 || pty === 5 ? { kind: "rain", label: pty === 5 ? "빗방울" : "비" } :
    pty === 2 || pty === 6 ? { kind: "snow", label: "비 또는 눈" } :
    pty === 3 || pty === 7 ? { kind: "snow", label: "눈" } :
    sky >= 4 ? { kind: "cloudy", label: "흐림" } : sky === 3 ? { kind: "partly", label: "구름 많음" } : { kind: "clear", label: "맑음" };
  if (Number(at("LGT") ?? 0) > 0 && w.kind === "rain") return { temp: Math.round(t), kind: "storm", label: "뇌우" };
  return { temp: Math.round(t), ...w };
}

/** WMO 날씨 번호 → 화면 종류·이름 */
export function weatherKind(code: number): { kind: WeatherKind; label: string } {
  if (code === 0) return { kind: "clear", label: "맑음" };
  if (code <= 2) return { kind: "partly", label: "구름 조금" };
  if (code === 3) return { kind: "cloudy", label: "흐림" };
  if (code === 45 || code === 48) return { kind: "fog", label: "안개" };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { kind: "snow", label: "눈" };
  if (code >= 95) return { kind: "storm", label: "뇌우" };
  if (code >= 51 && code <= 57) return { kind: "rain", label: "이슬비" };
  if (code >= 51) return { kind: "rain", label: "비" };
  return { kind: "cloudy", label: "흐림" };
}

/** 사설·내부 주소는 위치를 찾을 수 없다 */
export function publicIp(ip: string | null | undefined): string | null {
  const a = (ip ?? "").trim().replace(/^::ffff:/, "");
  if (!a) return null;
  if (/^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(a)) return null;
  if (a === "::1" || /^f[cd]/i.test(a) || /^fe80/i.test(a)) return null;
  return a;
}

type Spot = { lat: number; lon: number; name: string };
const g = globalThis as unknown as { __lockSpot?: Map<string, { v: Spot | null; at: number }>; __lockWx?: Map<string, { v: LockWeather | null; at: number }> };
const spots = (g.__lockSpot ??= new Map());
const wxs = (g.__lockWx ??= new Map());
const DAY = 24 * 3600_000;
const WX_MS = 20 * 60_000;

async function getJson(url: string): Promise<unknown> {
  const r = await fetch(url, { signal: AbortSignal.timeout(5000), cache: "no-store", headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

async function spotFor(place: string, ip: string | null): Promise<Spot | null> {
  const key = place ? `p:${place}` : ip ? `i:${ip}` : "";
  if (!key) return null;
  const hit = spots.get(key);
  if (hit && Date.now() - hit.at < (hit.v ? DAY : 30 * 60_000)) return hit.v;
  let v: Spot | null = null;
  try {
    if (place) {
      const j = (await getJson(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=ko&countryCode=KR&name=${encodeURIComponent(place)}`)) as { results?: { latitude: number; longitude: number }[] };
      const r = j.results?.[0];
      if (r) v = { lat: r.latitude, lon: r.longitude, name: place };
    } else if (ip) {
      const j = (await getJson(`https://ipwho.is/${encodeURIComponent(ip)}?fields=success,city,region,latitude,longitude`)) as { success?: boolean; city?: string; region?: string; latitude?: number; longitude?: number };
      if (j.success && typeof j.latitude === "number" && typeof j.longitude === "number") v = { lat: j.latitude, lon: j.longitude, name: j.city || j.region || "" };
    }
  } catch {
    v = null;
  }
  if (spots.size > 200) spots.clear();
  spots.set(key, { v, at: Date.now() });
  return v;
}

/** 낮인가(해 뜨고 지는 시각을 대충: 서울 7시~18시, 여름엔 5~19시) */
function isDay(now: Date) {
  const k = new Date(now.getTime() + 9 * 3600_000);
  const h = k.getUTCHours(), m = k.getUTCMonth();
  const [rise, set] = m >= 4 && m <= 7 ? [5, 19] : m === 3 || m === 8 ? [6, 18] : [7, 17];
  return h >= rise && h <= set;
}

async function fromKma(key: string, spot: Spot, now: Date): Promise<LockWeather | null> {
  const { nx, ny } = kmaGrid(spot.lat, spot.lon);
  const { date, time } = kmaBase(now);
  const qs = new URLSearchParams({ serviceKey: normalizeKey(key), pageNo: "1", numOfRows: "60", dataType: "JSON", base_date: date, base_time: time, nx: String(nx), ny: String(ny) }).toString();
  const r = parseKma(await getJson(`${KMA_API}?${qs}`));
  return r ? { place: spot.name, ...r, day: isDay(now), src: "기상청" } : null;
}

async function fromOpenMeteo(spot: Spot): Promise<LockWeather | null> {
  const j = (await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${spot.lat}&longitude=${spot.lon}&current=temperature_2m,weather_code,is_day&timezone=Asia%2FSeoul`)) as { current?: { temperature_2m?: number; weather_code?: number; is_day?: number } };
  const c = j.current;
  if (c && typeof c.temperature_2m === "number" && typeof c.weather_code === "number") return { place: spot.name, temp: Math.round(c.temperature_2m), ...weatherKind(c.weather_code), day: c.is_day !== 0, src: "Open-Meteo" };
  return null;
}

/** 잠금 화면 날씨. 기상청을 골랐고 인증키가 있으면 기상청, 아니면(또는 실패하면) Open-Meteo. 못 가져오면 null */
export async function lockWeather(opts: { place: string; ip: string | null; source: WeatherSource; kmaKey: string | null; now?: Date }): Promise<LockWeather | null> {
  const now = opts.now ?? new Date();
  const spot = await spotFor(opts.place.trim(), publicIp(opts.ip));
  if (!spot) return null;
  const useKma = opts.source === "kma" && !!opts.kmaKey;
  const key = `${useKma ? "k" : "o"}:${spot.lat.toFixed(2)},${spot.lon.toFixed(2)}`;
  const hit = wxs.get(key);
  if (hit && Date.now() - hit.at < (hit.v ? WX_MS : 5 * 60_000)) return hit.v ? { ...hit.v, place: spot.name } : null;
  let v: LockWeather | null = null;
  if (useKma) v = await fromKma(opts.kmaKey!, spot, now).catch(() => null);
  if (!v) v = await fromOpenMeteo(spot).catch(() => null);
  if (wxs.size > 200) wxs.clear();
  wxs.set(key, { v, at: Date.now() });
  return v;
}
