"use client";
// 쓰는 수리 방법(설정 › 견적 기준 › 수리 방법)을 화면 쪽에 채운다. 맨 앞에 두어 다른 화면보다 먼저 그린다
import { setMethods, type MethodsCfg } from "@/modules/repair/method-reg";

export function MethodsInit({ cfg }: { cfg: MethodsCfg }) {
  setMethods(cfg);
  return null;
}
