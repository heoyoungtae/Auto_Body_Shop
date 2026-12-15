"use client";
// 견적서·거래보고 파일 고르기 칸(엑셀·CSV). 사진·PDF는 아직 읽지 못한다고 바로 알려 준다.
// 탐색기에서 파일을 끌어 이 칸에 놓아도 된다(대표 2026-12-15 "끌어 넣기가 안되네")
import { useId, useRef, useState } from "react";
import type { FieldHelpKey } from "@/modules/help/fields";
import { Shell } from "../../_input";

const badFile = (f: File) => (/\.(pdf|jpe?g|png|webp|heic|gif|bmp)$/i.test(f.name) ? "사진·PDF는 아직 읽지 못합니다. 위 '엑셀 양식'에 옮겨 적어 올리거나 표를 복사해 아래에 붙여 넣으세요" : f.size > 15 * 1024 * 1024 ? "15MB 까지입니다" : null);

export function QuoteFile({ helpKey = "qt.file" }: { helpKey?: FieldHelpKey } = {}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const take = (f: File | undefined, el: HTMLInputElement) => {
    setError(null);
    const bad = f && badFile(f);
    if (bad) {
      setError(bad);
      el.value = "";
      setName("");
      return;
    }
    setName(f?.name ?? "");
  };
  return (
    <Shell id={id} helpKey={helpKey} error={error}>
      <div
        className={`flex flex-wrap items-center gap-2 rounded-md text-sm ${over ? "bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]" : ""}`}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length || !input.current) return;
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files[0];
          // 놓은 파일을 숨은 파일 칸에 넣어 '읽기'로 함께 보낸다(한 개만)
          const dt = new DataTransfer();
          dt.items.add(f);
          input.current.files = dt.files;
          take(f, input.current);
        }}
      >
        <input
          ref={input}
          id={id}
          type="file"
          data-assist="upload"
          name="file"
          accept=".xlsx,.xls,.csv,.txt,.htm,.html,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          onChange={(e) => take(e.currentTarget.files?.[0], e.currentTarget)}
          // 브라우저 '파일 선택'·'선택된 파일 없음' 대신 앱 단추(대표 2026-12-10). 칸은 숨기되 필수 알림 자리로 남긴다
          className="sr-only"
        />
        <label htmlFor={id} className="inline-flex h-11 cursor-pointer items-center rounded-md border border-dashed border-[var(--line-strong)] px-3 hover:bg-[var(--accent-soft)]">
          {name ? "다시 고르기" : "+ 파일 고르기"}
        </label>
        <span className={name ? "" : "text-[var(--muted)]"}>{name || (over ? "여기에 놓으세요" : "고른 파일 없음 · 파일을 여기로 끌어 놓아도 됩니다")}</span>
      </div>
    </Shell>
  );
}
