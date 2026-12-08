const SESSION_END_CHANNEL = "eduresults-session-ended";
const SESSION_CHANGE_CHANNEL = "eduresults-session-changed";
const SESSION_ENDED_KEY = "eduresults-session-ended-locally";
let activeSessionEndMarker: string | null = null;

export async function withClientSessionMutation<T>(operation: () => Promise<T>): Promise<T> {
  if (typeof navigator === "undefined" || typeof document === "undefined") return operation();
  if (!navigator.locks) throw new Error("This browser cannot safely coordinate sign-in across tabs. Close other tabs or use a current browser, then try again.");
  return navigator.locks.request("eduresults-session-mutation", operation);
}

export function markClientSessionEnded() {
  const marker = `${Date.now()}:${Math.random()}`;
  activeSessionEndMarker = marker;
  if (typeof window === "undefined") return marker;
  try { window.sessionStorage.setItem(SESSION_ENDED_KEY, marker); } catch { /* Server validation remains authoritative. */ }
  try { window.localStorage.setItem(SESSION_ENDED_KEY, marker); } catch { /* Keep the per-tab marker when shared storage is unavailable. */ }
  return marker;
}

export function clearClientSessionEnded() {
  activeSessionEndMarker = null;
  if (typeof window === "undefined") return;
  try { window.sessionStorage.removeItem(SESSION_ENDED_KEY); } catch { /* Server validation remains authoritative. */ }
  try { window.localStorage.removeItem(SESSION_ENDED_KEY); } catch { /* A successful login still has an authoritative server session. */ }
}

export function hasClientSessionEnded() {
  if (activeSessionEndMarker) return true;
  if (typeof window === "undefined") return false;
  try {
    if (window.sessionStorage.getItem(SESSION_ENDED_KEY)) return true;
  } catch { /* Check the origin-wide fallback below. */ }
  try { return Boolean(window.localStorage.getItem(SESSION_ENDED_KEY)); } catch { return false; }
}

export function hideProtectedDocument() {
  if (typeof document === "undefined") return;
  document.documentElement.style.visibility = "hidden";
}

export async function deleteServerSession(maxAttempts = 3): Promise<boolean> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    try {
      const response = await fetch("/api/session", { method: "DELETE", signal: controller.signal });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.success === true) return data.adminSessionRevoked !== false;
      lastError = new Error("The server did not confirm logout.");
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timeout);
    }
    if (attempt < maxAttempts) await new Promise((resolve) => setTimeout(resolve, attempt * 150));
  }
  throw lastError instanceof Error ? lastError : new Error("The server did not confirm logout.");
}

export function broadcastSessionEnd(marker?: string): boolean {
  if (typeof window === "undefined") return false;
  const currentMarker = marker ?? markClientSessionEnded();
  if (marker && activeSessionEndMarker !== currentMarker) return true;
  let delivered = false;
  try {
    if ("BroadcastChannel" in window) {
      const channel = new window.BroadcastChannel(SESSION_END_CHANNEL);
      channel.postMessage(currentMarker);
      channel.close();
      delivered = true;
    }
  } catch {
    // The storage event fallback may still reach other tabs.
  }
  try {
    window.localStorage.setItem(SESSION_END_CHANNEL, currentMarker);
    window.localStorage.removeItem(SESSION_END_CHANNEL);
    delivered = true;
  } catch {
    // Local logout must still finish when browser messaging is unavailable.
  }
  return delivered;
}

export function broadcastSessionChange() {
  if (typeof window === "undefined") return;
  try {
    if ("BroadcastChannel" in window) {
      const channel = new window.BroadcastChannel(SESSION_CHANGE_CHANNEL);
      channel.postMessage("changed");
      channel.close();
    }
  } catch { /* The storage event fallback may still reach other tabs. */ }
  try {
    window.localStorage.setItem(SESSION_CHANGE_CHANNEL, String(Date.now()));
    window.localStorage.removeItem(SESSION_CHANGE_CHANNEL);
  } catch { /* Foreground validation catches a missed notification. */ }
}

export function subscribeToSessionEnd(onSessionEnd: () => void) {
  if (typeof window === "undefined") return () => {};
  let channel: BroadcastChannel | null = null;
  const isCurrentEnd = (marker: unknown) => {
    if (typeof marker !== "string") return false;
    try { return window.localStorage.getItem(SESSION_ENDED_KEY) === marker; } catch { return activeSessionEndMarker === marker; }
  };
  const onMessage = (event: MessageEvent) => { if (isCurrentEnd(event.data)) onSessionEnd(); };
  const onStorage = (event: StorageEvent) => {
    if (event.key === SESSION_END_CHANNEL && isCurrentEnd(event.newValue)) onSessionEnd();
  };
  try {
    if ("BroadcastChannel" in window) {
      channel = new window.BroadcastChannel(SESSION_END_CHANNEL);
      channel.addEventListener("message", onMessage);
    }
  } catch {
    channel = null;
  }
  try { window.addEventListener("storage", onStorage); } catch { /* no cross-tab fallback */ }
  return () => {
    try {
      channel?.removeEventListener("message", onMessage);
      channel?.close();
    } catch { /* already unavailable */ }
    try { window.removeEventListener("storage", onStorage); } catch { /* already unavailable */ }
  };
}

export function subscribeToSessionChange(onSessionChange: () => void) {
  if (typeof window === "undefined") return () => {};
  let channel: BroadcastChannel | null = null;
  const onMessage = () => onSessionChange();
  const onStorage = (event: StorageEvent) => {
    if (event.key === SESSION_CHANGE_CHANNEL && event.newValue) onSessionChange();
  };
  try {
    if ("BroadcastChannel" in window) {
      channel = new window.BroadcastChannel(SESSION_CHANGE_CHANNEL);
      channel.addEventListener("message", onMessage);
    }
  } catch { channel = null; }
  try { window.addEventListener("storage", onStorage); } catch { /* Foreground validation remains available. */ }
  return () => {
    try {
      channel?.removeEventListener("message", onMessage);
      channel?.close();
    } catch { /* already unavailable */ }
    try { window.removeEventListener("storage", onStorage); } catch { /* already unavailable */ }
  };
}
