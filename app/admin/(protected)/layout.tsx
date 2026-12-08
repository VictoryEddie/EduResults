import { verifyAdminSession } from "@/lib/verifyAdminSession";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export default async function ProtectedAdminLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const token = cookieStore.get("admin-token")?.value;

  if (!token) {
    redirect("/admin/login");
  }

  const session = await verifyAdminSession(token);

  if (!session) {
    redirect("/admin/login");
  }

  return <ProtectedHistoryGuard role="admin" principal={session.adminEmail}>{children}</ProtectedHistoryGuard>;
}
import ProtectedHistoryGuard from "@/components/ProtectedHistoryGuard";
