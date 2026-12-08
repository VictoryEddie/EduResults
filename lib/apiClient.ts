export async function apiMutation(path: string, method: string, body: unknown) {
  const response = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => { throw new Error("The server response was interrupted. Please retry the request."); });
  if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : "The request failed. Please try again.");
  return data;
}
