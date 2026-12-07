import assert from "node:assert/strict";
import test from "node:test";
import type { DeliveryDestinationCandidate } from "@workspace/api-client-react";
import { classifyDeliveryPlace, deliverySearchQueries, findRelevantDeliveryPlaces } from "./delivery-location-search";

const context = { query: "8 Example Person Close, Meadow Estate, Gbagada, Lagos, Lagos, Nigeria", city: "Lagos", region: "Lagos" };
const candidate = (label: string, extra: Partial<DeliveryDestinationCandidate> = {}): DeliveryDestinationCandidate =>
  ({ label, city: "Lagos", region: "Lagos", lat: 6.6, lng: 3.4, precision: "address",
    candidateToken: "synthetic-candidate-for-tests-only", ...extra });

test("free search tries full address, street, then estate/locality, without duplicating city/state or searching a city alone", () => {
  assert.deepEqual(deliverySearchQueries(context), [
    "8 Example Person Close, Meadow Estate, Gbagada, Lagos, Nigeria",
    "Example Person Close, Lagos, Nigeria",
    "Meadow Estate, Gbagada, Lagos, Nigeria",
  ]);
  assert.ok(deliverySearchQueries(context).every(q => q !== "Lagos, Nigeria"));
});

test("long address searches retain city/state within the request budget, while city-only input does not generate a city-centre fallback", () => {
  const queries = deliverySearchQueries({ ...context, query: `${"Example ".repeat(60)}Close, Meadow Estate, Gbagada, Lagos, Nigeria` });
  assert.ok(queries.every(q => q.length <= 255 && q.endsWith(", Lagos, Nigeria")));
  assert.deepEqual(deliverySearchQueries({ ...context, query: "Lagos, Lagos, Nigeria" }), []);
});

test("city-wide, university, similarly named street and wrong-state results are not address matches", () => {
  for (const label of ["Lagos, Nigeria", "Lagos Island, Lagos, Nigeria", "University of Lagos, Yaba, Lagos, Nigeria",
    "Example Close, Alagbado, Lagos, Nigeria", "Other Person Close, Lagos, Nigeria", "Gbagada Hospital, Lagos, Nigeria"]) {
    assert.equal(classifyDeliveryPlace(candidate(label), context), null, label);
  }
  assert.equal(classifyDeliveryPlace(candidate("Example Person Close, Abuja", { city: "Abuja", region: "FCT" }), context), null);
  assert.equal(classifyDeliveryPlace(candidate("Example Person Close, Lagos Road, Ogun", { region: "Ogun" }), context), null);
  assert.equal(classifyDeliveryPlace(candidate("Example Person Close, Epe, Lagos", { city: "Epe" }),
    { ...context, city: "Ikeja" }), null);
});

test("estate plus neighbourhood is an area match, never an independently located street", () => {
  assert.equal(classifyDeliveryPlace(candidate("Meadow Estate, Gbagada, Lagos"), context), "area");
  assert.equal(classifyDeliveryPlace(candidate("Meadow Estate, Badagry, Lagos"), context), null);
  assert.equal(classifyDeliveryPlace(candidate("8 Example Person Close, Lagos"), context), "street");
});

test("small estate spelling differences are accepted without matching different multi-name streets", () => {
  const c = { ...context, query: "8 Example Person Close, Millenium Estate, Gbagada, Lagos, Nigeria" };
  assert.equal(classifyDeliveryPlace(candidate("Millennium Estates, Gbagada, Lagos"), c), "area");
  assert.equal(classifyDeliveryPlace(candidate("Example Close, Lagos"), c), null);
});

test("bounded retries find a relevant estate after generic and unrelated street results, without changing the address", async () => {
  const queries: string[] = [];
  const result = await findRelevantDeliveryPlaces(context, async query => {
    queries.push(query);
    return { candidates: [candidate(queries.length === 3 ? "Meadow Estate, Gbagada, Lagos" : "University of Lagos")],
      attribution: "OpenStreetMap", broadened: queries.length === 1 };
  });
  assert.equal(queries.length, 3);
  assert.deepEqual(result.candidates.map(c => c.matchKind), ["area"]);
  assert.equal(context.query, "8 Example Person Close, Meadow Estate, Gbagada, Lagos, Lagos, Nigeria");
});

test("a real street match stops further provider calls", async () => {
  let calls = 0;
  const result = await findRelevantDeliveryPlaces(context, async () => {
    calls++;
    return { candidates: [candidate("Example Person Close, Gbagada, Lagos")], attribution: "OpenStreetMap" };
  });
  assert.equal(calls, 1);
  assert.equal(result.candidates[0].matchKind, "street");
});

test("outages and expired requests never trigger more lookup calls", async () => {
  let calls = 0;
  await assert.rejects(findRelevantDeliveryPlaces(context, async () => { calls++; throw new Error("outage"); }), /outage/);
  assert.equal(calls, 1);
  let active = true;
  const result = await findRelevantDeliveryPlaces(context, async () => {
    calls++; active = false; return { candidates: [], attribution: "OpenStreetMap" };
  }, () => active);
  assert.equal(calls, 2);
  assert.deepEqual(result.candidates, []);
});
