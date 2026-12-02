import type { ReactNode } from "react";
import { radioDj, radioShow } from "@/lib/radio-brand";

export function DjDialogue({ line, children, className = "" }: { line: string; children?: ReactNode; className?: string }) {
  return (
    <div className={`vn-dialogue ${className}`.trim()}>
      <div className="vn-nameplate assistant"><span>{radioDj}</span><small>{radioShow} · ON AIR</small></div>
      <p className="vn-line" aria-live="polite">{line}</p>
      {children}
    </div>
  );
}
