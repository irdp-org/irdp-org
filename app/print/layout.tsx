// Every printable form the system produces (/print/*) uses Sarabun — the
// typeface IRDP's paper forms are set in — self-hosted like the app fonts
// (see app/layout.tsx for why not next/font/google).
import "@fontsource/sarabun/400.css";
import "@fontsource/sarabun/500.css";
import "@fontsource/sarabun/700.css";

export default function PrintLayout({ children }: { children: React.ReactNode }) {
  return <div style={{ fontFamily: '"Sarabun", "TH Sarabun New", sans-serif' }}>{children}</div>;
}
