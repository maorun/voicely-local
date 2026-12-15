import { useEffect, useState } from "react";

export type Toast = { title: string; subtitle: string };

/** Holds the toast message and clears it after four seconds. */
export function useToast() {
  const [toast, setToast] = useState<Toast | null>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);
  return [toast, setToast] as const;
}
