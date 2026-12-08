import { verifySession } from "@/lib/verifySession";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export default async function ProtectedParentLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const token = cookieStore.get("parent-token")?.value;

  if (!token) {
    redirect("/parent/login");
  }

  const session = await verifySession(token, "parent");

  if (!session) {
    redirect("/parent/login");
  }

  // Optional: check session properties if there is a role or something
  // if (session.role !== "parent") { ... }

  return <ProtectedHistoryGuard role="parent" principal={session.uid}>{children}</ProtectedHistoryGuard>;
}
import ProtectedHistoryGuard from "@/components/ProtectedHistoryGuard";
