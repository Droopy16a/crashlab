import { useEffect, useState } from "react";

// Keep the outgoing surface mounted only while its CSS exit runs.
// Callers make it inert immediately so a closing ticket cannot be submitted.
export function useExitValue<T>(value: T | null, media = "all") {
  const [last, remember] = useState(value);
  if (value !== null && value !== last) remember(value);

  useEffect(() => {
    if (value !== null || last === null) return;
    const animate =
      window.matchMedia(media).matches &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => remember(null), animate ? 150 : 0);
    return () => window.clearTimeout(timer);
  }, [value, last, media]);

  return value ?? last;
}
