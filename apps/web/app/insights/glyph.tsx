const paths = {
  home: "M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z",
  visibility: "M3 3v17h18M6 15l5-5 4 3 6-8",
  prompts:
    "M3 6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-8l-6 4v-4a2 2 0 0 1-1-2Z M8 8h8m-8 4h5",
  reports: "M5 3h10l4 4v14H5ZM9 11h6m-6 4h4m1-12v5h5",
  checks: "M21 12a9 9 0 1 1-9-9h3m-7 9 3 3L21 4",
  calendar: "M4 5h16v16H4ZM8 3v4m8-4v4M4 10h16M8 14h2m4 0h2m-8 3h2",
  wallet: "M20 7H4V5l13-3v5M4 7v13h16V7m0 5h-6v4h6",
  settings:
    "M4 6h7m4 0h5M4 12h2m4 0h10M4 18h10m4 0h2M11 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0m4 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  save: "M6 3h12v18l-6-4-6 4Z",
  filters: "M3 5h18M6 12h12M10 19h4",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  up: "M6 18 18 6M6 6h12v12",
  back: "M20 12H4m6-6-6 6 6 6",
  swap: "M8 9l4-4 4 4m-8 6 4 4 4-4",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
  globe:
    "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3c-5 4-5 14 0 18 5-4 5-14 0-18",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
