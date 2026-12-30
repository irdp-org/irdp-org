"use client";

import { useState, useTransition } from "react";
import { KeyRound } from "lucide-react";
import { revealVaultItem } from "@/app/(app)/vault/actions";
import { EntryRow } from "@/components/vault/EntryRow";
import { Button } from "@/components/ui/button";
import type { VaultEntry } from "@/lib/vault-shared";

/** Entries this person left visible to the admin. Each reveal is logged and they are told. */
export function AdminVault({ items }: { items: { id: string; label: string }[] }) {
  const [open, setOpen] = useState<Record<string, VaultEntry>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();

  return (
    <section className="rounded-2xl border border-border bg-white p-4">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
        <KeyRound className="h-4 w-4" /> ตู้เซฟ — ที่เจ้าของให้แอดมินเห็น ({items.length})
      </h2>
      <p className="mt-0.5 text-xs text-muted-foreground">การเปิดดูถูกบันทึก และเจ้าของได้รับแจ้งเตือน</p>
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
      <ul className="mt-2 divide-y divide-border">
        {items.map((i) => (
          <li key={i.id} className="py-2">
            {open[i.id] ? (
              <EntryRow entry={open[i.id]} />
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-sm">{i.label}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    startTransition(async () => {
                      setError(null);
                      const res = await revealVaultItem(i.id);
                      if ("error" in res) return setError(res.error);
                      setOpen((o) => ({ ...o, [i.id]: res.entry }));
                    })
                  }
                >
                  เปิดดู
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
