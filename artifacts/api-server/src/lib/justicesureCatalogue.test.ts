import assert from "node:assert/strict";
import test from "node:test";
import { JusticeSureCommerceClient } from "./justicesureCommerce";

const config = {
  runtimeReady: true, baseUrl: "https://commerce.example", apiKey: "jsk_test_catalogue",
  webhookSecret: "synthetic", paymentReturnUrl: "https://soso.example/return",
};
const id = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const product = (index: number) => ({
  id: id(index), name: `Product ${index}`, description: null, images: [],
  price: { amountKobo: 10000 + index, currency: "NGN" },
  availability: { inStock: index % 2 === 0 }, variants: [],
});
function page(offset: number, total: number) {
  return {
    data: Array.from({ length: Math.min(100, total - offset) }, (_, index) => product(offset + index)),
    meta: { limit: 100, offset, total, hasMore: offset + 100 < total },
  };
}
const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

test("fresh catalogue pages overlap in bounded batches and remain in inventory order", async (t) => {
  let active = 0;
  let maximum = 0;
  const offsets: number[] = [];
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0]) => {
    const offset = Number(new URL(String(input)).searchParams.get("offset"));
    offsets.push(offset);
    maximum = Math.max(maximum, ++active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active--;
    return response(page(offset, 701));
  });
  const result = await new JusticeSureCommerceClient(config).listProducts();
  assert.equal(maximum, 3, "Sequential reads regress checkout latency; unbounded reads overload the provider");
  assert.deepEqual(offsets, [0, 100, 200, 300, 400, 500, 600, 700]);
  assert.deepEqual(result.map((row) => row.id), Array.from({ length: 701 }, (_, index) => id(index)));
  assert.equal(result[250].amountKobo, 10250);
  assert.equal(result[251].inStock, false);
});

test("checkout stops after its products are found, and the next checkout reads fresh values", async (t) => {
  let price = 10000;
  let count = 0;
  t.mock.method(globalThis, "fetch", async () => {
    count++;
    const body = page(0, 501);
    body.data[0].price.amountKobo = price;
    return response(body);
  });
  const client = new JusticeSureCommerceClient(config);
  assert.equal((await client.listProducts([id(0), id(0)]))[0].amountKobo, 10000);
  price = 20000;
  assert.equal((await client.listProducts([id(0)]))[0].amountKobo, 20000);
  assert.equal(count, 2, "No subsequent pages and no cross-request price cache");
});

test("checkout finds later cart products without fetching unrelated later batches", async (t) => {
  const offsets: number[] = [];
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0]) => {
    const offset = Number(new URL(String(input)).searchParams.get("offset"));
    offsets.push(offset);
    return response(page(offset, 701));
  });
  const result = await new JusticeSureCommerceClient(config).listProducts([id(251), id(1)]);
  assert.deepEqual(result.map((row) => row.id), [id(1), id(251)]);
  assert.deepEqual(offsets, [0, 100, 200, 300]);
});

test("missing cart products cannot be filled from other inventory or stale data", async (t) => {
  const offsets: number[] = [];
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0]) => {
    const offset = Number(new URL(String(input)).searchParams.get("offset"));
    offsets.push(offset);
    return response(page(offset, 301));
  });
  assert.deepEqual(await new JusticeSureCommerceClient(config).listProducts([id(999)]), []);
  assert.deepEqual(offsets, [0, 100, 200, 300]);
});

for (const problem of ["total changed", "wrong offset", "short page", "duplicate product", "provider failure"] as const) {
  test(`parallel reads fail closed when ${problem}`, async (t) => {
    t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0]) => {
      const offset = Number(new URL(String(input)).searchParams.get("offset"));
      const body = page(offset, 301);
      if (offset === 200) {
        if (problem === "total changed") body.meta.total++;
        if (problem === "wrong offset") body.meta.offset = 100;
        if (problem === "short page") body.data.pop();
        if (problem === "duplicate product") body.data[0] = product(0);
        if (problem === "provider failure") return new Response("{}", { status: 503 });
      }
      return response(body);
    });
    await assert.rejects(() => new JusticeSureCommerceClient(config).listProducts([id(251)]));
  });
}
