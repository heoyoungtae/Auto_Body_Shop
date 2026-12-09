// 안쪽 골격 그림(위에서 본 골격도, 대표 2026-12-10 "가능한 한 모든 부위를 예상해 만들어 두라").
// 법정 성능·상태점검기록부의 라디에이터 서포트(외판 1랭크)와 주요 골격(A·B·C랭크)을 겉 그림에서 보이지 않으므로 따로 그린다.
// 모든 차형이 같은 그림을 쓰고, 없는 부위(패키지 트레이: 세단·쿠페만, 트렁크 플로어: 화물·픽업 없음)는 차형에서 뺀다(선화도 따로).
// scripts/car-art/frame.py 로 만든다(선화 public/car/frame.svg 와 같이).
import type { Shape } from "./body-map";

export const FRAME_SIL = "M48 6 H422 Q462 6 462 46 V154 Q462 194 422 194 H48 Q8 194 8 154 V46 Q8 6 48 6 Z";
/** 차형 묶음별 선화: 세단·쿠페(전부) / 그 밖(패키지 트레이 없음) / 화물·픽업(트렁크 플로어도 없음) */
export const frameArt = (kind: "sedan" | "other" | "cargo") => ({ img: kind === "sedan" ? "/car/frame-sedan.svg" : kind === "cargo" ? "/car/frame-cargo.svg" : "/car/frame.svg", x: 0, y: 0, w: 470, h: 200 });
export const FRAME_SHAPES: Shape[] = [
  { part: "front_panel", d: "M14 28 H26 V172 H14 Z", box: [14, 28, 12, 144] },
  { part: "radiator_support", d: "M26 40 H40 V160 H26 Z", box: [26, 40, 14, 120] },
  { part: "cross_member", d: "M40 52 H54 V148 H40 Z", box: [40, 52, 14, 96] },
  { part: "r_f_member", d: "M54 56 H150 V72 H54 Z", box: [54, 56, 96, 16] },
  { part: "l_f_member", d: "M54 128 H150 V144 H54 Z", box: [54, 128, 96, 16] },
  { part: "r_f_wheelhouse", d: "M64 10 H128 V46 H64 Z", box: [64, 10, 64, 36] },
  { part: "l_f_wheelhouse", d: "M64 154 H128 V190 H64 Z", box: [64, 154, 64, 36] },
  { part: "r_inside", d: "M54 46 H128 V10 H150 V56 H54 Z", box: [54, 10, 96, 46] },
  { part: "l_inside", d: "M54 144 H150 V190 H128 V154 H54 Z", box: [54, 144, 96, 46] },
  { part: "dash_panel", d: "M150 20 H166 V180 H150 Z", box: [150, 20, 16, 160] },
  { part: "floor_panel", d: "M166 20 H318 V180 H166 Z", box: [166, 20, 152, 160] },
  { part: "package_tray", d: "M318 30 H334 V170 H318 Z", box: [318, 30, 16, 140] },
  { part: "r_r_wheelhouse", d: "M342 10 H402 V46 H342 Z", box: [342, 10, 60, 36] },
  { part: "l_r_wheelhouse", d: "M342 154 H402 V190 H342 Z", box: [342, 154, 60, 36] },
  { part: "r_r_member", d: "M334 56 H446 V72 H334 Z", box: [334, 56, 112, 16] },
  { part: "l_r_member", d: "M334 128 H446 V144 H334 Z", box: [334, 128, 112, 16] },
  { part: "trunk_floor", d: "M334 72 H446 V128 H334 Z", box: [334, 72, 112, 56] },
  { part: "rear_panel", d: "M446 28 H458 V172 H446 Z", box: [446, 28, 12, 144] },
];
