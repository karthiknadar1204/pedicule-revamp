export function dispatchLoop(
  dependency:
    | "assessments"
    | "reports"
    | "content"
    | "writing"
    | "publication"
    | "keyword_cycles",
  intervalMs: number,
  staleAfterMs: number,
  run: () => Promise<unknown>,
) {
  let timer: ReturnType<typeof setInterval> | undefined;
  let pending: Promise<void> | undefined;
  let lastSuccess = performance.now();

  async function dispatch() {
    try {
      await run();
      lastSuccess = performance.now();
    } catch {
      console.error(JSON.stringify({ event: "dispatch_failed", dependency }));
    }
  }

  return {
    dependency,
    stale: () => performance.now() - lastSuccess > staleAfterMs,
    start() {
      if (timer) return;
      timer = setInterval(() => {
        if (pending) return;
        pending = dispatch().finally(() => {
          pending = undefined;
        });
      }, intervalMs);
    },
    async stop() {
      clearInterval(timer);
      timer = undefined;
      await pending;
    },
  };
}
