"use client";

import { useEffect, useRef } from "react";
import { touchPresence } from "@/app/(app)/profile/presence-actions";

const BEAT_MS = 2 * 60 * 1000;
const MIN_GAP_MS = 60 * 1000;

/**
 * Tells the server "this person is using the system" every 2 minutes while
 * the tab is visible (and once when it becomes visible again). Polling, not a
 * websocket: phones suspend background PWAs, which made socket presence
 * flicker; "seen in the last 5 minutes" is what the UI shows anyway.
 */
export function PresenceHeartbeat() {
  const last = useRef(0);

  useEffect(() => {
    const beat = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - last.current < MIN_GAP_MS) return;
      last.current = now;
      touchPresence().catch(() => {});
    };
    beat();
    const timer = window.setInterval(beat, BEAT_MS);
    document.addEventListener("visibilitychange", beat);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", beat);
    };
  }, []);

  return null;
}
