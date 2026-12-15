"use client";
// 견적서 파일 고르기 칸(엑셀·CSV). 사진·PDF는 아직 읽지 못한다고 바로 알려 준다
import { useId, useState } from "react";
import type { FieldHelpKey } from "@/modules/help/fields";
import { Shell } from "../../_input";

export function QuoteFile({ helpKey = "qt.file" }: { helpKey?: FieldHelpKey } = {}) {
  const id = useId();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <Shell id={id} helpKey={helpKey} error={error}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input
          id={id}
          type="file"
          data-assist="upload"
          name="file"
          accept=".xlsx,.xls,.csv,.txt,.htm,.html,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            setError(null);
            const bad = f && (/\.(pdf|jpe?g|png|webp|heic|gif|bmp)$/i.test(f.name) ? "사진·PDF는 아직 읽지 못합니다. 위 '엑셀 양식'에 옮겨 적어 올리거나 표를 복사해 아래에 붙여 넣으세요" : f.size > 15 * 1024 * 1024 ? "15MB 까지입니다" : null);
            if (bad) {
              setError(bad);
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
