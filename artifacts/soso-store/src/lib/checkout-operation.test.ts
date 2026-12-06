import assert from "node:assert/strict";
import test from "node:test";
import { checkoutOperationKey, clearCheckoutOperation, type CheckoutRequest } from "./commerce";

test("confirmed destination retries retain operation identity without persisting private tokens", () => {
  const stored = new Map<string, string>();
  const original = globalThis.sessionStorage;
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
  } });
  try {
    const request = {
      customer: { name: "Example", email: "example@example.invalid", phone: "08000000000" },
      items: [], displayCurrency: "NGN", paymentProvider: "paystack", paymentMethod: "card",
      fulfillment: { type: "delivery", destinationCountry: "NG", address: "Example, Abuja, Nigeria",
        destinationVerification: "customer_confirmed_ng", destinationPoint: { lat: 9, lng: 7 },
        destinationConfirmationToken: "synthetic-private-confirmation-token",
        shippingAddress: { country: "NG", city: "Abuja", region: "Federal Capital Territory", postalCode: "", addressLines: ["Example"], recipientName: "Example", recipientPhone: "08000000000" } },
    } as Omit<CheckoutRequest, "quoteId">;
    const first = checkoutOperationKey(request);
    assert.equal(checkoutOperationKey(request), first);
    assert.notEqual(checkoutOperationKey({ ...request, fulfillment: { ...request.fulfillment, destinationPoint: { lat: 9.1, lng: 7 } } } as typeof request), first);
    assert.equal(stored.size, 0);
    clearCheckoutOperation();
  } finally { Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: original }); }
});
