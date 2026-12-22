import { readWebConfig } from "@repo/config";
import { currentUser, mePath } from "@repo/contracts";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Brand } from "../brand";
import { SignOut } from "../google-sign-in";
import { VisibilityDemo } from "../landing-demo";
import landing from "../landing.module.css";
import styles from "../auth.module.css";

export const metadata = {
  title: "Dashboard | Pedicule",
  robots: { index: false },
};

async function requireUser() {
  const cookie = (await headers()).get("cookie");
  if (!cookie) redirect("/");
  const { API_ORIGIN } = readWebConfig(process.env);
  const response = await fetch(new URL(mePath, API_ORIGIN), {
    headers: { cookie },
    cache: "no-store",
    redirect: "error",
  });
  if (response.status === 401) redirect("/");
  if (!response.ok) throw new Error("Could not load your account.");
  return currentUser.parse(await response.json());
}

export default async function Dashboard() {
  const user = await requireUser();
  return (
    <div className={landing.page}>
      <header className={landing.header}>
        <Brand />
        <SignOut />
      </header>
      <main className={styles.dashboard}>
        <div className={styles.intro}>
          <h1>Welcome, {user.name}</h1>
          <p>{user.email}</p>
        </div>
        <VisibilityDemo />
      </main>
    </div>
  );
}
