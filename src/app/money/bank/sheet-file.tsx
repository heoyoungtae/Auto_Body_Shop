"use client";
// 엑셀·CSV 파일 고르기 칸(입력도우미 Shell 안). 은행·카드사·홈택스가 준 원본 그대로 받는다
import { useId, useState } from "react";
import type { FieldHelpKey } from "@/modules/help/fields";
import { Shell } from "../../_input";

export function SheetFile({ help = "bank.file" }: { help?: FieldHelpKey } = {}) {
  const id = useId();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <Shell id={id} helpKey={help} required error={error}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input
          id={id}
          type="file"
          data-assist="upload"
          name="file"
          required
          accept=".xlsx,.xls,.csv,.txt,.htm,.html,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            setError(null);
            if (f && f.size > 15 * 1024 * 1024) {
              setError("15MB 까지입니다. 기간을 나눠 내려받아 주세요");
              e.currentTarget.value = "";
              setName("");
              return;
            }
            if (f && /\.pdf$/i.test(f.name)) {
              setError("PDF 는 읽지 못합니다. 은행·카드사 화면에서 '엑셀'로 받아 주세요");
              e.currentTarget.value = "";
              setName("");
              return;
            }
            setName(f?.name ?? "");
          }}
          // 브라우저 '파일 선택'·'선택된 파일 없음' 대신 앱 단추(대표 2026-12-10). 칸은 숨기되 필수 알림 자리로 남긴다
          className="sr-only"
        />
        <label htmlFor={id} className="inline-flex h-11 cursor-pointer items-center rounded-md border border-dashed border-[var(--line-strong)] px-3 hover:bg-[var(--accent-soft)]">
          {name ? "다시 고르기" : "+ 파일 고르기"}
        </label>
        <span className={name ? "" : "text-[var(--muted)]"}>{name || "고른 파일 없음"}</span>
      </div>
    </Shell>
  );
}
