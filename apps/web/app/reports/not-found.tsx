import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Brand } from "../brand";
import styles from "../auth.module.css";

export default function ReportUnavailable() {
  return (
    <main className={styles.error}>
      <Brand />
      <h1>Report unavailable</h1>
      <p>
        Delivery links expire after seven days. Sign in with the account that
        received this report or open the project’s reports.
      </p>
      <Link
        href="/dashboard"
        prefetch={false}
        className={buttonVariants({ variant: "outline" })}
      >
        Back to your dashboard
      </Link>
    </main>
  );
}
