import { broadcastSessionEnd, deleteServerSession, hideProtectedDocument, markClientSessionEnded, withClientSessionMutation } from "@/lib/clientSession";
import { auth } from "@/lib/firebase";
import { signOut } from "firebase/auth";

type ClearableQueryCache = { clear: () => void };

export async function completeClientLogout(
  queryClient: ClearableQueryCache,
  reason: "manual" | "expired" = "manual",
) {
  const logoutMarker = markClientSessionEnded();
  hideProtectedDocument();
  try { queryClient.clear(); } catch { /* Navigation still removes protected UI. */ }
  let firebaseSignedOut = true;
  let serverConfirmed = false;
  let adminSessionRevoked = false;
  const revokeSession = async () => {
    try { await signOut(auth); } catch { firebaseSignedOut = false; }
    try { adminSessionRevoked = await deleteServerSession(); serverConfirmed = true; }
    catch { serverConfirmed = false; }
  };
  try { await withClientSessionMutation(revokeSession); }
  catch { await revokeSession(); }
  const otherTabsNotified = broadcastSessionEnd(logoutMarker);
  const subject = reason === "expired" ? "Your session expired" : "Sign out";
  try {
    if (!firebaseSignedOut || !serverConfirmed) window.alert(`${subject}, but server logout could not be fully confirmed. Clear this site's browser data before handing over a shared device, then contact the site operator if immediate revocation is required.`);
    else if (!adminSessionRevoked) window.alert("This browser was signed out, but the server could not remove the old admin session record. It will expire automatically; contact the site operator if immediate revocation is required.");
    else if (!otherTabsNotified) window.alert("This tab was signed out, but other open tabs could not be notified. Close those tabs or clear this site's browser data before handing over a shared device.");
  } catch { /* Redirect remains mandatory even when dialogs are unavailable. */ }
  window.location.replace("/");
}
