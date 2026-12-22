"use client";

import { acceptInput, workspace } from "@repo/contracts";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Brand } from "../brand";
import { GoogleSignIn } from "../google-sign-in";
import { portfolio } from "../dashboard/paths";
import styles from "../auth.module.css";
import dashboard from "../dashboard/workspace.module.css";

const invitationKey = "pedicule.invitation";

export function AcceptInvitation({ email }: { email: string | undefined }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    function saveInvitation() {
      if (!window.location.hash) return;
      sessionStorage.setItem(invitationKey, window.location.hash.slice(1));
      window.history.replaceState(null, "", "/invite");
    }
    saveInvitation();
    window.addEventListener("hashchange", saveInvitation);
    return () => window.removeEventListener("hashchange", saveInvitation);
  }, []);

  async function accept() {
    const input = acceptInput.safeParse({
      token: sessionStorage.getItem(invitationKey),
    });
    if (!input.success) {
      setError("Open the full invitation link sent by the workspace owner.");
      return;
    }
    setPending(true);
    try {
      const response = await fetch("/api/v1/invitations/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input.data),
        redirect: "error",
      });
      if (response.status === 401) return window.location.reload();
      if (response.status === 404 || response.status === 409) {
        sessionStorage.removeItem(invitationKey);
        setError(
          "This invitation is unavailable. Check the invited email or request a new link.",
        );
        return;
      }
      if (!response.ok) throw new Error();
      const joined = workspace.parse(await response.json());
      sessionStorage.removeItem(invitationKey);
      window.location.replace(portfolio(joined.id));
    } catch {
      setError("Could not accept the invitation. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className={styles.error}>
      <Brand />
      <h1>Workspace invitation</h1>
      {email ? (
        <>
          <p>Signed in as {email}</p>
          {error && <p role="alert">{error}</p>}
          <button
            type="button"
            className={dashboard.primary}
            onClick={accept}
            disabled={pending}
          >
            Accept invitation
          </button>
          <Link
            href="/dashboard"
            onClick={() => sessionStorage.removeItem(invitationKey)}
          >
            Back to dashboard
          </Link>
        </>
      ) : (
        <>
          <p>Sign in with the email address on your invitation.</p>
          <GoogleSignIn callbackURL="/invite" />
          <Link
            href="/"
            onClick={() => sessionStorage.removeItem(invitationKey)}
          >
            Back to home
          </Link>
        </>
      )}
    </main>
  );
}
