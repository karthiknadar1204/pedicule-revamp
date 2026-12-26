"use client";

import { Printer, RefreshCw, Send } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogDescription } from "@/components/ui/dialog";
import { Modal } from "../dashboard/modal";
import { useMutation } from "../dashboard/mutation";
import { useRefresh } from "../dashboard/refresh";

export function DeliveryProgress() {
  useRefresh(true, 6000);
  return (
    <span role="status" className="text-xs font-normal text-muted-foreground">
      Updating delivery status…
    </span>
  );
}

export function PrintReport() {
  return (
    <Button size="sm" variant="outline" onClick={() => window.print()}>
      <Printer aria-hidden />
      Print
    </Button>
  );
}

export function RefreshReports({ endpoint }: { endpoint: string }) {
  const { pending, run, error } = useMutation();
  const [done, setDone] = useState(false);
  const router = useRouter();
  return (
    <>
      <Button
        variant="outline"
        disabled={pending}
        onClick={() =>
          run(async (send) => {
            setDone(false);
            await send(endpoint + "/refresh", "POST", {});
            router.refresh();
            setDone(true);
          })
        }
      >
        <RefreshCw
          aria-hidden
          className={pending ? "motion-safe:animate-spin" : ""}
        />
        {pending ? "Refreshing…" : "Refresh reports"}
      </Button>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : (
        done &&
        !pending && (
          <p role="status" className="text-xs text-chart-3">
            Up to date
          </p>
        )
      )}
    </>
  );
}

export function SendReport({
  endpoint,
  destinations,
  retry,
  base,
}: {
  endpoint: string;
  destinations: string;
  retry: boolean;
  base: string;
}) {
  const { pending, run, error } = useMutation();
  const [confirm, setConfirm] = useState(false);
  const router = useRouter();
  return (
    <>
      <Button size="sm" onClick={() => setConfirm(true)}>
        <Send aria-hidden />
        {retry ? "Retry delivery" : "Send to me"}
      </Button>
      {confirm && (
        <Modal
          confirmation
          title="Send this report?"
          pending={pending}
          close={() => setConfirm(false)}
        >
          <DialogDescription>
            Send one copy to {destinations}. Delivery waits until quiet hours
            end.
          </DialogDescription>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Link
              prefetch={false}
              href={base + "&tab=preferences"}
              className="mr-auto text-sm text-muted-foreground hover:underline"
            >
              Edit preferences
            </Link>
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => setConfirm(false)}
            >
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={() =>
                run(async (send) => {
                  await send(
                    endpoint,
                    "POST",
                    {},
                    {
                      CHANNEL_UNAVAILABLE:
                        "No delivery channel is available. Check your preferences.",
                    },
                  );
                  router.push(base + "&tab=history");
                  setConfirm(false);
                })
              }
            >
              Send report
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
