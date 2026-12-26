"use client";

import type { ResearchDashboard } from "@repo/contracts";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { active } from "./history";
import { Workspace } from "./workspace";

type State = {
  path: string;
  data: ResearchDashboard | null;
  stale: boolean;
};

export default function Research({
  path,
  base,
}: {
  path: string;
  base: string;
}) {
  const [state, setState] = useState<State>();
  const [version, update] = useState(0);
  const refresh = () => update((value) => value + 1);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const response = await fetch(path, {
          cache: "no-store",
          redirect: "error",
          signal,
        });
        if (signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) {
          setState({ path, data: null, stale: false });
          return;
        }
        if (!response.ok) throw new Error();
        const data: ResearchDashboard = await response.json();
        if (signal.aborted) return;
        setState({ path, data, stale: false });
        if (data.runs.some(active)) timer = setTimeout(load, 5000);
        else if (data.schedule.enabled) timer = setTimeout(load, 60_000);
      } catch {
        if (signal.aborted) return;
        setState((previous) => ({
          path,
          data: previous?.path === path ? previous.data : null,
          stale: true,
        }));
        timer = setTimeout(load, 15000);
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, version]);

  if (state?.path !== path)
    return (
      <Skeleton className="h-36" role="status" aria-label="Loading research" />
    );
  if (!state.data)
    return (
      <p role="alert">
        Unable to load research.{" "}
        <Button variant="link" onClick={refresh}>
          Try again
        </Button>
      </p>
    );
  return (
    <>
      {state.stale && (
        <p role="alert">
          Showing the last saved research. Refresh failed and will retry
          shortly.
        </p>
      )}
      <Workspace
        key={path}
        path={path}
        base={base}
        data={state.data}
        refresh={refresh}
      />
    </>
  );
}
