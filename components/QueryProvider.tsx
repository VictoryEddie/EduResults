"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { hideProtectedDocument, subscribeToSessionEnd } from "@/lib/clientSession";
import { useEffect, useState } from "react";

export default function QueryProvider({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60 * 1000, // 1 minute
            refetchOnWindowFocus: false, // Prevent unnecessary refetches
            retry: 1, // Only retry once on failure
          },
        },
      })
  );

  useEffect(() => subscribeToSessionEnd(() => {
    hideProtectedDocument();
    queryClient.clear();
    window.location.replace("/");
  }), [queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      {children}
    </QueryClientProvider>
  );
}
