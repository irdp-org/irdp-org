"use client";

import { useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";

/**
 * Tab strip + year picker for the employee dashboard. Panels arrive already
 * rendered on the server (only the ones this viewer may see), so switching
 * tabs is instant and no extra data reaches the browser.
 */
export function Employee360Tabs({
  tabs,
  panels,
  initialTab,
  year,
  years,
}: {
  tabs: { key: string; label: string }[];
  panels: Record<string, ReactNode>;
  initialTab: string;
  year: number;
  years: number[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [tab, setTab] = useState(tabs.some((t) => t.key === initialTab) ? initialTab : tabs[0].key);

  function selectTab(key: string) {
    setTab(key);
    const next = new URLSearchParams(params.toString());
    next.set("tab", key);
    window.history.replaceState(null, "", `${pathname}?${next.toString()}`);
  }

  function selectYear(value: string) {
    const next = new URLSearchParams(params.toString());
    next.set("year", value);
    next.set("tab", tab);
    router.push(`${pathname}?${next.toString()}`, { scroll: false });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end gap-4 border-b border-border">
        <div className="-mb-px flex flex-1 gap-5 overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => selectTab(t.key)}
              className={cn(
                "shrink-0 border-b-2 pb-2 text-sm transition-colors",
                tab === t.key ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <select
          value={year}
          onChange={(e) => selectYear(e.target.value)}
          aria-label="ปี"
          className="mb-1.5 shrink-0 rounded-md border border-input bg-background px-2 py-1 text-sm"
        >
          {years.map((y) => (
            <option key={y} value={y}>
              ปี {y + 543}
            </option>
          ))}
        </select>
      </div>
      <div>{panels[tab]}</div>
    </div>
  );
}
