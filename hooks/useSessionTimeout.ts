"use client";
import { completeClientLogout } from "@/lib/completeLogout";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";

const TIMEOUT_MS = 4 * 60 * 60 * 1000; // 4 hours

export function useSessionTimeout(enabled = true) {
  const queryClient = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resetTimer = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      await completeClientLogout(queryClient, "expired");
    }, TIMEOUT_MS);
  }, [queryClient]);

  useEffect(() => {
    if (!enabled) return;
    const events = ["mousemove", "keydown", "click", "scroll", "touchstart"];
    events.forEach((e) => window.addEventListener(e, resetTimer));
    resetTimer();
    return () => {
      events.forEach((e) => window.removeEventListener(e, resetTimer));
      if (timer.current) clearTimeout(timer.current);
    };
  }, [enabled, resetTimer]);
}
