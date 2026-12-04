// 앱 설정(대표 2026-12-04): 강조색 대비, 값 다듬기, 이 기기 > 내 설정 > 회사 처음 값
import { describe, expect, it } from "vitest";
import { ACCENTS, contrast, DARK_BG, DEFAULT_LOOK, DEFAULT_UI, effectiveUi, htmlAttrs, LIGHT_BG, lookDiff, normLook, normUi, parseDeviceUi, deviceUiCookie, type Accent } from "@/modules/platform/app-look-rules";

describe("강조색", () => {
  it("밝은·어두운 화면 둘 다 글자 대비 4.5 이상(링크 글자·단추 글자)", () => {
    for (const a of Object.keys(ACCENTS) as Accent[]) {
      const c = ACCENTS[a];
      expect(contrast(c.light, LIGHT_BG), `${a} 밝은 화면 링크`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c.light, "#ffffff"), `${a} 밝은 화면 단추 글자`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c.dark, DARK_BG), `${a} 어두운 화면 링크`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c.dark, "#101216"), `${a} 어두운 화면 단추 글자`).toBeGreaterThanOrEqual(4.5);
      // 옅은 바탕(고른 칸·배지) 위 글자는 지금 파랑과 같은 수준(3 이상) 이상
      expect(contrast(c.light, c.lightSoft), `${a} 고른 칸 바탕 위 글자`).toBeGreaterThanOrEqual(3);
      expect(contrast(c.dark, c.darkSoft), `${a} 어두운 고른 칸`).toBeGreaterThanOrEqual(3);
    }
  });
  it("처음 값(파랑)이면 <html> 에 색을 따로 붙이지 않는다", () => {
    expect(htmlAttrs(DEFAULT_UI, "blue")).toEqual({ "data-theme": undefined, "data-font": undefined, "data-density": undefined, style: undefined });
    expect(htmlAttrs({ theme: "dark", font: "lg", density: "compact" }, "navy")).toMatchObject({ "data-theme": "dark", "data-font": "lg", "data-density": "compact", style: { "--acc-l": "#0a3e96" } });
  });
});

describe("값 다듬기", () => {
  it("저장한 것이 없거나 깨졌으면 지금까지 앱 안에 박혀 있던 값", () => {
    expect(normLook(undefined)).toEqual(DEFAULT_LOOK);
    expect(normLook({ name: "  ", themeColor: "red", accent: "pink", defaults: { font: "huge" } })).toEqual(DEFAULT_LOOK);
    expect(DEFAULT_LOOK.name).toBe("제이모터스 자동차공업사");
    expect(DEFAULT_LOOK.themeColor).toBe("#0a3e96");
  });
  it("이름은 앞뒤 빈칸을 지우고 길이를 자른다, 색은 소문자", () => {
    const l = normLook({ name: " 제이모터스 ", shortName: "가나다라마바사아자차카타파하", themeColor: "#ABCDEF" });
    expect(l.name).toBe("제이모터스");
    expect(l.shortName.length).toBe(12);
    expect(l.themeColor).toBe("#abcdef");
  });
  it("바뀐 것을 한 줄로", () => {
    expect(lookDiff(DEFAULT_LOOK, DEFAULT_LOOK)).toBe("");
    expect(lookDiff(DEFAULT_LOOK, { ...DEFAULT_LOOK, accent: "navy", defaults: { ...DEFAULT_UI, font: "lg" } })).toBe("강조색 로고 남색, 직원 처음 글자 크게");
  });
});

describe("어느 모양을 쓰나", () => {
  const look = { ...DEFAULT_LOOK, defaults: { theme: "light" as const, font: "md" as const, density: "auto" as const } };
  it("이 기기만 다르게 > 내 설정 > 회사 처음 값", () => {
    expect(effectiveUi(look, null, null)).toMatchObject({ theme: "light", from: "company" });
    expect(effectiveUi(look, { ...DEFAULT_UI, theme: "dark" }, null)).toMatchObject({ theme: "dark", from: "account" });
    expect(effectiveUi(look, { ...DEFAULT_UI, theme: "dark" }, { ...DEFAULT_UI, font: "xl" })).toMatchObject({ theme: "system", font: "xl", from: "device" });
  });
  it("이 기기 쿠키: 깨졌으면 없는 것으로", () => {
    expect(parseDeviceUi(deviceUiCookie({ theme: "dark", font: "sm", density: "roomy" }))).toEqual({ theme: "dark", font: "sm", density: "roomy" });
    expect(parseDeviceUi("%%%")).toBeNull();
    expect(parseDeviceUi(undefined)).toBeNull();
    expect(normUi({ theme: "x" })).toEqual(DEFAULT_UI);
  });
});

describe("홈 화면 앱·알림 처음 값(3묶음)", () => {
  it("모르는 값은 처음 값으로, '0'·'1'은 끄고 켬", async () => {
    const { normInstall, DEFAULT_INSTALL } = await import("@/modules/platform/app-look-rules");
    expect(normInstall(undefined)).toEqual(DEFAULT_INSTALL);
    expect(normInstall({ display: "evil", start: "/admin", hintDays: 99 })).toEqual(DEFAULT_INSTALL);
    expect(normInstall({ display: "fullscreen", start: "/todo", hint: "0", hintDays: "14", askPush: false, horn: "1" })).toEqual({ display: "fullscreen", start: "/todo", hint: false, hintDays: 14, askPush: false, horn: true });
  });
  it("바뀐 것을 글로 남긴다", () => {
    const next = normLook({ ...DEFAULT_LOOK, install: { ...DEFAULT_LOOK.install, display: "minimal-ui", start: "/tv" } });
    const d = lookDiff(DEFAULT_LOOK, next) ?? "";
    expect(d).toContain("브라우저처럼");
    expect(d).toContain("TV 현황판");
  });
  it("조용한 시간: 밤을 넘어가도 맞게", async () => {
    const { inQuiet } = await import("@/app/_horn");
    const at = (h: number, m = 0) => new Date(2026, 11, 4, h, m);
    expect(inQuiet(["22:00", "07:00"], at(23))).toBe(true);
    expect(inQuiet(["22:00", "07:00"], at(6, 59))).toBe(true);
    expect(inQuiet(["22:00", "07:00"], at(7))).toBe(false);
    expect(inQuiet(["12:00", "13:00"], at(12, 30))).toBe(true);
    expect(inQuiet(["12:00", "13:00"], at(13))).toBe(false);
    expect(inQuiet(null, at(23))).toBe(false);
  });
});
