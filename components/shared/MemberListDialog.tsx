"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** Admin-managed list of employees (DCC, confidential readers, IT team, …):
 * shows current members with a remove button and a picker to add one. */
export function MemberListDialog({
  open,
  onOpenChange,
  title,
  description,
  emptyText,
  controllers,
  employeeOptions,
  onAdd,
  onRemove,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  emptyText: string;
  controllers: { employee_id: string; full_name: string }[];
  employeeOptions: { id: string; full_name: string }[];
  onAdd: (employeeId: string) => Promise<{ error?: string }>;
  onRemove: (employeeId: string) => Promise<{ error?: string }>;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState("");
  const [isPending, startTransition] = useTransition();

  const availableToAdd = employeeOptions.filter((e) => !controllers.some((c) => c.employee_id === e.id));

  function handleAdd() {
    if (!selected) return;
    startTransition(async () => {
      await onAdd(selected);
      setSelected("");
      router.refresh();
    });
  }

  function handleRemove(employeeId: string) {
    startTransition(async () => {
      await onRemove(employeeId);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            {controllers.length === 0 ? (
              <p className="text-sm text-muted-foreground">{emptyText}</p>
            ) : (
              controllers.map((c) => (
                <div key={c.employee_id} className="flex items-center justify-between rounded-lg bg-surface px-3 py-2 text-sm">
                  <span>{c.full_name}</span>
                  <button type="button" disabled={isPending} onClick={() => handleRemove(c.employee_id)}>
                    <X className="h-4 w-4 text-muted-foreground hover:text-danger" />
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="flex gap-2">
            <Select value={selected} onValueChange={setSelected}>
              <SelectTrigger className="flex-1"><SelectValue placeholder="เลือกพนักงาน" /></SelectTrigger>
              <SelectContent>
                {availableToAdd.map((e) => (
                  <SelectItem key={e.id} value={e.id}>{e.full_name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="button" disabled={!selected || isPending} onClick={handleAdd}>
              เพิ่ม
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
