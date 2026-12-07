import React, { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";

export function CheckoutProgress({ paying }: { paying: boolean }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 8_000);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <p role="status" aria-live="polite" className="flex items-start justify-center gap-2 text-center text-xs leading-relaxed text-secondary">
      <LoaderCircle aria-hidden="true" size={15} className="mt-0.5 shrink-0 animate-spin motion-reduce:animate-none" />
      <span>{slow
        ? "This is taking longer than usual. Keep this page open; please do not submit again."
        : paying ? "Connecting to secure payment…" : "Checking your items and confirming your total…"}</span>
    </p>
  );
}
