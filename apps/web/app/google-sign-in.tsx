"use client";

import { createAuthClient } from "better-auth/client";
import { LoaderCircle, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { useState } from "react";
import styles from "./auth.module.css";

const auth = createAuthClient();

function GoogleIcon() {
  return (
    <svg aria-hidden="true" width="24" height="24" viewBox="-3 -3 30 30">
      <circle cx="12" cy="12" r="15" fill="white" />
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.57c2.09-1.92 3.27-4.75 3.27-8.09Z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.76c-.99.66-2.25 1.04-3.71 1.04-2.86 0-5.29-1.93-6.16-4.53H2.16v2.84A11 11 0 0 0 12 23Z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09a6.6 6.6 0 0 1 0-4.18V7.07H2.16a11 11 0 0 0 0 9.86l3.68-2.84Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.2 1.64l3.15-3.15A10.54 10.54 0 0 0 12 1a11 11 0 0 0-9.84 6.07l3.68 2.84C6.71 7.31 9.14 5.38 12 5.38Z"
      />
    </svg>
  );
}

export function GoogleSignIn({
  variant,
  callbackURL = "/dashboard",
}: {
  variant?: "compact";
  callbackURL?:
    | "/dashboard"
    | "/start?resume=1"
    | "/invite"
    | `/agents/consent?request=${string}`;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  async function signIn() {
    setPending(true);
    const result = await auth.signIn
      .social({
        provider: "google",
        callbackURL,
      })
      .catch(() => null);
    if (!result?.data?.url) router.push("/sign-in/error");
  }
  const compact = variant === "compact";
  return (
    <Button
      type="button"
      variant={compact ? "outline" : "secondary"}
      size={compact ? "default" : "lg"}
      className={compact ? styles.compact : styles.google}
      onClick={signIn}
      disabled={pending}
      aria-busy={pending}
    >
      {pending ? (
        <LoaderCircle aria-hidden className="motion-safe:animate-spin" />
      ) : (
        !compact && <GoogleIcon />
      )}
      {compact ? "Sign in" : "Continue with Google"}
    </Button>
  );
}

export function SignOut() {
  const [state, setState] = useState<"ready" | "pending" | "error">("ready");
  async function signOut() {
    setState("pending");
    const result = await auth.signOut().catch(() => null);
    if (!result?.data?.success) return setState("error");
    window.location.replace("/");
  }

  return (
    <div className={styles.exit}>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground hover:text-foreground"
        aria-label="Sign out"
        title="Sign out"
        onClick={signOut}
        aria-busy={state === "pending"}
        disabled={state === "pending"}
      >
        {state === "pending" ? (
          <LoaderCircle aria-hidden className="motion-safe:animate-spin" />
        ) : (
          <LogOut aria-hidden />
        )}
      </Button>
      {state === "error" && (
        <span role="alert">Sign-out failed. Try again.</span>
      )}
    </div>
  );
}
