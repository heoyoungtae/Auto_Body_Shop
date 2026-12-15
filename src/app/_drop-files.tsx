"use client";
// 파일 끌어 놓기(대표 원칙 2026-12-15 "파일 올리는 것은 끌어넣기가 되어야 한다").
// 앱 전체(사무실·휴대폰·고객용·홈페이지)의 모든 파일 칸에 탐색기에서 파일을 끌어 놓을 수 있다. 칸마다 손대지 않아도 된다.
//
// 어느 칸에 들어가나
//  1) 놓은 자리에서 바깥으로 올라가며 처음 만나는 파일 칸(쓸 수 있는 것, 카메라 전용 칸은 뒤로). 패널·양식 안이면 그 칸
//  2) 그런 칸이 없고 화면에 파일 칸이 하나뿐이면 그 칸(화면 어디에 놓아도 됨)
//  고른 칸의 accept(받는 종류)에 맞는 파일만, multiple 이 아니면 첫 파일 하나만 넣는다. 맞는 파일이 없으면 칸이 잠깐 빨갛게 된다.
//  넣은 뒤에는 '파일 고르기'로 고른 것과 똑같이 change 가 일어나므로 칸마다의 확인(크기·형식·사진 줄이기)을 그대로 거친다.
//  data-drop="off" 를 붙인 곳 안에서는 하지 않는다. 자기 끌어 놓기를 가진 곳(preventDefault)은 건드리지 않는다.
// 파일 칸이 없는 곳에 놓아도 브라우저가 그 파일을 열어 화면을 떠나지 않게 막는다.
//
// 열려 있는 파일도 올라가게(대표 2026-12-15 "파일이 열려 있어도 업로드 되게 하라")
//  엑셀 등에서 연 채로 고른 파일은 보낼 때 브라우저가 다시 읽다가 막히거나(잠김) '파일이 바뀜'으로 실패한다.
//  그래서 고르거나 끌어 놓는 순간 내용을 바로 읽어 메모리 사본으로 칸을 바꿔 둔다. 보낼 때는 사본이 간다.
//  고를 때조차 읽지 못하면 칸에 알림을 걸어 보내기 전에 무엇을 할지 알려 준다.
import { useEffect } from "react";

const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files");
const usable = (i: HTMLInputElement) => !i.disabled && !i.closest("[data-drop='off'], fieldset[disabled]");

/** 이 자리에 놓으면 들어갈 파일 칸과 강조할 자리 */
function targetOf(el: EventTarget | null): { input: HTMLInputElement; zone: HTMLElement } | null {
  let p = el instanceof Element ? el : null;
  if (p?.closest("[data-drop='off']")) return null;
  while (p && p !== document.body && p !== document.documentElement) {
    const list = Array.from(p.querySelectorAll<HTMLInputElement>("input[type=file]")).filter(usable);
    if (list.length) {
      const input = list.find((i) => !i.hasAttribute("capture")) ?? list[0];
      // 화면 전체 틀까지 올라갔으면 칸 둘레만 강조
      const zone = p.tagName === "MAIN" || p.tagName === "BODY" ? (input.parentElement ?? (p as HTMLElement)) : (p as HTMLElement);
      return { input, zone };
    }
    p = p.parentElement;
  }
  const all = Array.from(document.querySelectorAll<HTMLInputElement>("input[type=file]")).filter((i) => usable(i) && !i.hasAttribute("capture"));
  if (all.length === 1) return { input: all[0], zone: all[0].closest<HTMLElement>("section, form, fieldset, div") ?? all[0].parentElement ?? all[0] };
  return null;
}

/** accept="image/*,.xlsx,application/pdf" 에 맞나 */
export function accepts(accept: string, f: { name: string; type: string }) {
  const rules = accept
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!rules.length) return true;
  const name = f.name.toLowerCase();
  const type = (f.type || "").toLowerCase();
  return rules.some((r) => (r.startsWith(".") ? name.endsWith(r) : r.endsWith("/*") ? type.startsWith(r.slice(0, -1)) : type === r));
}

/** 사본으로 바꿔 둘 최대 크기(이보다 크면 그대로 둔다) */
const COPY_MAX = 100 * 1024 * 1024;
const copied = new WeakSet<File>();
const flagged = new WeakSet<HTMLInputElement>();

/** 고른 파일을 바로 읽어 메모리 사본으로 바꿔 둔다 */
export async function snapshotFiles(input: HTMLInputElement) {
  const list = Array.from(input.files ?? []);
  if (!list.length || list.every((f) => copied.has(f) || f.size > COPY_MAX)) return;
  if (flagged.has(input)) {
    flagged.delete(input);
    input.setCustomValidity("");
  }
  try {
    const out = await Promise.all(
      list.map(async (f) => {
        if (copied.has(f) || f.size > COPY_MAX) return f;
        const c = new File([await f.arrayBuffer()], f.name, { type: f.type, lastModified: f.lastModified });
        copied.add(c);
        return c;
      }),
    );
    // 읽는 사이 다른 파일을 골랐으면 그대로 둔다
    const now = Array.from(input.files ?? []);
    if (now.length !== list.length || now.some((f, i) => f !== list[i])) return;
    const dt = new DataTransfer();
    for (const f of out) dt.items.add(f);
    input.files = dt.files;
  } catch {
    flagged.add(input);
    input.setCustomValidity("파일을 읽지 못했습니다. 다른 프로그램이 이 파일을 쓰는 중이면 그 프로그램에서 '다른 이름으로 저장'한 파일을 고르거나 닫은 뒤 다시 고르세요");
    input.reportValidity();
  }
}

export function DropFiles() {
  useEffect(() => {
    const picked = (e: Event) => {
      const t = e.target;
      if (t instanceof HTMLInputElement && t.type === "file") void snapshotFiles(t);
    };
    document.addEventListener("change", picked, true);
    let lit: HTMLElement | null = null;
    const light = (z: HTMLElement | null, mark = "over") => {
      if (lit && lit !== z) lit.removeAttribute("data-drop-zone");
      lit = z;
      if (z) z.setAttribute("data-drop-zone", mark);
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      const t = targetOf(e.target);
      e.dataTransfer!.dropEffect = t ? "copy" : "none";
      light(t?.zone ?? null);
    };
    const leave = (e: DragEvent) => {
      // 창 밖으로 나가면 강조를 끈다
      if (!e.relatedTarget) light(null);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      const t = targetOf(e.target);
      light(null);
      if (!t) return;
      const files = Array.from(e.dataTransfer!.files).filter((f) => accepts(t.input.accept, f));
      if (!files.length) {
        light(t.zone, "bad");
        setTimeout(() => light(null), 1500);
        return;
      }
      const dt = new DataTransfer();
      for (const f of t.input.multiple ? files : files.slice(0, 1)) dt.items.add(f);
      t.input.files = dt.files;
      t.input.dispatchEvent(new Event("input", { bubbles: true }));
      t.input.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const end = () => light(null);
    document.addEventListener("dragover", over);
    document.addEventListener("dragleave", leave);
    document.addEventListener("drop", drop);
    document.addEventListener("dragend", end);
    return () => {
      document.removeEventListener("change", picked, true);
      document.removeEventListener("dragover", over);
      document.removeEventListener("dragleave", leave);
      document.removeEventListener("drop", drop);
      document.removeEventListener("dragend", end);
    };
  }, []);
  return null;
}
