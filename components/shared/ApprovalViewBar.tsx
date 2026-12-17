"use client";

import { ChevronDown, SlidersHorizontal } from "lucide-react";

export type ApprovalViewChip = { key: string; label: string; count: number };

/** Top of an approvals tab: the "what's waiting for me / everything / what I did"
 * chips, plus the button that opens the (collapsed by default) filters and stats.
 * Shared by the leave and the field-request approval lists. */
export function ApprovalViewBar({
  chips,
  value,
  onChange,
  panelOpen,
  onTogglePanel,
  panelFiltersActive,
}: {
  chips: ApprovalViewChip[];
  value: string;
  onChange: (key: string) => void;
  panelOpen: boolean;
  onTogglePanel: () => void;
  /** True when a filter inside the collapsed panel is narrowing the list. */
  panelFiltersActive: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {chips.map((c, i) => {
        const on = value === c.key;
        return (
          <button
            key={c.key}
            type="button"
            onClick={() => onChange(c.key)}
            className={`flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm transition-colors ${
              on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground hover:bg-surface"
            }`}
          >
            {c.label}
            <span
              className={`rounded-full px-1.5 text-xs ${
                on ? "bg-primary-foreground/20" : i === 0 && c.count > 0 ? "bg-warning/20 text-warning" : "bg-surface text-muted-foreground"
              }`}
            >
              {c.count}
            </span>
          </button>
        );
      })}
      <button
        type="button"
        onClick={onTogglePanel}
        aria-expanded={panelOpen}
        className="ml-auto flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground"
      >
        <SlidersHorizontal className="h-3.5 w-3.5" />
        ตัวกรองและสถิติ
        {panelFiltersActive && <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-label="มีตัวกรองทำงานอยู่" />}
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${panelOpen ? "rotate-180" : ""}`} />
      </button>
    </div>
  );
}
