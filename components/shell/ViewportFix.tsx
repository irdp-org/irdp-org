"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/**
 * iPhone (WebKit) can leave `position: fixed` bars where they sat while the keyboard was open:
 * the bottom tab bar then floats mid-screen until the page is scrolled. So scroll a pixel and back.
 */
export function ViewportFix() {
  const pathname = usePathname();

  useEffect(() => {
    let timer = 0;
    const nudge = () => {
      const el = document.activeElement;
      // Still typing (focus only moved to another field): leave the page alone.
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return;
      const y = window.scrollY;
      window.scrollTo(window.scrollX, y > 0 ? y - 1 : 1);
      window.scrollTo(window.scrollX, y);
    };
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(nudge, 300);
    };
    later(); // after a page change
    document.addEventListener("focusout", later);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("focusout", later);
    };
  }, [pathname]);

  return null;
}
