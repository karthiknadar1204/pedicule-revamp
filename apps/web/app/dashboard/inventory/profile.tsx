import { useState } from "react";
import {
  websiteProfile,
  websiteProfileLimits as limits,
  type WebsiteProfile,
} from "@repo/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Facts, Source } from "./page-details";

const listLabels = {
  categories: "Categories",
  tags: "Tags",
  problems: "Problems solved",
  offerings: "Products and services",
  differentiators: "Differentiators",
} as const;

export function Business({
  profile,
  locked,
}: {
  profile: WebsiteProfile;
  locked: boolean;
}) {
  return (
    <div className="grid grid-cols-1 items-start gap-7 leading-relaxed lg:has-[section]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:gap-10">
      <div className="grid min-w-0 gap-5">
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-xl font-semibold tracking-tight">
              {profile.name}
            </h3>
            <Badge variant="secondary">
              {locked ? "Owner edited" : "AI summary"}
            </Badge>
          </div>
          {profile.tagline && (
            <p className="text-muted-foreground">{profile.tagline}</p>
          )}
          <p>{profile.short}</p>
          {profile.long && profile.long !== profile.short && (
            <p className="text-muted-foreground">{profile.long}</p>
          )}
        </div>
        <Facts
          rows={{
            Audience: profile.audience,
            Language: profile.language,
            "Writing style": profile.writingStyle,
            ...Object.fromEntries(
              (Object.keys(listLabels) as (keyof typeof listLabels)[]).map(
                (key) => [
                  listLabels[key],
                  profile[key].length > 0 && (
                    <ul className="grid gap-1">
                      {profile[key].map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  ),
                ],
              ),
            ),
          }}
        />
      </div>
      {profile.claims.length > 0 && (
        <section className="grid min-w-0 gap-4 border-t pt-5 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8">
          <h3 className="text-base font-medium">Supporting evidence</h3>
          <p className="text-muted-foreground">
            Excerpts from the website used to prepare the profile.
          </p>
          {profile.claims.map(({ url, quote, value, kind }, i) => (
            <div key={i} className="grid gap-1 border-l-2 pl-3">
              {kind && (
                <span className="text-xs text-muted-foreground first-letter:uppercase">
                  {kind === "writingStyle" ? "Writing style" : kind}
                </span>
              )}
              {value && value !== quote && <strong>{value}</strong>}
              <blockquote>{quote}</blockquote>
              <Source url={url} />
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

export function ProfileEditor({
  initial,
  pending,
  save,
  cancel,
}: {
  initial: WebsiteProfile;
  pending: boolean;
  save: (profile: WebsiteProfile) => void;
  cancel: () => void;
}) {
  const [error, setError] = useState("");
  function list(name: keyof typeof listLabels) {
    const { count, length } = limits[name];
    return (
      <div className="grid gap-2">
        <Label htmlFor={name}>{listLabels[name]}</Label>
        <Textarea
          id={name}
          name={name}
          required={name === "categories"}
          defaultValue={initial[name].join("\n")}
          aria-describedby={name + "-guide"}
        />
        <small id={name + "-guide"} className="text-muted-foreground">
          One per line, up to {count} entries of {length} characters each.
        </small>
      </div>
    );
  }
  function field(
    name:
      | "name"
      | "tagline"
      | "short"
      | "long"
      | "language"
      | "writingStyle"
      | "audience",
    label: string,
  ) {
    const Control =
      name === "name" || name === "language" || name === "tagline"
        ? Input
        : Textarea;
    return (
      <div className="grid gap-2">
        <Label htmlFor={"business-" + name}>{label}</Label>
        <Control
          id={"business-" + name}
          name={name}
          maxLength={limits[name]}
          defaultValue={initial[name]}
          required={name === "name" || name === "short"}
        />
      </div>
    );
  }
  return (
    <form
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const updated = { ...initial, ...Object.fromEntries(form.entries()) };
        for (const name of Object.keys(
          listLabels,
        ) as (keyof typeof listLabels)[]) {
          updated[name] = String(form.get(name) ?? "")
            .split("\n")
            .map((v) => v.trim())
            .filter(Boolean);
        }
        const parsed = websiteProfile.safeParse(updated);
        if (!parsed.success) {
          const name = String(parsed.error.issues[0]?.path?.[0]);
          setError(
            name in listLabels
              ? "Check the number and length of entries in " +
                  listLabels[name as keyof typeof listLabels] +
                  "."
              : "Enter a business name, a summary and at least one category.",
          );
          return;
        }
        setError("");
        save(parsed.data);
      }}
    >
      <p className="text-muted-foreground">
        Saving updates your site’s company name and description. Future scans
        keep your edits.
      </p>
      {field("name", "Business name")}
      {field("short", "Business summary")}
      {list("categories")}
      <details>
        <summary>More business details</summary>
        <div className="mt-4 grid gap-5">
          {field("tagline", "Tagline")}
          {field("long", "Full description")}
          {field("audience", "Audience")}
          {field("language", "Language")}
          {field("writingStyle", "Writing style")}
          {list("offerings")}
          {list("problems")}
          {list("differentiators")}
          {list("tags")}
        </div>
      </details>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save business profile"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={cancel}
        >
          Cancel edits
        </Button>
      </div>
    </form>
  );
}
