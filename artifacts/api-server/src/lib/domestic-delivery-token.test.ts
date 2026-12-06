import { test } from "node:test";
import assert from "node:assert/strict";
import { JusticeSureCommerceClient, JusticeSureRequestError } from "./justicesureCommerce";
import { deliveryQuoteMatches } from "./domestic-fulfillment";

test("confirmed domestic delivery forwards point and authority without weakening verification", async () => {
  const original = globalThis.fetch;
  const client = new JusticeSureCommerceClient({
    baseUrl: "https://commerce.example", apiKey: "jsk_test_fixture_only",
    webhookSecret: "fixture-only", paymentReturnUrl: "https://soso.example/checkout/return", runtimeReady: true,
  });
  const input = { items: [{ productId: "fixture", quantity: 1 }], address: "Near the market, Agbor, Delta, Nigeria",
    destinationCountry: "NG" as const, destinationVerification: "customer_confirmed_ng" as const,
    destinationPoint: { lat: 6.25, lng: 6.2 }, destinationConfirmationToken: "synthetic-confirmation-token" };
  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), "https://commerce.example/delivery-quotes");
      assert.deepEqual(JSON.parse(String(init?.body)), input);
      return Response.json({ data: { quoteToken: "synthetic-signed-delivery-quote", feeKobo: 200000, cartSubtotalKobo: 250000,
        verification: { mode: "customer_confirmed_ng" } } });
    };
    assert.equal((await client.createDomesticDeliveryQuote(input)).feeKobo, 200000);
    globalThis.fetch = async () => Response.json({ data: { quoteToken: "synthetic-signed-delivery-quote", feeKobo: 200000,
      cartSubtotalKobo: 250000, verification: { mode: "pricing_only" } } });
    await assert.rejects(client.createDomesticDeliveryQuote(input), JusticeSureRequestError);
  } finally { globalThis.fetch = original; }
});

test("destination operations stay server-to-server and carry only the requested operation payload", async () => {
  const original = globalThis.fetch;
  const client = new JusticeSureCommerceClient({
    baseUrl: "https://commerce.example", apiKey: "jsk_test_fixture_only",
    webhookSecret: "fixture-only", paymentReturnUrl: "https://soso.example/checkout/return", runtimeReady: true,
  });
  try {
    for (const [operation, input] of [
      ["search", { query: "Near the market, Agbor, Delta, Nigeria" }],
      ["resolve", { point: { lat: 6.25, lng: 6.2 } }],
      ["confirm", { address: "Near the market, Agbor, Delta, Nigeria", city: "Agbor", region: "Delta", lat: 6.25, lng: 6.2, confirmed: true }],
    ] as const) {
      globalThis.fetch = async (url, init) => {
        assert.equal(String(url), `https://commerce.example/destinations/${operation}`);
        assert.equal(init?.method, "POST");
        assert.deepEqual(JSON.parse(String(init?.body)), input);
        return Response.json({ data: { accepted: true } });
      };
      assert.deepEqual(await client.destinationRequest(operation, input), { accepted: true });
    }
  } finally { globalThis.fetch = original; }
});

test("domestic delivery uses the provider token and authoritative integer fee, never local shipping arithmetic", async () => {
  const original = globalThis.fetch;
  const client = new JusticeSureCommerceClient({
    baseUrl: "https://justicesure.ai/api/v1/commerce",
    apiKey: "jsk_test_fixture_only_not_a_credential",
    webhookSecret: "fixture-only", paymentReturnUrl: "https://soso.example.test/checkout/return", runtimeReady: true,
  });
  try {
    const address = "Test Street, Test City, Test State, Nigeria";
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), "https://justicesure.ai/api/v1/commerce/delivery-quotes");
      assert.equal(init?.method, "POST");
      assert.deepEqual(JSON.parse(String(init?.body)), { items: [{ productId: "fixture", quantity: 1 }], address });
      return new Response(JSON.stringify({ data: { quoteToken: "fixture-signed-delivery-token", feeKobo: 150000, cartSubtotalKobo: 250000 } }));
    };
    assert.deepEqual(await client.createDomesticDeliveryQuote({ items: [{ productId: "fixture", quantity: 1 }], address }), {
      quoteToken: "fixture-signed-delivery-token", feeKobo: 150000,
    });
    const expected = { type: "delivery" as const, destinationCountry: "NG", address, deliveryQuoteToken: "fixture-signed-delivery-token" };
    assert.equal(deliveryQuoteMatches({ destinationCountry: "NG", address, shippingAddress: null }, expected), true);
    assert.equal(deliveryQuoteMatches({ destinationCountry: "NG", address: "Changed address" }, expected), false);
    globalThis.fetch = async () => new Response(JSON.stringify({ data: { quoteToken: "fixture-signed-delivery-token", feeKobo: 0.5, cartSubtotalKobo: 250000 } }));
    await assert.rejects(client.createDomesticDeliveryQuote({ items: [], address }), JusticeSureRequestError);
  } finally { globalThis.fetch = original; }
});
