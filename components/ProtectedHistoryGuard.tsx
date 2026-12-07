"use client";

import { hasClientSessionEnded, subscribeToSessionChange } from "@/lib/clientSession";
import { isProtectedSessionCurrent, ProtectedRole, shouldRevalidateRestoredPage } from "@/lib/protectedHistory";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

export default function ProtectedHistoryGuard({
  children,
  role,
  principal,
}: {
  children: React.ReactNode;
  role: ProtectedRole;
  principal: string;
}) {
  const queryClient = useQueryClient();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    let validationGeneration = 0;
    let validationPending = false;
    const root = document.documentElement;
    const hide = () => { root.style.visibility = "hidden"; };
    const show = () => { root.style.visibility = ""; setReady(true); };
    const leaveProtectedArea = () => {
      try { queryClient.clear(); } catch { /* Navigation still removes protected UI. */ }
      window.location.replace("/");
    };
    const validateRestoredPage = async () => {
      const currentValidation = ++validationGeneration;
      validationPending = true;
      hide();
      const sessionIsCurrent = !hasClientSessionEnded()
        && await isProtectedSessionCurrent(role, principal);
      if (!active || currentValidation !== validationGeneration) return;
      validationPending = false;
      if (!sessionIsCurrent || hasClientSessionEnded()) {
        leaveProtectedArea();
        return;
      }
      show();
    };
    const onPageHide = () => {
      validationGeneration++;
      validationPending = false;
      hide();
      setReady(false);
    };
    const onPageShow = (event: PageTransitionEvent) => {
      const navigationType = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      if (shouldRevalidateRestoredPage(event.persisted, navigationType?.type, hasClientSessionEnded())) {
        void validateRestoredPage();
      } else if (!validationPending) {
        show();
      }
    };
    const onFocus = () => { void validateRestoredPage(); };

    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("focus", onFocus);
    const unsubscribeFromSessionChange = subscribeToSessionChange(validateRestoredPage);
    const navigationType = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type;
    if (shouldRevalidateRestoredPage(false, navigationType, hasClientSessionEnded())) void validateRestoredPage();
    else show();
    return () => {
      active = false;
      validationGeneration++;
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("focus", onFocus);
      unsubscribeFromSessionChange();
      root.style.visibility = "";
    };
  }, [principal, queryClient, role]);

  return ready ? children : null;
}
