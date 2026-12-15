import { Download, Music } from "lucide-react";
import { ORG_SONG } from "@/lib/org-song";

/** เพลงประจำองค์กร — players for each version, sheet music, and the lyrics. */
export function OrgSong() {
  const s = ORG_SONG;
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-white">
      <div className="flex items-center gap-3 border-b border-border bg-surface px-4 py-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10">
          <Music className="h-4 w-4 text-primary" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground">
            เพลงประจำองค์กร “{s.title}”
          </p>
          <p className="text-xs text-muted-foreground">
            คำร้อง {s.lyricist} · เรียบเรียง {s.arranger}
          </p>
        </div>
        <a href={s.sheetUrl} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-xs text-primary">
          <Download className="h-3.5 w-3.5" /> โน้ตเพลง
        </a>
      </div>
      <div className="flex flex-col gap-3 px-4 py-4">
        {s.versions.map((v) => (
          <div key={v.src} className="flex flex-col gap-1">
            <p className="text-xs text-muted-foreground">{v.label}</p>
            <audio controls preload="none" src={v.src} className="h-9 w-full" />
          </div>
        ))}
        <details className="rounded-xl bg-surface px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium text-foreground">เนื้อเพลง</summary>
          <div className="mt-2 flex flex-col gap-3 text-sm leading-relaxed text-foreground">
            {s.lyrics.map((stanza, i) => (
              <p key={i} className={stanza.length === 1 ? "text-xs italic text-muted-foreground" : ""}>
                {stanza.map((line, j) => (
                  <span key={j} className="block">{line}</span>
                ))}
              </p>
            ))}
          </div>
        </details>
      </div>
    </div>
  );
}
