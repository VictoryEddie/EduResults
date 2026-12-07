"use client";

import { firestoreCacheReady } from "@/lib/firebase";
import { useEffect, useState } from "react";

export default function FirebaseCacheGuard({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    void firestoreCacheReady.finally(() => {
      if (active) setReady(true);
    });
    return () => { active = false; };
  }, []);

  return ready ? children : null;
}
