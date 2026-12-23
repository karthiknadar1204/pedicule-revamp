"use client";

import { Button } from "@/components/ui/button";
import { Brand } from "../brand";
import styles from "../auth.module.css";

export default function DashboardError({ retry }: { retry: () => void }) {
  return (
    <main className={styles.error}>
      <Brand />
      <h1>Couldn’t load this page</h1>
      <p>Try again to reload your workspace.</p>
      <Button onClick={retry}>Try again</Button>
    </main>
  );
}
