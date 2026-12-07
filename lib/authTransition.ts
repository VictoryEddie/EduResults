// Keep Firebase auth observers behind the server-session handshake.
let pending: Promise<void> | null = null;

export async function withAuthTransition<T>(operation: () => Promise<T>): Promise<T> {
  if (pending) throw new Error("A sign-in request is already in progress. Please wait.");
  let release!: () => void;
  pending = new Promise<void>(resolve => { release = resolve; });
  try { return await operation(); }
  finally { pending = null; release(); }
}

export async function waitForAuthTransition(): Promise<void> {
  while (pending) await pending;
}
