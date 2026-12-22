import Link from "next/link";
import { Brand } from "../brand";
import styles from "../auth.module.css";

export default function NotFound() {
  return (
    <main className={styles.error}>
      <Brand />
      <h1>Page unavailable</h1>
      <p>Check the link or ask the workspace owner for access.</p>
      <Link href="/dashboard">Back to your dashboard</Link>
    </main>
  );
}
