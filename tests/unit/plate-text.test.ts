import { describe, expect, it } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Plate } from "@/app/_plate";

const html = (v: ReactNode) => renderToStaticMarkup(createElement(Plate, { v }));

describe("차량번호 가운데 글자(대표 2026-12-19 안 A)", () => {
  it("가운데 한글만 작은 글자로 감싼다", () => {
    expect(html("331거7221")).toBe('331<span class="plate-mid">거</span>7221');
    expect(html("38어3948")).toBe('38<span class="plate-mid">어</span>3948');
  });
  it("글 안의 차량번호도, 여러 대도", () => {
    expect(html("홍길동 · 12가3456, 34나5678 쏘나타")).toBe('홍길동 · 12<span class="plate-mid">가</span>3456, 34<span class="plate-mid">나</span>5678 쏘나타');
  });
  it("차량번호가 없거나 글이 아니면 그대로", () => {
    expect(html("번호 없음")).toBe("번호 없음");
    expect(html(null)).toBe("");
    expect(html(createElement("b", null, "차량 없음"))).toBe("<b>차량 없음</b>");
  });
});
