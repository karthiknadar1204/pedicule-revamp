import Link from "next/link";
import { Brand } from "../../brand";
import { GoogleSignIn } from "../../google-sign-in";
import styles from "../../auth.module.css";

export const metadata = {
  title: "Sign in | Pedicule",
  robots: { index: false },
};

export default async function SignInError({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const cancelled = (await searchParams).error === "access_denied";
  return (
    <main className={styles.error}>
      <Brand />
      <h1>{cancelled ? "Sign-in cancelled" : "We couldn’t sign you in"}</h1>
      <p>
        {cancelled
          ? "You can try again whenever you’re ready."
          : "Please try signing in with Google again."}
      </p>
      <GoogleSignIn />
      <Link href="/">Back to home</Link>
    </main>
  );
}
