import type { Request, Response } from "express";

/** Durations only: never log addresses, payment URLs, cookies or provider bodies. */
export function checkoutTiming(req: Request, res: Response, action: "quote" | "initiate") {
  const started = performance.now();
  const stages: Record<string, number> = {};
  res.once("finish", () => {
    req.log?.info({
      checkoutAction: action,
      durationMs: Math.round(performance.now() - started),
      stagesMs: stages,
      statusCode: res.statusCode,
    }, "Checkout action timing");
  });
  return async function timed<T>(name: string, operation: () => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      return await operation();
    } finally {
      stages[name] = Math.round(performance.now() - start);
      if (!res.headersSent) {
        res.setHeader("Server-Timing", Object.entries(stages)
          .map(([stage, duration]) => `${stage};dur=${duration}`).join(", "));
      }
    }
  };
}
