"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";

import { installLiveBindings } from "@/lib/live/bindings";
import { connectLiveEvents } from "@/lib/live/bus";

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // The live bus says when data changed, so cached data is trusted for
        // a while; a focus refetch after that is the safety net for a notice
        // lost while the stream was down.
        staleTime: 60_000,
        gcTime: 10 * 60_000,
        refetchOnWindowFocus: true,
        retry: 1,
      },
    },
  });
}

/**
 * The workspace's live-data root (docs/29_LIVE_UPDATES_PLAN.md §2.4): one
 * TanStack `QueryClient` per tab, this tab's `/api/events` stream, and the
 * topic bindings that turn notices into cache invalidations.
 */
export function LiveProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createQueryClient);

  useEffect(() => {
    const uninstall = installLiveBindings(queryClient);
    const release = connectLiveEvents();
    return () => {
      release();
      uninstall();
    };
  }, [queryClient]);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
