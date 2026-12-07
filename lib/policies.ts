import { DEFAULT_DEMO_ADMIN_EMAIL, DEMO_EMAILS } from "./demoAccounts";

export type PortalRole = "teacher" | "parent";

export { DEMO_EMAILS };

export function isDemoEmail(email: unknown): boolean {
  return typeof email === "string" && [...DEMO_EMAILS.teacher, ...DEMO_EMAILS.parent].some(e => e === email.toLowerCase());
}

export function isDemoAdmin(email: unknown): boolean {
  return typeof email === "string" && email.trim().toLowerCase() === (process.env.DEMO_ADMIN_EMAIL || DEFAULT_DEMO_ADMIN_EMAIL).trim().toLowerCase();
}

export function canUsePortal(identity: { email?: string; email_verified?: boolean; demo?: boolean }, role: PortalRole, profile: { email?: string; isDemo?: boolean }, demoEnabled: boolean): boolean {
  if (!identity.email || identity.email.toLowerCase() !== profile.email?.toLowerCase()) return false;
  if (identity.demo || profile.isDemo || isDemoEmail(identity.email)) {
    return demoEnabled && DEMO_EMAILS[role].some(e => e === identity.email!.toLowerCase());
  }
  return identity.email_verified === true;
}

export class RequestError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export function textField(value: unknown, name: string, max = 200): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) throw new RequestError(`${name} is required (maximum ${max} characters).`);
  return value.trim();
}

export function emailField(value: unknown): string {
  const email = textField(value, "Email", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new RequestError("A valid email is required.");
  return email;
}

export function documentId(value: unknown): string {
  const id = textField(value, "Document ID", 128);
  if (id.includes("/") || id === "." || id === "..") throw new RequestError("Invalid document ID.");
  return id;
}

export function classKey(value: string): string { return encodeURIComponent(value.trim().toLowerCase()); }

export function escapeHtml(value: unknown): string {
  return String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
