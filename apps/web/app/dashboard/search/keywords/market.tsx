import {
  keywordCountry,
  keywordLanguage,
  keywordLocations,
  type KeywordCountry,
} from "@repo/contracts";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export type Market = { country: KeywordCountry; language: string };

const countries = keywordCountry.options.map((value) => ({
  value,
  label: keywordLocations[value].label,
}));
const languages = new Intl.DisplayNames(["en"], { type: "language" });

export function marketName({ country, language }: Market) {
  return keywordLocations[country].label + " · " + languages.of(language);
}

export function Choice<T extends string | number>({
  title,
  options,
  value,
  choose,
}: {
  title: string;
  options: { value: T; label: string }[];
  value: T;
  choose: (value: T) => void;
}) {
  return (
    <Select
      value={value}
      items={options}
      onValueChange={(v) => {
        if (v != null) choose(v);
      }}
    >
      <SelectTrigger className="max-w-full" aria-label={title}>
        <SelectValue className="min-w-0 truncate" />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {options.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function MarketPicker({
  country,
  language,
  onChange,
}: Market & { onChange: (market: Market) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Choice
        title="Keyword country"
        options={countries}
        value={country}
        choose={(value) =>
          onChange({
            country: value,
            language:
              keywordLanguage(value, language) ??
              keywordLocations[value].languages[0]!,
          })
        }
      />
      <Choice
        title="Keyword language"
        options={keywordLocations[country].languages.map((value) => ({
          value,
          label: languages.of(value) ?? value,
        }))}
        value={language}
        choose={(value) => onChange({ country, language: value })}
      />
    </div>
  );
}
