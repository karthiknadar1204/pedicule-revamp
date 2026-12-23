"use client";

import type { KeywordCountry } from "@repo/contracts";
import { Globe } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const countries = [
  { value: "US", label: "United States" },
  { value: "GB", label: "United Kingdom" },
  { value: "IN", label: "India" },
  { value: "CA", label: "Canada" },
  { value: "AU", label: "Australia" },
] satisfies { value: KeywordCountry; label: string }[];

export function Country({ value }: { value: KeywordCountry }) {
  const [pending, start] = useTransition();
  const router = useRouter();

  function change(next: string | null) {
    if (!next || next === value) return;
    const url = new URL(window.location.href);
    url.searchParams.set("country", next);
    start(() => router.replace(url.pathname + url.search, { scroll: false }));
  }

  return (
    <Select
      items={countries}
      value={value}
      disabled={pending}
      onValueChange={change}
    >
      <SelectTrigger aria-label="Country" className="min-w-40 text-[13px]">
        <Globe aria-hidden className="text-muted-foreground" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {countries.map(({ value, label }) => (
          <SelectItem value={value} key={value}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
