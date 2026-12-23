import type { RunProgress } from "@repo/contracts";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Modal } from "../modal";
import { useMutation } from "../mutation";
import { time, usd } from "../providers/format";
import ui from "../workspace.module.css";
import styles from "../library/library.module.css";
import css from "./checks.module.css";

export function Progress({
  result,
  path,
  allowCancel,
}: {
  result: RunProgress;
  path: string;
  allowCancel: boolean;
}) {
  const done = result.planned - result.pending;
  return (
    <section className={styles.card} aria-label="Run progress">
      <div className={ui.row}>
        <h2>Run progress</h2>
        <span
          className={
            result.pending
              ? styles.badge
              : result.partial
                ? styles.warning
                : styles.good
          }
        >
          {result.pending
            ? "In progress"
            : result.canceled === result.planned
              ? "Canceled"
              : result.partial
                ? "Partial"
                : "Complete"}
        </span>
      </div>
      <div className={styles.stack}>
        <progress
          className={css.progress}
          value={done}
          max={result.planned}
          aria-label="Processed requests"
        />
        <div className={ui.buttons}>
          <span className={styles.badge}>{result.planned} planned</span>
          <span className={styles.badge}>{result.pending} pending</span>
          {result.answered > 0 && (
            <span className={styles.good}>{result.answered} answered</span>
          )}
          {result.noOverview > 0 && (
            <span className={styles.badge}>
              {result.noOverview} no Overview
            </span>
          )}
          {result.failed > 0 && (
            <span className={styles.warning}>{result.failed} failed</span>
          )}
          {result.skipped > 0 && (
            <span className={styles.badge}>{result.skipped} skipped</span>
          )}
          {result.canceled > 0 && (
            <span className={styles.badge}>{result.canceled} canceled</span>
          )}
          {result.unknown > 0 && (
            <span className={styles.warning}>{result.unknown} unknown</span>
          )}
        </div>
      </div>
      <div className={ui.row}>
        <p>
          {usd(result.spentMicros)} recorded
          {result.finishedAt && " · Finished " + time(result.finishedAt)}
          {result.pending > 0 && " · Updates automatically"}
        </p>
        {allowCancel && <Cancel path={path} slot={false} />}
      </div>
    </section>
  );
}

export function Cancel({ path, slot }: { path: string; slot: boolean }) {
  const router = useRouter();
  const { run, pending, error } = useMutation();
  const [confirm, setConfirm] = useState(false);
  const title = slot ? "Cancel this request" : "Cancel check";
  return (
    <>
      <button
        type="button"
        className={ui.secondary}
        onClick={() => setConfirm(true)}
      >
        {title}
      </button>
      {confirm && (
        <Modal
          confirmation
          title={title}
          pending={pending}
          close={() => setConfirm(false)}
        >
          <div className={styles.dialog}>
            <p>
              {slot
                ? "Cancel this request if it has not been sent? Other requests will continue."
                : "Cancel all unsent requests in this check? Future scheduled runs are unaffected."}{" "}
              Submitted requests can still finish and incur charges.
            </p>
            {error && <p role="alert">{error}</p>}
            <button
              type="button"
              className={ui.danger}
              disabled={pending}
              onClick={() =>
                run(async (send) => {
                  await send(
                    path + "/cancel" + (slot ? "?scope=slot" : ""),
                    "POST",
                    {},
                  );
                  setConfirm(false);
                  router.refresh();
                })
              }
            >
              Confirm cancellation
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
