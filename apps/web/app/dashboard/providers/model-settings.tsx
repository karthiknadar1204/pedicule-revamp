"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import {
  automationModels,
  modelRoles,
  roleLabels,
  utilityTarget,
  defaultUtilityModel,
  modelSettings,
  type ModelSettings,
  type ModelSelection,
  type ModelRole,
  type ProviderState,
} from "@repo/contracts";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  DetailSheet,
  DetailContent,
  DetailHeader,
  DetailBody,
} from "@/components/ui/detail-sheet";
import { SheetTitle, SheetDescription } from "@/components/ui/sheet";
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from "@/components/ui/select";
import { suppliers } from "./format";

function keyOf(selection: ModelSelection | undefined) {
  return selection ? selection.connectionId + "/" + selection.model : "default";
}

function optionsFor(state: ProviderState) {
  return state.connections.flatMap((key) => {
    if (key.status !== "verified") return [];
    return automationModels
      .filter(
        (m) =>
          m.supplier === key.supplier &&
          key.verifiedModels.includes(m.model) &&
          state.targets.some(
            (t) =>
              utilityTarget(t) &&
              t.model === m.model &&
              t.supplier === m.supplier &&
              !!t.price &&
              !t.unavailable,
          ),
      )
      .map((m) => {
        const selection = { connectionId: key.id, model: m.model };
        return {
          selection,
          value: keyOf(selection),
          label: m.label + " · " + suppliers[key.supplier] + " " + key.masked,
        };
      });
  });
}

export function ModelPreferences({
  path,
  state,
}: {
  path: string;
  state: ProviderState;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ModelSettings>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  async function request(value?: ModelSettings) {
    setPending(true);
    setSaved(false);
    setError("");
    if (!value) {
      setOpen(true);
      setData(undefined);
    }
    try {
      const response = await fetch(path + "/models", {
        method: value ? "PATCH" : "GET",
        headers: value ? { "Content-Type": "application/json" } : undefined,
        body: value ? JSON.stringify(value) : undefined,
        signal: AbortSignal.timeout(15000),
        cache: "no-store",
        redirect: "error",
      });
      if (!response.ok) {
        setError(
          response.status === 409
            ? "A connection or model selection changed. Reopen model settings to refresh."
            : "Could not load or save model settings.",
        );
        return;
      }
      setData(modelSettings.parse(await response.json()));
      if (value) {
        setSaved(true);
        setOpen(false);
        router.refresh();
      }
    } catch {
      setError(
        "Could not confirm model settings. Reopen to check the latest version.",
      );
    } finally {
      setPending(false);
    }
  }
  const options = optionsFor(state);
  const automatic = options.find(
    ({ selection }) => selection.model === defaultUtilityModel.model,
  );
  function choose(role: ModelRole, selection: ModelSelection | undefined) {
    if (!data) return;
    const roles = { ...data.roles };
    if (selection) roles[role] = { primary: selection };
    else delete roles[role];
    setData({ ...data, roles });
  }
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4">
        <div className="grid gap-1">
          <h3 className="text-sm font-medium">Automation models</h3>
          <p className="text-sm text-muted-foreground" role="status">
            {saved
              ? "Model choices saved for new work."
              : "Choose project keys for suggested questions and answer analysis."}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => request()}
        >
          <SlidersHorizontal />
          Model settings
        </Button>
      </div>
      <DetailSheet
        open={open}
        onOpenChange={(v) => {
          if (!pending) setOpen(v);
        }}
      >
        <DetailContent className="flex flex-col">
          <DetailHeader>
            <SheetTitle>Automation models</SheetTitle>
            <SheetDescription>
              Choose verified models for new requests. Your providers charge you
              directly.
            </SheetDescription>
          </DetailHeader>
          <DetailBody>
            {data
              ? modelRoles.map((role) => {
                  const selection = data.roles[role]?.primary;
                  const value = keyOf(selection);
                  const items = [
                    {
                      value: "default",
                      label: automatic
                        ? "Default · " + automatic.label
                        : "No default key",
                    },
                    ...options,
                  ];
                  if (selection && !items.some((o) => o.value === value))
                    items.push({ value, label: "Unavailable connection" });
                  return (
                    <div key={role} className="grid min-w-0 gap-2">
                      <Label htmlFor={role}>{roleLabels[role]}</Label>
                      <Select
                        items={items}
                        value={value}
                        disabled={pending || (!selection && !options.length)}
                        onValueChange={(v) => {
                          if (v)
                            choose(
                              role,
                              options.find((o) => o.value === v)?.selection,
                            );
                        }}
                      >
                        <SelectTrigger
                          id={role}
                          aria-label={roleLabels[role]}
                          className="w-full min-w-0"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {items.map((item) => (
                            <SelectItem key={item.value} value={item.value}>
                              {item.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  );
                })
              : pending && <p role="status">Loading models…</p>}
          </DetailBody>
          <div className="flex flex-wrap items-center justify-end gap-2 border-t px-6 py-4">
            {error && (
              <p className="w-full text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!data || pending}
              onClick={() => request(data)}
            >
              Save models
            </Button>
          </div>
        </DetailContent>
      </DetailSheet>
    </>
  );
}
