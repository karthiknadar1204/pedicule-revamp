import { siteReceipt } from "@repo/contracts";
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  Eye,
  EyeOff,
  Upload,
} from "lucide-react";
import { useId, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { logBatches, request } from "./api";

export function ShowKey({
  hostname,
  secret,
  done,
}: {
  hostname: string;
  secret: string;
  done: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      setFailed(false);
    } catch {
      setFailed(true);
      setCopied(false);
    }
  }

  return (
    <>
      <DialogDescription>
        Save the key for <strong className="text-foreground">{hostname}</strong>{" "}
        in a password manager. You can only view it now.
      </DialogDescription>
      <div className="flex items-center gap-2">
        <Input
          aria-label="Ingestion key"
          className="font-mono text-xs"
          readOnly
          disabled={!visible}
          autoComplete="off"
          value={visible ? secret : "••••••••••••••••••••"}
          onFocus={(event) => event.target.select()}
        />
        <Button
          variant="outline"
          size="icon"
          aria-label={visible ? "Hide key" : "Show key"}
          onClick={() => setVisible(!visible)}
        >
          {visible ? <EyeOff /> : <Eye />}
        </Button>
        <Button variant="outline" onClick={copy}>
          {copied ? (
            <>
              <Check /> Copied
            </>
          ) : (
            <>
              <Copy /> Copy key
            </>
          )}
        </Button>
      </div>
      {failed && <p role="alert">Show the key and copy it manually.</p>}
      <Button onClick={done}>Continue to setup</Button>
    </>
  );
}

function DownloadWorker({ label }: { label: string }) {
  return (
    <a
      className={buttonVariants({ variant: "outline", size: "sm" })}
      href="/api/ingest/worker.js"
      download="worker.js"
    >
      <Download /> {label}
    </a>
  );
}

export function WorkerSetup({ hostname }: { hostname: string }) {
  const endpoint = new URL("/api/ingest/site-events", window.location.origin);
  const local =
    endpoint.protocol !== "https:" ||
    ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
  return (
    <div className="grid gap-3 text-[13px]">
      <p>
        Deploy the Worker on the Cloudflare route <code>{hostname}/*</code> for
        your existing origin.
      </p>
      <div className="grid gap-2 rounded-lg border bg-muted/40 p-3">
        <div>
          <code>PEDICULE_HOSTNAME</code> · {hostname}
        </div>
        <div>
          <code>PEDICULE_KEY</code> · Save the key as a secret.
        </div>
        <div>
          <code>PEDICULE_ENDPOINT</code>
          <br />
          {local
            ? "https://<your-pedicule-host>" + endpoint.pathname
            : endpoint.href}
        </div>
      </div>
      {local && (
        <p className="text-muted-foreground">
          Cloudflare needs a public HTTPS address for Pedicule. Localhost is
          unreachable.
        </p>
      )}
      <DownloadWorker label="Download Worker" />
    </div>
  );
}

export function ImportLogs({
  path,
  hostname,
  pending,
  setPending,
  complete,
}: {
  path: string;
  hostname: string;
  pending: boolean;
  setPending: (pending: boolean) => void;
  complete: (message: string) => void;
}) {
  const id = useId();
  const [file, setFile] = useState<File>();
  const [instructions, setInstructions] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");

  async function upload() {
    if (!file) return;
    setPending(true);
    setError("");
    setProgress("");
    let accepted = 0,
      duplicates = 0,
      gaps = 0;
    try {
      if (file.size > 10 * 1024 * 1024)
        throw new Error("Split your file into uploads of 10 MB or less.");
      const batches = logBatches(await file.text(), hostname);
      for (const [index, batch] of batches.entries()) {
        setProgress(`Importing batch ${index + 1} of ${batches.length}…`);
        const receipt = siteReceipt.parse(
          await request(path + "/import", batch),
        );
        accepted += receipt.accepted;
        duplicates += receipt.duplicates;
        gaps += receipt.gaps;
      }
      complete(
        `${accepted} accepted · ${duplicates} duplicates · ${gaps} gaps`,
      );
    } catch (cause) {
      setProgress(
        accepted || gaps
          ? `${accepted} accepted · ${gaps} gaps so far. You can retry this file.`
          : "",
      );
      setError(
        cause instanceof Error ? cause.message : "Could not import logs.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      <div className="rounded-lg border text-[13px]">
        <Button
          variant="ghost"
          className="h-9 w-full justify-between text-[13px]"
          aria-expanded={instructions}
          onClick={() => setInstructions(!instructions)}
        >
          Prepare logs on your computer{" "}
          <ChevronDown className={instructions ? "rotate-180" : ""} />
        </Button>
        {instructions && (
          <div className="grid gap-3 p-3 pt-1">
            <p>
              Save one JSON record per line in access.jsonl. Include a unique id
              (8–96 letters, digits, dashes or underscores), at (ISO UTC), path
              and status. Include userAgent and referer locally to identify AI
              traffic.
            </p>
            <DownloadWorker label="Download converter" />
            <p>Run this command with Bun in the download folder.</p>
            <code className="rounded-md bg-muted p-2 text-xs">
              bun worker.js {hostname} access.jsonl &gt; events.json
            </code>
            <p>
              For a linked Vercel project, pipe request logs directly into the
              converter. Only the selected hostname is included.
            </p>
            <code className="rounded-md bg-muted p-2 text-xs [overflow-wrap:anywhere]">
              vercel logs requests --environment production --since 11h --limit
              10000 --json | bun worker.js {hostname} - &gt; events.json
            </code>
            <p>
              Upload only events.json. Keep raw logs, IP addresses, query
              strings and headers on your computer.
            </p>
          </div>
        )}
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-2">
        <Label htmlFor={id}>Normalized log file</Label>
        <Input
          type="file"
          id={id}
          accept=".json,.jsonl"
          disabled={pending}
          onChange={(event) => {
            setFile(event.target.files?.[0]);
            setError("");
            setProgress("");
          }}
        />
        <p className="text-xs text-muted-foreground">
          Sanitized JSON or JSONL · Past 30 days · 10 MB max
        </p>
      </div>
      <Button disabled={!file || pending} onClick={upload}>
        <Upload /> Import logs
      </Button>
      {progress && <p role="status">{progress}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
