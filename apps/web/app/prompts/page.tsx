import { Dashboard, type PageProps } from "../insights";

export const metadata = {
  title: "Prompts | Pedicule",
  robots: { index: false },
};

export default function Page({ searchParams }: PageProps) {
  return <Dashboard page="prompts" searchParams={searchParams} />;
}
