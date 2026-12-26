"use client";

import {
  articleBlocks,
  articleTypes,
  setupEdit,
  setupMarkets,
  type SetupState,
  type SetupPreferences,
} from "@repo/contracts";
import { SlidersHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "../dashboard/modal";
import { useMutation } from "../dashboard/mutation";
import { projectAPI } from "./paths";

const countryNames = new Intl.DisplayNames(["en"], { type: "region" });
const languages = new Intl.DisplayNames(["en"], { type: "language" });
const countries = setupMarkets.map((m) => ({
  value: m.country,
  label: countryNames.of(m.country),
}));

export function marketLabel(p: SetupPreferences) {
  return (
    [
      p.country && countryNames.of(p.country),
      p.language && languages.of(p.language),
    ]
      .filter(Boolean)
      .join(" · ") || "Market pending"
  );
}
const labels: Record<string, string> = {
  faq: "FAQ",
  tldr: "Summary",
  comparison_table: "Comparison table",
};

function Choices({
  name,
  items,
  off,
}: {
  name: string;
  items: readonly string[];
  off: string[];
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {items.map((item) => (
        <Label key={item} className="first-letter:uppercase">
          <Checkbox
            name={name}
            value={item}
            defaultChecked={!off.includes(item)}
          />
          <span className="first-letter:uppercase">
            {labels[item] ?? item.replaceAll("-", " ")}
          </span>
        </Label>
      ))}
    </div>
  );
}

function Market({ initial }: { initial: SetupPreferences }) {
  const [country, setCountry] = useState(initial.country);
  const [language, setLanguage] = useState(initial.language);
  const options =
    setupMarkets
      .find((m) => m.country === country)
      ?.languages.map((code) => ({ value: code, label: languages.of(code) })) ??
    [];
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="grid gap-2">
        <Label htmlFor="site-country">Country</Label>
        <Select
          name="country"
          value={country || null}
          items={countries}
          onValueChange={(c) => {
            if (!c) return;
            setCountry(c);
            const permitted = setupMarkets.find(
              (m) => m.country === c,
            )?.languages;
            if (permitted && !permitted.includes(language))
              setLanguage(permitted[0]!);
          }}
        >
          <SelectTrigger id="site-country" className="w-full">
            <SelectValue placeholder="Select a country" />
          </SelectTrigger>
          <SelectContent>
            {countries.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="site-language">Language</Label>
        <Select
          name="language"
          value={language || null}
          items={options}
          disabled={!country}
          onValueChange={(v) => v && setLanguage(v)}
        >
          <SelectTrigger id="site-language" className="w-full">
            <SelectValue placeholder="Select a language" />
          </SelectTrigger>
          <SelectContent>
            {options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}

export const authorError =
  "Enter an author name. If you include an author page, use a public URL.";

export function editorialValues(data: FormData, initial: SetupPreferences) {
  const name = String(data.get("authorName") ?? "").trim();
  const url = String(data.get("authorUrl") ?? "").trim();
  const author = name || url ? { name, ...(url && { url }) } : null;
  const changed =
    name !== (initial.author?.name ?? "") ||
    url !== (initial.author?.url ?? "");
  return {
    ...(changed && { author }),
    review: data.has("review"),
    houseRules: String(data.get("houseRules") ?? "").trim(),
    disabledTypes: articleTypes.filter(
      (item) => !data.getAll("types").includes(item),
    ),
    disabledBlocks: articleBlocks.filter(
      (item) => !data.getAll("blocks").includes(item),
    ),
  };
}

export function EditorialFields({ initial }: { initial: SetupPreferences }) {
  return (
    <>
      <fieldset className="grid min-w-0 gap-3">
        <legend className="mb-1">Public byline</legend>
        <p className="text-sm text-muted-foreground">
          Leave both fields blank to credit your organization.
        </p>
        <div className="grid gap-2">
          <Label htmlFor="author-name">Author name</Label>
          <Input
            id="author-name"
            name="authorName"
            defaultValue={initial.author?.name}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="author-url">Author page (optional)</Label>
          <Input
            id="author-url"
            type="url"
            name="authorUrl"
            maxLength={2048}
            defaultValue={initial.author?.url}
          />
        </div>
      </fieldset>
      <div className="grid gap-2">
        <Label htmlFor="rules">Editorial guidelines</Label>
        <Textarea
          id="rules"
          name="houseRules"
          maxLength={2000}
          defaultValue={initial.houseRules}
        />
      </div>
      <fieldset>
        <legend className="mb-3">Article types · choose at least two</legend>
        <Choices
          name="types"
          items={articleTypes}
          off={initial.disabledTypes}
        />
      </fieldset>
      <fieldset>
        <legend className="mb-3">Optional article sections</legend>
        <Choices
          name="blocks"
          items={articleBlocks}
          off={initial.disabledBlocks}
        />
      </fieldset>
      <Label className="border-t pt-4">
        <Checkbox name="review" defaultChecked={initial.review} />
        Review articles before publication
      </Label>
    </>
  );
}

function edits(data: FormData, saved: SetupPreferences) {
  const values = Object.fromEntries(
    ["company", "description", "country", "language", "launchDate"].map(
      (key) => [key, String(data.get(key) ?? "").trim()],
    ),
  );
  const next = {
    ...values,
    launchDate: values.launchDate || null,
    ownerFacts: String(data.get("ownerFacts") ?? "")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean),
    ...editorialValues(data, saved),
  };
  const payload = Object.fromEntries(
    Object.entries(next).filter(
      ([key, value]) =>
        JSON.stringify(value) !==
        JSON.stringify(saved[key as keyof SetupPreferences]),
    ),
  );
  if ("country" in payload || "language" in payload)
    Object.assign(payload, {
      country: values.country,
      language: values.language,
    });
  return payload;
}

export function Preferences({ site }: { site: SetupState }) {
  const router = useRouter();
  const [initial, setInitial] = useState<SetupPreferences | null>(null);
  const { pending, error, run, clearError } = useMutation();
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          clearError();
          setInitial(site.preferences);
        }}
      >
        <SlidersHorizontal />
        Edit preferences
      </Button>
      {initial && (
        <Modal
          title="Website preferences"
          pending={pending}
          close={() => setInitial(null)}
        >
          <form
            className="grid min-w-0 gap-5"
            onSubmit={(e) => {
              e.preventDefault();
              const changes = edits(new FormData(e.currentTarget), initial);
              if (!Object.keys(changes).length) return setInitial(null);
              run(async (send) => {
                const checked = setupEdit.safeParse(changes);
                if (!checked.success) {
                  const field = checked.error.issues[0]?.path[0];
                  if (field === "author") throw new Error(authorError);
                  if (field === "ownerFacts")
                    throw new Error(
                      "Enter up to eight facts, one per line, 8–240 characters each.",
                    );
                  if (field === "disabledTypes")
                    throw new Error("Keep at least two article types enabled.");
                  if (field === "company")
                    throw new Error("Enter your company name.");
                  throw new Error(
                    "Check the country, language and website launch date.",
                  );
                }
                await send(projectAPI(site) + "/setup", "PATCH", checked.data, {
                  SETUP_MARKET: "Choose a supported country and language.",
                });
                setInitial(null);
                router.refresh();
              });
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor="company">Company name</Label>
              <Input
                id="company"
                name="company"
                maxLength={160}
                defaultValue={initial.company}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="business">Business description</Label>
              <Textarea
                id="business"
                name="description"
                maxLength={1000}
                defaultValue={initial.description}
              />
            </div>
            <Market initial={initial} />
            <div className="grid gap-2">
              <Label htmlFor="launch-date">Website launch date</Label>
              <Input
                id="launch-date"
                type="date"
                name="launchDate"
                max={new Date().toISOString().slice(0, 10)}
                defaultValue={initial.launchDate ?? ""}
              />
              <p className="text-xs text-muted-foreground">
                Leave blank to use the earliest evidence we find.
              </p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="facts">Business facts</Label>
              <Textarea
                id="facts"
                name="ownerFacts"
                defaultValue={initial.ownerFacts.join("\n")}
              />
              <p className="text-xs text-muted-foreground">
                Up to eight facts, one per line, 8–240 characters each.
              </p>
            </div>
            <EditorialFields initial={initial} />
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save preferences"}
            </Button>
          </form>
        </Modal>
      )}
    </>
  );
}
