import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";

export function useRefresh(active: boolean, interval: number) {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  useEffect(() => {
    if (!active || refreshing) return;
    const timer = setInterval(() => {
      if (!document.hidden) start(() => router.refresh());
    }, interval);
    return () => clearInterval(timer);
  }, [active, interval, refreshing, router]);
}
