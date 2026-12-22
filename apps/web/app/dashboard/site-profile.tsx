import {
  profileInput,
  type SiteProfile,
  type SiteState,
} from "@repo/contracts";
import {
  ChevronDown,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { Fragment, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import styles from "./website.module.css";
import ui from "./workspace.module.css";

const titles = {
  ready: "Preview ready",
  redirected: "Website redirected",
  incomplete: "Incomplete preview",
  blocked: "Preview blocked",
  unreadable: "Website unreadable",
};
const reasons: Record<string, string> = {
  private_destination: "The destination is outside the public network.",
  invalid_url: "The address is invalid or uses an unsupported port.",
  robots_denied: "The site’s robots.txt rules prevent reading this page.",
  access_denied: "The site denied access to this page.",
  redirect_limit: "The website redirected too many times.",
  unsupported_type: "The server returned an unsupported file type.",
  too_large: "This page is too large to preview.",
  timeout: "The website took too long to respond.",
  network_error: "We could not reach this website.",
  missing_metadata: "The website is missing some details.",
};

function reason(code: string) {
  if (/^http_\d{3}$/.test(code))
    return "The site returned HTTP " + code.slice(5) + ".";
  return reasons[code] ?? "We could not read all the website details.";
}

function Facts({ rows }: { rows: Record<string, ReactNode> }) {
  return (
    <dl className={styles.facts}>
      {Object.entries(rows).map(
        ([label, value]) =>
          value && (
            <Fragment key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </Fragment>
          ),
      )}
    </dl>
  );
}

export function Preview({
  site,
  refresh,
}: {
  site: SiteState;
  refresh: () => void;
}) {
  const { read, reading, readAt } = site;
  const redirected = read?.finalUrl && read.finalUrl !== site.url;
  return (
    <div className={styles.preview}>
      <div className={ui.row}>
        <div aria-live="polite">
          <strong>
            {reading
              ? "Reading website…"
              : read
                ? titles[read.status]
                : "Preview unavailable"}
          </strong>
          {reading && <p>You can enter details while the preview loads.</p>}
          {!reading && (!read || read.reason) && (
            <p>
              {read?.reason && reason(read.reason)} You can enter details
              manually.
            </p>
          )}
          {redirected && (
            <p>
              The page opened at {read.finalUrl}. Verification uses{" "}
              {site.hostname}.
            </p>
          )}
        </div>
        <Button size="sm" variant="ghost" disabled={reading} onClick={refresh}>
          <RefreshCw /> Refresh preview
        </Button>
      </div>
      {read && (
        <details>
          <summary>Page details</summary>
          <Facts
            rows={{
              "Requested URL": site.url,
              "Last read": readAt && (
                <time dateTime={readAt}>
                  {new Date(readAt).toLocaleString()}
                </time>
              ),
              "Canonical URL": read.canonicalUrl,
              Name: read.name,
              Language: read.language,
              Description: read.description,
              Headings: read.headings.join(" · "),
              Excerpt: read.excerpt,
            }}
          />
        </details>
      )}
      {read && read.candidates.length > 0 && (
        <details>
          <summary>Sitemap pages ({read.candidates.length})</summary>
          <ul>
            {read.candidates.map((url) => (
              <li key={url}>{url}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function Profile({ site }: { site: SiteState }) {
  const p = site.profile;
  return (
    <>
      <h3>Site profile</h3>
      <Facts
        rows={{
          "Website URL": site.url,
          "Company name": p.company,
          "Brand aliases": p.brandNames?.aliases.join(", ") ?? "",
          "Ignored phrases": p.brandNames?.exclusions.join(", ") ?? "",
          Description: p.description,
          Market: p.market,
          Language: p.language,
          "Time zone": p.timeZone,
          Products: p.products.join(" · "),
          "Owned subdomains":
            p.subdomains.length > 0 &&
            p.subdomains.map((host) => {
              const status = site.domains.find(
                (d) => d.hostname === host,
              )?.status;
              return (
                <div key={host}>
                  {host} · {status ?? "unverified"}
                </div>
              );
            }),
          Exclusions: p.exclusions.join(", "),
        }}
      />
      {!p.products.length && (
        <p>Add a product to the profile to start writing buyer questions.</p>
      )}
      {!site.monitoringAllowed && (
        <p>Verify {site.hostname} to schedule recurring checks.</p>
      )}
    </>
  );
}

export type Edits = Partial<
  Omit<SiteProfile, "reviewed" | "subdomains" | "exclusions" | "brandNames"> & {
    aliases: string;
    ignored: string;
    subdomains: string;
    exclusions: string;
  }
>;
const timeZones = Intl.supportedValuesOf("timeZone");
const lines = (value: string) =>
  value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

export function Review({
  site,
  edits,
  update,
  save,
  cancel,
}: {
  site: SiteState;
  edits: Edits;
  update: (edits: Edits) => void;
  save: (profile: SiteProfile) => void;
  cancel: () => void;
}) {
  const [invalid, setInvalid] = useState("");
  const rules = useRef<HTMLDetailsElement>(null);
  const profile = site.profile;
  const fields = {
    ...profile,
    timeZone:
      profile.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone,
    aliases: profile.brandNames?.aliases.join("\n") ?? "",
    ignored: profile.brandNames?.exclusions.join("\n") ?? "",
    exclusions: profile.exclusions.join("\n"),
    subdomains: profile.subdomains.join("\n"),
    ...edits,
  };
  const products = fields.products.length ? fields.products : [""];
  function change(next: Edits) {
    setInvalid("");
    update({ ...edits, ...next });
  }
  function submit(reviewed: boolean) {
    const { aliases, ignored, ...details } = fields;
    const data = {
      ...details,
      brandNames: { aliases: lines(aliases), exclusions: lines(ignored) },
      reviewed,
      products: products.map((item) => item.trim()).filter(Boolean),
      subdomains: lines(fields.subdomains),
      exclusions: lines(fields.exclusions),
    };
    if (
      data.subdomains.some(
        (host) => !host.toLowerCase().endsWith("." + site.hostname),
      )
    ) {
      if (rules.current) rules.current.open = true;
      setInvalid(
        "Add only subdomains of " + site.hostname + ", one hostname per line.",
      );
      return;
    }
    const result = profileInput.safeParse(data);
    if (!result.success) {
      const field = result.error.issues[0]?.path[0];
      if (
        rules.current &&
        (field === "brandNames" ||
          field === "subdomains" ||
          field === "exclusions")
      )
        rules.current.open = true;
      if (field === "products")
        setInvalid("Use a different name for each product.");
      else if (field === "brandNames")
        setInvalid(
          "Enter up to 20 distinct phrases per list. A phrase cannot be both an alias and ignored.",
        );
      else if (field === "subdomains")
        setInvalid(
          "Use up to 20 different subdomains without paths or prefixes.",
        );
      else if (field === "exclusions")
        setInvalid("Use up to 50 different URLs or paths, one per line.");
      else
        setInvalid(
          "Enter a company and market, a language code such as en, and a time zone such as Asia/Kolkata.",
        );
      return;
    }
    save(result.data);
  }
  return (
    <form
      className={styles.stack}
      onSubmit={(event) => {
        event.preventDefault();
        submit(true);
      }}
    >
      <div className={styles.intro}>
        <h3>{profile.reviewed ? "Edit profile" : "Review profile"}</h3>
        <p>
          {profile.reviewed
            ? "Refreshing the preview keeps your saved changes."
            : "Choose the name and market to track. You can verify your domain later."}
        </p>
      </div>
      <div className={styles.grid}>
        <label>
          Company name
          <Input
            required
            maxLength={160}
            value={fields.company}
            onChange={(e) => change({ company: e.target.value })}
          />
        </label>
        <label>
          Market
          <Input
            required
            maxLength={120}
            placeholder="India"
            value={fields.market}
            onChange={(e) => change({ market: e.target.value })}
          />
        </label>
        <label>
          Language
          <Input
            required
            maxLength={35}
            placeholder="en or en-IN"
            value={fields.language}
            onChange={(e) => change({ language: e.target.value })}
          />
        </label>
        <label>
          Time zone
          <Input
            required
            maxLength={80}
            placeholder="Asia/Kolkata"
            value={fields.timeZone}
            onChange={(e) => change({ timeZone: e.target.value })}
            list="time-zones"
          />
        </label>
        <datalist id="time-zones">
          <option value="UTC" />
          {timeZones.map((zone) => (
            <option key={zone} value={zone} />
          ))}
        </datalist>
      </div>
      <label>
        Description (optional)
        <textarea
          rows={3}
          maxLength={1000}
          value={fields.description}
          onChange={(e) => change({ description: e.target.value })}
        />
      </label>
      <div className={ui.row}>
        <div className={styles.intro}>
          <h3>Products</h3>
          <p>Add a product or service to start writing buyer questions.</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          type="button"
          disabled={products.length >= 20}
          onClick={() => change({ products: [...products, ""] })}
        >
          <Plus /> Add product
        </Button>
      </div>
      {products.map((product, i) => (
        <div key={i} className={styles.address}>
          <label>
            Product {i + 1}
            <Input
              value={product}
              placeholder="Product or service name"
              maxLength={120}
              onChange={(e) =>
                change({
                  products: products.map((value, j) =>
                    j === i ? e.target.value : value,
                  ),
                })
              }
            />
          </label>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={products.length === 1 && !product}
            title="Remove product"
            aria-label={"Remove product " + (i + 1)}
            onClick={() =>
              change({ products: products.filter((_, j) => i !== j) })
            }
          >
            <Trash2 />
          </Button>
        </div>
      ))}
      <details ref={rules} className={styles.fold}>
        <summary>
          <SlidersHorizontal size={16} />
          Brand and website rules
          <ChevronDown size={14} />
        </summary>
        <div className={styles.stack}>
          <div className={styles.grid}>
            <label>
              Brand aliases
              <textarea
                rows={2}
                value={fields.aliases}
                onChange={(e) => change({ aliases: e.target.value })}
              />
            </label>
            <label>
              Ignored phrases
              <textarea
                rows={2}
                value={fields.ignored}
                onChange={(e) => change({ ignored: e.target.value })}
              />
            </label>
          </div>
          <p>
            Use one phrase per line. Aliases count as mentions. Ignore phrases
            that match another brand. Reanalyze past answers to apply these
            changes.
          </p>
          <div className={styles.grid}>
            <label>
              Owned subdomains
              <textarea
                rows={2}
                placeholder={"docs." + site.hostname}
                value={fields.subdomains}
                onChange={(e) => change({ subdomains: e.target.value })}
              />
            </label>
            <label>
              Exclusions
              <textarea
                rows={2}
                placeholder="/internal"
                value={fields.exclusions}
                onChange={(e) => change({ exclusions: e.target.value })}
              />
            </label>
          </div>
          <p>
            Use one hostname or excluded page per line. Save the profile before
            verifying subdomains.
          </p>
        </div>
      </details>
      {invalid && <p role="alert">{invalid}</p>}
      <div className={ui.buttons}>
        <Button type="submit">
          {profile.reviewed ? "Save profile" : "Finish setup"}
        </Button>
        {!profile.reviewed && (
          <Button type="button" variant="outline" onClick={() => submit(false)}>
            Save draft
          </Button>
        )}
        {profile.reviewed && (
          <Button type="button" variant="outline" onClick={cancel}>
            Cancel edits
          </Button>
        )}
      </div>
    </form>
  );
}
