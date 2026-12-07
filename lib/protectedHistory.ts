export type ProtectedRole = "teacher" | "parent" | "admin";

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export function shouldRevalidateRestoredPage(
  persisted: boolean,
  navigationType: string | undefined,
  sessionEndedLocally: boolean,
) {
  return persisted || navigationType === "back_forward" || sessionEndedLocally;
}

export async function isProtectedSessionCurrent(
  role: ProtectedRole,
  expectedPrincipal: string,
  fetcher: FetchLike = fetch,
) {
  const endpoint = role === "admin" ? "/api/admin/me" : "/api/auth/me";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetcher(endpoint, {
      cache: "no-store",
      credentials: "include",
      headers: { "Cache-Control": "no-cache" },
      signal: controller.signal,
    });
    if (!response.ok) return false;
    const data = await response.json().catch(() => null);
    return role === "admin"
      ? data?.authenticated === true
        && typeof data.email === "string"
        && data.email.toLowerCase() === expectedPrincipal.toLowerCase()
      : data?.role === role && data?.uid === expectedPrincipal;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}
