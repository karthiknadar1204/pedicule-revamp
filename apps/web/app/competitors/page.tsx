import { Dashboard, type PageProps } from "../insights";

export const metadata = {
  title: "Competitors | Pedicule",
  robots: { index: false },
};

export default function Page({ searchParams }: PageProps) {
  return <Dashboard page="competitors" searchParams={searchParams} />;
}
