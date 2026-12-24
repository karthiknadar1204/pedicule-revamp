"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import {
  automationModels,
  modelRoles,
  roleLabels,
  supportsRole,
  utilityTarget,
  defaultAutomationModel,
  defaultUtilityModel,
  isUtility,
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

function optionsFor(state: ProviderState, role: ModelRole) {
  return state.connections.flatMap((key) => {
    if (key.status !== "verified") return [];
    return automationModels
      .filter(
        (m) =>
          m.supplier === key.supplier &&
          key.verifiedModels.includes(m.model) &&
          supportsRole(role, m) &&
          (role !== "research" ||
            !["merge", "concentrate", "openrouter"].includes(m.supplier) ||
            key.verifiedModels.includes("search:" + m.model)) &&
          (!isUtility(role) ||
            state.targets.some(
              (t) =>
                utilityTarget(t) &&
                t.model === m.model &&
                t.supplier === m.supplier &&
                !!t.price &&
                !t.unavailable,
            )),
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
  function choose(
    role: ModelRole,
    secondary: boolean,
    selection: ModelSelection | undefined,
  ) {
    if (!data) return;
    const roles = { ...data.roles };
    const primary = secondary ? roles[role]?.primary : selection;
    if (primary)
      roles[role] = {
        primary,
        ...(secondary && selection ? { fallback: selection } : {}),
      };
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
              : "Choose project keys for research, writing and review."}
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
              Changes apply to new work. Active jobs keep the key version they
              started with. Stop and restart an active workflow to change it.
            </SheetDescription>
          </DetailHeader>
          <DetailBody>
            {data ? (
              <>
                <p className="text-sm text-muted-foreground">
                  A backup can receive the same inputs when the primary model
                  declines a request or reaches a rate limit. This may include
                  private page source and screenshots. Batch jobs and monitoring
                  use one approved model per request.
                </p>
                {modelRoles.map((role) => {
                  const choice = data.roles[role];
                  const options = optionsFor(state, role);
                  const preset = isUtility(role)
                    ? defaultUtilityModel
                    : defaultAutomationModel;
                  const automatic = options.find(
                    (o) => o.selection.model === preset.model,
                  );
                  const selected = options.find(
                    (o) => o.value === keyOf(choice?.primary),
                  );
                  function field(secondary: boolean) {
                    const selection = secondary
                      ? choice?.fallback
                      : choice?.primary;
                    const items = [
                      {
                        value: "default",
                        label: secondary
                          ? "No backup"
                          : automatic
                            ? "Default · " + automatic.label
                            : "No default key",
                      },
                      ...options.filter((o) => !secondary || o !== selected),
                    ];
                    const value = keyOf(selection);
                    if (selection && !items.some((o) => o.value === value))
                      items.push({ value, label: "Unavailable connection" });
                    const name =
                      roleLabels[role] + (secondary ? " backup" : "");
                    return (
                      <Select
                        items={items}
                        value={value}
                        disabled={pending || (!selection && !options.length)}
                        onValueChange={(v) => {
                          if (v)
                            choose(
                              role,
                              secondary,
                              options.find((o) => o.value === v)?.selection,
                            );
                        }}
                      >
                        <SelectTrigger
                          id={role + (secondary ? "-backup" : "")}
                          aria-label={name}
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
                    );
                  }
                  return (
                    <div
                      key={role}
                      className="grid min-w-0 gap-2 border-t pt-4"
                    >
                      <Label htmlFor={role}>{roleLabels[role]}</Label>
                      {field(false)}
                      {!isUtility(role) && choice && (
                        <div className="grid gap-2 pl-4">
                          <Label
                            className="text-xs text-muted-foreground"
                            htmlFor={role + "-backup"}
                          >
                            Backup
                          </Label>
                          {field(true)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </>
            ) : (
              pending && <p role="status">Loading models…</p>
            )}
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
