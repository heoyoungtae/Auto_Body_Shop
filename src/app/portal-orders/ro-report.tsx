"use client";
// 업체 주문 쪽 결과보고서 칩(대표 2026-12-15 "이곳의 결과보고서도 작업공정의 결과보고서와 동일하게"):
// 수리 건이 이어진 주문은 작업 공정(작업 보드)과 같은 결과보고서 창을 로그인한 본인 이름으로 연다.
// 상품화 완료된 차는 그 창이 잠겨 보기만 된다. 수리 건이 없는 주문만 예전 보기 창(ReportDialog)을 쓴다.
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ReportWindow } from "../work/tablet/report-window";

export function RoReport({ chip, roId, plate }: { chip: ReactNode; roId: string; plate: string }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title="눌러서 결과보고서 창 열기(작업 공정과 같은 창)" className="cursor-pointer">
        {chip}
      </button>
      {open && (
        <ReportWindow
          roId={roId}
          plate={plate}
          board
          onClose={() => {
            setOpen(false);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
