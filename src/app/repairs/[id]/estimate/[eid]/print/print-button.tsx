"use client";
import { Button } from "../../../../../_ui";

export function PrintButton({ label = "인쇄(2부)" }: { label?: string }) {
  return <Button onClick={() => window.print()}>{label}</Button>;
}
