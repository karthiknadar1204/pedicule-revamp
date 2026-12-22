import { Dashboard, type PageProps } from "../insights";

export const metadata = {
  title: "Sources | Pedicule",
  robots: { index: false },
};

export default function Page({ searchParams }: PageProps) {
  return <Dashboard page="sources" searchParams={searchParams} />;
}
