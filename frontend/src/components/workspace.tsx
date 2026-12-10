"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { refreshSession, signOutSession, type Session } from "@/lib/api";
import { usernameFromToken } from "@/lib/session";
import { AccountForm } from "./account-form";
import { Feed } from "./feed";
import { Composer } from "./composer";
import { Studio } from "./studio";
import { PersonalAgent } from "./personal-agent";

// Renew this long before the access token expires.
const RENEW_EARLY_MS = 60_000;

export function Workspace() {
  // The session lives in memory only, so reloading the page signs out.
  const [session, setSession] = useState<Session | null>(null);
  const [revision, setRevision] = useState(0);
  const sessionRef = useRef<Session | null>(null);
  const renewing = useRef<Promise<boolean> | null>(null);

  const updateSession = useCallback((next: Session | null) => {
    sessionRef.current = next;
    setSession(next);
  }, []);

  // Refresh tokens are single use, and the server treats a reused one as stolen
  // and signs the user out everywhere. So only one renewal may run at a time.
  const renew = useCallback(async () => {
    if (!renewing.current) {
      const refreshToken = sessionRef.current?.refreshToken;
      renewing.current = (async () => {
        if (!refreshToken) return false;
        try {
          updateSession(await refreshSession(refreshToken));
          return true;
        } catch {
          return false;
        }
      })().finally(() => {
        renewing.current = null;
      });
    }
    if (!(await renewing.current)) updateSession(null);
  }, [updateSession]);

  // Renew shortly before the access token expires, so requests rarely see a 401.
  useEffect(() => {
    if (!session?.expiresAt || !session.refreshToken) return;
    const delay = Math.max(0, session.expiresAt - Date.now() - RENEW_EARLY_MS);
    const timer = setTimeout(() => void renew(), delay);
    return () => clearTimeout(timer);
  }, [session, renew]);

  const signOut = useCallback(() => {
    const current = sessionRef.current;
    updateSession(null);
    // Revoke the tokens on the server too. The local sign-out happens even if this fails.
    if (current) signOutSession(current).catch(() => {});
  }, [updateSession]);

  if (!session) return <AccountForm onLogin={updateSession} />;
  const token = session.accessToken;
  const bumpRevision = () => setRevision((value) => value + 1);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600">Signed in</p>
        <button onClick={signOut}>Sign out</button>
      </div>
      {/* Keyed by user, so a renewed token keeps the agent's answer but a new user starts fresh. */}
      <PersonalAgent key={usernameFromToken(token)} token={token} onExpired={renew} />
      <Composer token={token} onExpired={renew} onPublished={bumpRevision} />
      <Studio token={token} onPublished={bumpRevision} />
      <Feed token={token} onExpired={renew} revision={revision} />
    </section>
  );
}
