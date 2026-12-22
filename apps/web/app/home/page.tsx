import { Dashboard, type PageProps } from "../insights";

export const metadata = { title: "Home | Pedicule", robots: { index: false } };

export default function Page({ searchParams }: PageProps) {
  return <Dashboard page="home" searchParams={searchParams} />;
}
