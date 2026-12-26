"use client";

import { resourceId, type ResearchDashboard } from "@repo/contracts";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { active } from "./history";
import { Workspace } from "./workspace";

type State = {
  path: string;
  selected: string | undefined;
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
  const params = useSearchParams();
  const selected = resourceId.safeParse(params.get("run")).data;
  const [state, setState] = useState<State>();
  const [version, update] = useState(0);
  const refresh = () => update((value) => value + 1);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const response = await fetch(
          selected ? path + "?run=" + selected : path,
          {
            cache: "no-store",
            redirect: "error",
            signal,
          },
        );
        if (signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) {
          setState({ path, selected, data: null, stale: false });
          return;
        }
        if (!response.ok) throw new Error();
        const data: ResearchDashboard = await response.json();
        if (signal.aborted) return;
        setState({ path, selected, data, stale: false });
        if (data.runs.some(active)) timer = setTimeout(load, 5000);
        else if (data.schedule.enabled) timer = setTimeout(load, 60_000);
      } catch {
        if (signal.aborted) return;
        setState((previous) => ({
          path,
          selected,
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
  }, [path, version, selected]);

  if (
    state?.path !== path ||
    (selected &&
      selected !== state.selected &&
      !state.data?.runs.some((row) => row.id === selected))
  )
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
        {params.get("report") === "details" && (
          <Link
            className="text-primary hover:underline"
            href={base + "&view=search&section=research"}
          >
            Back to research
          </Link>
        )}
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
