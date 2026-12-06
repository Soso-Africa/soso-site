import { createHash } from "node:crypto";
import { Router, type IRouter } from "express";
import {
  SearchDeliveryDestinationsBody, SearchDeliveryDestinationsResponse,
  ResolveDeliveryDestinationBody, ResolveDeliveryDestinationResponse,
  ConfirmDeliveryDestinationBody, ConfirmDeliveryDestinationResponse,
} from "@workspace/api-zod";
import { JusticeSureCommerceClient, JusticeSureRequestError } from "../lib/justicesureCommerce";
import { commerceActivationEnabled } from "../lib/commerce-activation";

const router: IRouter = Router();
// Best-effort per-instance abuse bound; JusticeSure also enforces per-key limits.
// Neither addresses nor signed destination tokens are logged or cached here.
const windows = new Map<string, { count: number; until: number }>();
router.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  const now = Date.now();
  if (windows.size >= 1000) {
    for (const [key, entry] of windows) if (entry.until <= now) windows.delete(key);
  }
  const key = createHash("sha256").update(req.ip ?? "unknown").digest("hex");
  let entry = windows.get(key);
  if (!entry || entry.until <= now) {
    if (windows.size >= 1000 && !entry) {
      res.status(429).json({ error: "Location lookup is busy. Please retry shortly.", code: "delivery_address_unavailable" });
      return;
    }
    entry = { count: 0, until: now + 60000 };
    windows.set(key, entry);
  }
  if (++entry.count > 30) {
    res.setHeader("Retry-After", String(Math.ceil((entry.until - now) / 1000)));
    res.status(429).json({ error: "Please wait a moment before another location lookup.", code: "delivery_address_unavailable" });
    return;
  }
  next();
});

const operations = [
  { path: "search", input: SearchDeliveryDestinationsBody, output: SearchDeliveryDestinationsResponse },
  { path: "resolve", input: ResolveDeliveryDestinationBody, output: ResolveDeliveryDestinationResponse },
  { path: "confirm", input: ConfirmDeliveryDestinationBody, output: ConfirmDeliveryDestinationResponse },
] as const;

for (const operation of operations) {
  router.post(`/${operation.path}`, async (req, res): Promise<void> => {
    const parsed = operation.input.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Check your delivery address and selected location.", code: "delivery_destination_invalid" });
      return;
    }
    const input = parsed.data as Record<string, unknown>;
    if (operation.path === "resolve" && Boolean(input.point) === Boolean(input.candidateToken)) {
      res.status(400).json({ error: "Choose one location or map point.", code: "delivery_destination_invalid" });
      return;
    }
    try {
      if (!(await commerceActivationEnabled())) {
        res.status(409).json({ error: "Checkout is paused.", code: "checkout_paused" });
        return;
      }
      const client = new JusticeSureCommerceClient();
      const requestStarted = Date.now();
      const result = await client.destinationRequest(operation.path, input);
      if (operation.path === "confirm") {
        const point = result.point as Record<string, unknown> | undefined;
        const evidence = result.evidence as Record<string, unknown> | undefined;
        if (!point || point.lat !== input.lat || point.lng !== input.lng
          || evidence?.source !== "customer_and_geography" || evidence.strength !== "customer_confirmed_point" || evidence.country !== "NG"
          || typeof result.expiresInSeconds !== "number" || result.expiresInSeconds <= 0 || result.expiresInSeconds > 600) {
          throw new JusticeSureRequestError("Invalid destination confirmation response.", 502);
        }
        res.json(ConfirmDeliveryDestinationResponse.parse({
          confirmationToken: result.confirmationToken, point,
          expiresAt: new Date(requestStarted + result.expiresInSeconds * 1000).toISOString(),
        }));
        return;
      }
      res.json(operation.output.parse(result));
    } catch (error) {
      if (error instanceof JusticeSureRequestError) {
        if (error.retryAfterSeconds) res.setHeader("Retry-After", String(error.retryAfterSeconds));
        const code = error.code && /^[a-zA-Z0-9_]{1,100}$/.test(error.code) ? error.code : "delivery_address_unavailable";
        res.status(Math.min(Math.max(error.status, 400), 504)).json({
          error: error.status >= 500 || error.status === 429
            ? "Location lookup is temporarily unavailable. Your address is saved in this form; please retry."
            : "The selected point could not be confirmed for this address. Check the pin, city and state.",
          code, requestId: error.requestId, noPaymentTaken: true,
        });
        return;
      }
      res.status(503).json({ error: "Location lookup is temporarily unavailable. Please retry.", code: "delivery_address_unavailable", noPaymentTaken: true });
    }
  });
}
export default router;
