"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Lock, LockOpen, Plus, Users } from "lucide-react";
import { createVaultKey, deleteVaultItem, resetPrivateVault, saveVaultItem } from "@/app/(app)/vault/actions";
import { EntryRow } from "@/components/vault/EntryRow";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatThaiDate } from "@/lib/format-th";
import { decryptText, deriveKey, encryptText, newSalt } from "@/lib/vault-client";
import { MIN_PASSPHRASE, VERIFIER_TEXT, cleanEntry, type VaultEntry } from "@/lib/vault-shared";

export type SharedItem = { id: string; entry: VaultEntry | null; viewed: { byName: string; at: string } | null };
type VaultKey = { salt: string; iterations: number; verifier: string };
type Editing = { id?: string; adminVisible: boolean; entry: VaultEntry };

const IDLE_MS = 5 * 60 * 1000;
const AWAY_MS = 2 * 60 * 1000;
const EMPTY: VaultEntry = { label: "", username: "", secret: "", note: "" };
const PRESETS = ["อีเมลองค์กร", "เครื่องพิมพ์ / ถ่ายเอกสาร", "อินเทอร์เน็ต / Wi-Fi", "คอมพิวเตอร์", "ระบบบัญชี"];
const card = "rounded-xl border border-border bg-card";

export function VaultClient({
  issued,
  vaultKey,
  privateItems,
  sharedItems,
  sharedReady,
}: {
  issued: { label: string; value: string }[];
  vaultKey: VaultKey | null;
  privateItems: { id: string; data: string }[];
  sharedItems: SharedItem[];
  sharedReady: boolean;
}) {
  const router = useRouter();
  const [key, setKey] = useState<CryptoKey | null>(null);
  const [opened, setOpened] = useState<{ id: string; entry: VaultEntry }[]>([]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();

  const lock = useCallback(() => {
    setKey(null);
    setOpened([]);
    setEditing(null);
  }, []);

  useEffect(() => {
    if (!key) return;
    let live = true;
    Promise.all(privateItems.map(async (i) => ({ id: i.id, entry: cleanEntry(JSON.parse(await decryptText(key, i.data))) })))
      .then((list) => live && setOpened(list))
      .catch(() => live && setError("เปิดบางรายการไม่ได้"));
    return () => {
      live = false;
    };
  }, [key, privateItems]);

  // Lock by itself: after a while untouched, or after the app was in the background.
  useEffect(() => {
    if (!key) return;
    let timer = window.setTimeout(lock, IDLE_MS);
    let hiddenAt = 0;
    const touch = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(lock, IDLE_MS);
    };
    const visibility = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > AWAY_MS) lock();
    };
    document.addEventListener("pointerdown", touch);
    document.addEventListener("keydown", touch);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", touch);
      document.removeEventListener("keydown", touch);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [key, lock]);

  const run = (action: () => Promise<{ error?: string }>, done?: () => void) => {
    setError(null);
    setConfirmId(null);
    startTransition(async () => {
      const res = await action();
      if (res.error) return setError(res.error);
      done?.();
      router.refresh();
    });
  };

  const actions = (item: Editing & { id: string }) => (
    <div className="flex items-center gap-3 pt-1 text-xs">
      <button type="button" className="text-primary" onClick={() => setEditing(item)}>
        แก้ไข
      </button>
      {confirmId === item.id ? (
        <>
          <button type="button" className="text-danger" disabled={busy} onClick={() => run(() => deleteVaultItem(item.id))}>
            ยืนยันลบ
          </button>
          <button type="button" className="text-muted-foreground" onClick={() => setConfirmId(null)}>
            ยกเลิก
          </button>
        </>
      ) : (
        <button type="button" className="text-muted-foreground" onClick={() => setConfirmId(item.id)}>
          ลบ
        </button>
      )}
    </div>
  );

  return (
    <div className="flex max-w-xl flex-col gap-5">
      {error && <p className="text-sm text-danger">{error}</p>}

      {issued.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-foreground">ที่องค์กรออกให้</h2>
          <ul className={`${card} divide-y divide-border`}>
            {issued.map((i) => (
              <li key={i.label} className="px-3 py-2.5">
                <EntryRow entry={{ ...EMPTY, label: i.label, secret: i.value }} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            {key ? <LockOpen className="h-4 w-4 text-success" /> : <Lock className="h-4 w-4" />} ส่วนตัว — แอดมินไม่เห็น
          </h2>
          {key && (
            <div className="flex items-center gap-2">
              <button type="button" className="text-xs text-muted-foreground" onClick={lock}>
                ล็อก
              </button>
              <Button type="button" size="sm" onClick={() => setEditing({ adminVisible: false, entry: EMPTY })}>
                <Plus className="h-3.5 w-3.5" /> เพิ่ม
              </Button>
            </div>
          )}
        </div>
        {key ? (
          opened.length === 0 ? (
            <p className={`${card} px-3 py-6 text-center text-sm text-muted-foreground`}>ยังไม่มีรายการ</p>
          ) : (
            <ul className={`${card} divide-y divide-border`}>
              {opened.map((i) => (
                <li key={i.id} className="px-3 py-2.5">
                  <EntryRow entry={i.entry}>{actions({ id: i.id, adminVisible: false, entry: i.entry })}</EntryRow>
                </li>
              ))}
            </ul>
          )
        ) : (
          <Unlock vaultKey={vaultKey} count={privateItems.length} onOpen={setKey} onReset={() => run(resetPrivateVault)} />
        )}
      </section>

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <Users className="h-4 w-4" /> แอดมินเห็นได้
          </h2>
          {sharedReady && (
            <Button type="button" size="sm" variant="outline" onClick={() => setEditing({ adminVisible: true, entry: EMPTY })}>
              <Plus className="h-3.5 w-3.5" /> เพิ่ม
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">สำหรับรหัสที่อยากให้ฝ่าย IT ช่วยดูได้ ทุกครั้งที่แอดมินเปิดดู คุณจะได้รับแจ้งเตือน</p>
        {!sharedReady && <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">ส่วนนี้ยังไม่เปิดใช้งาน</p>}
        {sharedItems.length > 0 && (
          <ul className={`${card} divide-y divide-border`}>
            {sharedItems.map((i) => (
              <li key={i.id} className="px-3 py-2.5">
                {i.entry ? (
                  <EntryRow entry={i.entry}>
                    {i.viewed && (
                      <p className="text-xs text-warning">
                        {i.viewed.byName} เปิดดูล่าสุด {formatThaiDate(i.viewed.at)}
                      </p>
                    )}
                    {actions({ id: i.id, adminVisible: true, entry: i.entry })}
                  </EntryRow>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    เปิดรายการนี้ไม่ได้{" "}
                    <button type="button" className="text-danger" onClick={() => run(() => deleteVaultItem(i.id))}>
                      ลบ
                    </button>
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
          {editing && (
            <EntryForm
              key={editing.id ?? "new"}
              editing={editing}
              canShare={sharedReady}
              canHide={!!key}
              busy={busy}
              error={error}
              onCancel={() => setEditing(null)}
              onSave={(adminVisible, entry) =>
                run(
                  async () =>
                    saveVaultItem(
                      adminVisible ? { id: editing.id, adminVisible, entry } : { id: editing.id, adminVisible, sealed: await encryptText(key!, JSON.stringify(cleanEntry(entry))) }
                    ),
                  () => setEditing(null)
                )
              }
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** First time: choose the passphrase. Afterwards: type it to open the private part. */
function Unlock({ vaultKey, count, onOpen, onReset }: { vaultKey: VaultKey | null; count: number; onOpen: (k: CryptoKey) => void; onReset: () => void }) {
  const router = useRouter();
  const [pass, setPass] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!vaultKey && pass.length < MIN_PASSPHRASE) return setError(`ใช้อย่างน้อย ${MIN_PASSPHRASE} ตัวอักษร`);
    if (!vaultKey && pass !== again) return setError("พิมพ์สองช่องไม่ตรงกัน");
    setWorking(true);
    try {
      if (vaultKey) {
        const key = await deriveKey(pass, vaultKey.salt, vaultKey.iterations);
        const check = await decryptText(key, vaultKey.verifier).catch(() => null);
        if (check !== VERIFIER_TEXT) return setError("รหัสตู้เซฟไม่ถูกต้อง");
        onOpen(key);
      } else {
        const salt = newSalt();
        const key = await deriveKey(pass, salt);
        const res = await createVaultKey({ salt, verifier: await encryptText(key, VERIFIER_TEXT) });
        if (res.error) return setError(res.error);
        onOpen(key);
        router.refresh();
      }
    } finally {
      setWorking(false);
    }
  }

  return (
    <form onSubmit={submit} className={`${card} flex flex-col gap-2 p-3`}>
      <p className="text-xs text-muted-foreground">
        {vaultKey
          ? `มี ${count} รายการ ใส่รหัสตู้เซฟเพื่อเปิด`
          : `ตั้ง "รหัสตู้เซฟ" ของคุณก่อน (คนละรหัสกับอีเมล อย่างน้อย ${MIN_PASSPHRASE} ตัว) — ถ้าลืม จะกู้รายการส่วนตัวไม่ได้ แม้แต่แอดมิน`}
      </p>
      <Input type="password" autoComplete="off" placeholder="รหัสตู้เซฟ" value={pass} onChange={(e) => setPass(e.target.value)} />
      {!vaultKey && <Input type="password" autoComplete="off" placeholder="พิมพ์อีกครั้ง" value={again} onChange={(e) => setAgain(e.target.value)} />}
      {error && <p className="text-sm text-danger">{error}</p>}
      <Button type="submit" disabled={working || !pass}>
        {working ? "กำลังเปิด…" : vaultKey ? "ปลดล็อก" : "สร้างตู้เซฟ"}
      </Button>
      {vaultKey &&
        (confirmReset ? (
          <p className="text-xs text-muted-foreground">
            รายการส่วนตัวทั้ง {count} รายการจะถูกลบถาวร{" "}
            <button type="button" className="text-danger" onClick={onReset}>
              ยืนยันล้าง
            </button>{" "}
            <button type="button" onClick={() => setConfirmReset(false)}>
              ยกเลิก
            </button>
          </p>
        ) : (
          <button type="button" className="self-start text-xs text-muted-foreground" onClick={() => setConfirmReset(true)}>
            ลืมรหัสตู้เซฟ
          </button>
        ))}
    </form>
  );
}

function EntryForm({
  editing,
  canShare,
  canHide,
  busy,
  error,
  onSave,
  onCancel,
}: {
  editing: Editing;
  canShare: boolean;
  canHide: boolean;
  busy: boolean;
  error: string | null;
  onSave: (adminVisible: boolean, entry: VaultEntry) => void;
  onCancel: () => void;
}) {
  const [entry, setEntry] = useState(editing.entry);
  const [adminVisible, setAdminVisible] = useState(editing.adminVisible);
  const set = (patch: Partial<VaultEntry>) => setEntry((v) => ({ ...v, ...patch }));
  const isEmail = /เมล|mail/i.test(entry.label);
  const blocked = !adminVisible && !canHide;

  return (
    <form
      className="flex min-w-0 flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!blocked && entry.label.trim() && entry.secret) onSave(adminVisible, entry);
      }}
    >
      <DialogHeader>
        <DialogTitle>{editing.id ? "แก้ไขรหัส" : "เพิ่มรหัส"}</DialogTitle>
      </DialogHeader>
      <div className="flex flex-col gap-1.5">
        <Label>ชื่อรายการ</Label>
        <Input list="vault-presets" placeholder="เช่น Wi-Fi สำนักงาน" value={entry.label} onChange={(e) => set({ label: e.target.value })} />
        <datalist id="vault-presets">
          {PRESETS.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label>ชื่อผู้ใช้ (ถ้ามี)</Label>
        <Input autoComplete="off" autoCapitalize="none" value={entry.username} onChange={(e) => set({ username: e.target.value })} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label>รหัส</Label>
        <Input autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={entry.secret} onChange={(e) => set({ secret: e.target.value })} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label>หมายเหตุ (ถ้ามี)</Label>
        <Textarea rows={2} value={entry.note} onChange={(e) => set({ note: e.target.value })} />
      </div>
      {canShare && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={adminVisible} onChange={(e) => setAdminVisible(e.target.checked)} />
          <span>
            ให้แอดมินเห็นได้
            <span className="block text-xs text-muted-foreground">ไม่ติ๊ก = เข้ารหัสด้วยรหัสตู้เซฟของคุณ</span>
          </span>
        </label>
      )}
      {isEmail && <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs">รหัสอีเมลองค์กรเปิดได้ทุกอย่างของคุณ ถ้าจะเก็บ ควรเก็บแบบส่วนตัวเท่านั้น</p>}
      {blocked && <p className="text-xs text-danger">ปลดล็อกตู้ส่วนตัวก่อน จึงจะบันทึกแบบปิดบังแอดมินได้</p>}
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy || blocked || !entry.label.trim() || !entry.secret}>
          {busy ? "กำลังบันทึก…" : "บันทึก"}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          ยกเลิก
        </Button>
      </div>
    </form>
  );
}
