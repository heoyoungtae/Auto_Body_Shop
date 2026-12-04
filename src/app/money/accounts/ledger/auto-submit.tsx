"use client";
// 고르면 바로 조회(거래처 고르기 등). 안에 든 select 가 바뀌면 그 form 을 보낸다
import type { ReactNode } from "react";

export function AutoSubmit({ children }: { children: ReactNode }) {
  return <span onChange={(e) => (e.target as HTMLSelectElement).form?.requestSubmit()}>{children}</span>;
}
