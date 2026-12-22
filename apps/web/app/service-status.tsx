"use client";

import {
  apiHealth,
  healthPath,
  apiReadiness,
  readyPath,
  type ApiHealth,
} from "@repo/contracts";
import { useEffect, useState, type ReactNode } from "react";
import styles from "./page.module.css";

const refreshSeconds = 5;

type Check = {
  checkedAt: Date;
  result: {
    health: ApiHealth;
    requestId: string | null;
    duration: number;
  } | null;
};

async function checkHealth(signal: AbortSignal) {
  const start = performance.now();
  const response = await fetch(healthPath, { cache: "no-store", signal });
  if (!response.ok) throw new Error("Health request failed");
  const health = apiHealth.parse(await response.json());
  return {
    health,
    requestId: response.headers.get("x-request-id"),
    duration: Math.round(performance.now() - start),
  };
}

function DatabaseCheck() {
  const [status, setStatus] = useState("Checking");

  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(9000),
    ]);

    async function check() {
      const response = await fetch(readyPath, { cache: "no-store", signal });
      const result = apiReadiness.parse(await response.json());
      if (!response.ok || result.status !== "ready") return "Unavailable";
      return "Ready";
    }

    void check()
      .catch(() => "Unavailable")
      .then((state) => {
        if (!controller.signal.aborted) {
          setStatus(`${state} at ${new Date().toLocaleTimeString()}`);
        }
      });
    return () => controller.abort();
  }, []);

  return <span data-testid="database-status">{status}</span>;
}

export function ServiceStatus({ children }: { children: ReactNode }) {
  const [check, setCheck] = useState<Check>();
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;

    async function poll() {
      setPending(true);
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(3000),
      ]);
      const result = await checkHealth(signal).catch(() => null);
      if (controller.signal.aborted) return;

      setCheck({ checkedAt: new Date(), result });
      setPending(false);
      timer = setTimeout(poll, refreshSeconds * 1000);
    }

    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [refresh]);

  const result = check?.result;
  const status = !check ? "Checking" : result ? "Operational" : "Unavailable";

  return (
    <>
      <div className={styles.heading}>
        <h1>System status</h1>
        <button
          className={styles.refresh}
          type="button"
          onClick={() => setRefresh(refresh + 1)}
          disabled={pending}
        >
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M20 5v6h-6M20 11a8 8 0 1 0-1 5" />
          </svg>
          Refresh
        </button>
      </div>
      <section
        className={styles.banner}
        data-status={status}
        aria-live="polite"
      >
        {children}
        <div className={styles.indicator}>
          <svg
            aria-hidden="true"
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path
              d={
                !check
                  ? "M5 12h14"
                  : result
                    ? "m5 12 5 5 9-10"
                    : "M12 5v9m0 4v1"
              }
            />
          </svg>
        </div>
        <div>
          <h2 data-testid="api-status">{status}</h2>
          <p>
            {!check
              ? "Connecting to the API…"
              : result
                ? "The API is responding normally."
                : "The API is unreachable. Retrying automatically."}
          </p>
        </div>
      </section>
      <section className={styles.details}>
        <div className={styles.top}>
          <h2>API details</h2>
          <span>API checked every {refreshSeconds}s</span>
        </div>
        <dl>
          <div>
            <dt>Endpoint</dt>
            <dd>
              <span className={styles.method}>GET</span>
              {healthPath}
            </dd>
          </div>
          <div>
            <dt>Build revision</dt>
            <dd data-testid="api-revision">{result?.health.revision ?? "—"}</dd>
          </div>
          <div>
            <dt>Database on refresh</dt>
            <dd>
              {result ? (
                <DatabaseCheck key={`${result.health.revision}-${refresh}`} />
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt>Response time</dt>
            <dd>{result ? `${result.duration} ms` : "—"}</dd>
          </div>
          <div>
            <dt>Request ID</dt>
            <dd>{result?.requestId ?? "—"}</dd>
          </div>
          <div>
            <dt>Last checked</dt>
            <dd>{check?.checkedAt.toLocaleTimeString() ?? "—"}</dd>
          </div>
        </dl>
      </section>
    </>
  );
}
