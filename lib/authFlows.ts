import { withAuthTransition } from "./authTransition";
import { createUserWithEmailAndPassword, getIdToken, sendEmailVerification, sendPasswordResetEmail, signInWithCustomToken, signInWithEmailAndPassword, signOut } from "firebase/auth";
import { apiMutation } from "./apiClient";
import { auth } from "./firebase";
import { broadcastSessionChange, clearClientSessionEnded, withClientSessionMutation } from "./clientSession";
import { emailField, PortalRole } from "./policies";

function code(error: unknown) { return (error as { code?: string })?.code; }

async function registerAccountInternal(role: PortalRole, email: string, password: string, profileData: { name: string; className?: string }, accessKey?: string) {
  const normalized = emailField(email);
  try {
    // A previous attempt may have created Auth before a network/profile failure.
    // Resume only after proving ownership with the same account's password.
    const credential = await createUserWithEmailAndPassword(auth, normalized, password).catch(error => {
      if (code(error) !== "auth/email-already-in-use") throw error;
      return signInWithEmailAndPassword(auth, normalized, password);
    });
    const idToken = await getIdToken(credential.user, true);
    await apiMutation("/api/create-profile", "POST", { idToken, role, profileData, accessKey });
    if (!credential.user.emailVerified) {
      try { await sendEmailVerification(credential.user); }
      catch { throw new Error("Your account is saved. The verification email could not be sent. Sign in again to retry it."); }
    }
  } finally { await signOut(auth); }
}

async function loginAccountInternal(role: PortalRole, email: string, password: string) {
  await withClientSessionMutation(async () => {
    await apiMutation("/api/session", "DELETE", {});
    broadcastSessionChange();
    let sessionCreated = false;
    try {
      const { user } = await signInWithEmailAndPassword(auth, emailField(email), password);
      if (!user.emailVerified) {
        let message = "Please verify your email before signing in. A verification link has been sent to your inbox.";
        try { await sendEmailVerification(user); }
        catch (error) { message = code(error) === "auth/too-many-requests" ? "A verification email was recently requested. Check your inbox and spam folder, then try signing in again." : "Your email is not verified. The verification email could not be sent; please try signing in again later."; }
        throw new Error(message);
      }
      await apiMutation("/api/session", "POST", { idToken: await getIdToken(user, true), role });
      clearClientSessionEnded();
      broadcastSessionChange();
      sessionCreated = true;
    } finally {
      if (!sessionCreated) await signOut(auth);
    }
  });
}

export async function requestPasswordReset(email: string) {
  try { await sendPasswordResetEmail(auth, emailField(email)); }
  catch (error) {
    // Do not reveal whether an inbox belongs to an account.
    if (code(error) !== "auth/user-not-found") throw error;
  }
}

export function registerAccount(...args: Parameters<typeof registerAccountInternal>) {
  return withAuthTransition(() => registerAccountInternal(...args));
}

export function loginAccount(...args: Parameters<typeof loginAccountInternal>) {
  return withAuthTransition(() => loginAccountInternal(...args));
}

export function loginDemoAccount(role: PortalRole, email: string) {
  return withAuthTransition(() => withClientSessionMutation(async () => {
    let sessionCreated = false;
    try {
      await apiMutation("/api/session", "DELETE", {});
      broadcastSessionChange();
      const data = await apiMutation("/api/auth/demo-login", "POST", { role, email: emailField(email) });
      const { user } = await signInWithCustomToken(auth, data.customToken);
      await apiMutation("/api/session", "POST", { idToken: await getIdToken(user, true), role });
      clearClientSessionEnded();
      broadcastSessionChange();
      sessionCreated = true;
    } finally {
      if (!sessionCreated) await signOut(auth);
    }
  }));
}
