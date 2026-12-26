"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import {
  executionModels,
  executionRoles,
  modelEfforts,
  supportsRole,
  defaultEffort,
  defaultModel,
  isRouter,
  utilityRole,
  modelRoles,
  roleLabels,
  utilityTarget,
  modelSettings,
  type ModelSettings,
  type ModelSelection,
  type AutomationRole,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { JudgmentDrawer } from "./model-history";
import { suppliers } from "./format";

function keyOf(selection: ModelSelection | undefined) {
  return selection ? selection.connectionId + "/" + selection.model : "default";
}

function optionsFor(state: ProviderState, role: AutomationRole) {
  return state.connections.flatMap((key) => {
    if (key.status !== "verified") return [];
    return executionModels
      .filter(
        (m) =>
          m.supplier === key.supplier &&
          key.verifiedModels.includes(m.model) &&
          supportsRole(role, m) &&
          (role !== "researcher" ||
            !isRouter(key.supplier) ||
            key.verifiedModels.includes("search:" + m.model)) &&
          (!utilityRole(role) ||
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
          model: m,
          value: keyOf(selection),
          label: m.label + " · " + suppliers[key.supplier] + " " + key.masked,
        };
      });
  });
}

function ModelField({
  label,
  value,
  items,
  disabled,
  change,
}: {
  label: string;
  value: string;
  items: { value: string; label: string }[];
  disabled: boolean;
  change: (key: string) => void;
}) {
  const choices = items.some((o) => o.value === value)
    ? items
    : [...items, { value, label: "Unavailable connection" }];
  return (
    <div className="grid min-w-0 gap-2">
      <Label>{label}</Label>
      <Select
        items={choices}
        value={value}
        disabled={disabled}
        onValueChange={(v) => {
          if (v) change(v);
        }}
      >
        <SelectTrigger aria-label={label} className="w-full min-w-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {choices.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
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
  function setting(role: AutomationRole) {
    if (!data) return null;
    const options = optionsFor(state, role);
    const judge =
      role === "judge"
        ? options.find((o) => o.model.supplier === "typesafe")
        : null;
    const usual = options.find(
      (o) => o.model.model === defaultModel(role).model,
    );
    const automatic = judge ?? usual;
    const choice = data.roles[role];
    const primary = keyOf(choice?.primary);
    const secondary = keyOf(choice?.fallback);
    const label = roleLabels[role];
    const set = (next: typeof choice) => {
      const roles = { ...data.roles };
      if (next) roles[role] = next;
      else delete roles[role];
      setData({ ...data, roles });
    };
    const fallback = options.filter((o) => o.value !== primary);
    const adjustable = options.some(
      (o) =>
        (o.value === primary || o.value === secondary) &&
        ["openai", "merge", "concentrate"].includes(o.model.supplier),
    );
    return (
      <div key={role} className="grid min-w-0 gap-3">
        <ModelField
          label={label}
          value={primary}
          items={[
            {
              value: "default",
              label: automatic
                ? "Default · " + automatic.label
                : "No default key",
            },
            ...options,
          ]}
          disabled={pending || (!choice && !options.length)}
          change={(v) => {
            const selected = options.find((o) => o.value === v);
            set(selected ? { primary: selected.selection } : undefined);
          }}
        />
        {!choice && judge && usual && (
          <p className="text-xs text-muted-foreground">
            Automatic fallback · {usual.label}
          </p>
        )}
        {choice && !utilityRole(role) && (
          <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
            <ModelField
              label={label + " backup"}
              value={secondary}
              items={[{ value: "default", label: "No fallback" }, ...fallback]}
              disabled={pending || (!fallback.length && !choice.fallback)}
              change={(v) =>
                set({
                  ...choice,
                  fallback: fallback.find((o) => o.value === v)?.selection,
                })
              }
            />
            {adjustable && (
              <ModelField
                label="Reasoning effort"
                value={choice.effort ?? defaultEffort(role)}
                items={modelEfforts.map((value) => ({
                  value,
                  label: value[0]!.toUpperCase() + value.slice(1),
                }))}
                disabled={pending}
                change={(value) =>
                  set({
                    ...choice,
                    effort: modelEfforts.find((e) => e === value),
                  })
                }
              />
            )}
          </div>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4">
        <div className="grid gap-1">
          <h3 className="text-sm font-medium">Automation models</h3>
          <p className="text-sm text-muted-foreground" role="status">
            {saved
              ? "Model choices saved for new work."
              : "Choose project keys for monitoring, research and writing."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <JudgmentDrawer path={path} />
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
            {data ? (
              <Tabs defaultValue="monitoring" className="min-w-0 gap-5">
                <TabsList>
                  <TabsTrigger value="monitoring">Monitoring</TabsTrigger>
                  <TabsTrigger value="content">Research & writing</TabsTrigger>
                </TabsList>
                <TabsContent value="monitoring" className="grid gap-5">
                  {modelRoles.map(setting)}
                </TabsContent>
                <TabsContent value="content" className="grid min-w-0 gap-5">
                  <p className="text-muted-foreground">
                    Choose a specific model to set a backup or adjust reasoning
                    on supported routes. A backup can incur an additional charge
                    if the primary returns unusable output.
                  </p>
                  {executionRoles.map(setting)}
                </TabsContent>
              </Tabs>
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
