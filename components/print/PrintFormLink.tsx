import { Printer } from "lucide-react";

/** Icon link that opens a printable form (/print/...) in a new tab — sits next to the "ออกใบ…" (Google Doc) buttons. */
export function PrintFormLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={label}
      aria-label={label}
      className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-surface hover:text-primary"
    >
      <Printer className="h-4 w-4" />
    </a>
  );
}
