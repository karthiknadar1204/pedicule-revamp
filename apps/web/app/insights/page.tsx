import { Dashboard, type PageProps } from "./index";

export const metadata = {
  title: "Insights | Pedicule",
  robots: { index: false },
};

export default function Page({ searchParams }: PageProps) {
  return <Dashboard page="insights" searchParams={searchParams} />;
}
