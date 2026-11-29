import { useEffect } from "react";

export function usePageTitle(title?: string) {
  useEffect(() => {
    document.title = title ? `${title} — Pocip` : "Pocip";
    return () => {
      document.title = "Pocip";
    };
  }, [title]);
}
