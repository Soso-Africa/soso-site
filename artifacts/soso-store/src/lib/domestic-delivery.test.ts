import assert from "node:assert/strict";
import test from "node:test";
import { deliveryAddressFailureMessage, deliveryFromForm } from "./domestic-delivery";

test("a delivery lookup rejection gives actionable guidance without exposing arbitrary upstream errors", () => {
  const message = deliveryAddressFailureMessage("delivery_address_not_found");
  assert.match(message!, /delivery address/);
  assert.match(message!, /address may still be correct/);
  assert.match(message!, /No house number or postcode is required/);
  assert.match(message!, /Payment has not started/);
  assert.equal(deliveryAddressFailureMessage("DELIVERY_ADDRESS_NOT_FOUND"), message);
  assert.equal(deliveryAddressFailureMessage("payment_failed"), null);
  assert.equal(deliveryAddressFailureMessage("private internal error"), null);
});

test("checkout constructs a Nigeria-only address using contact details and never invents a postal code or shipping price", () => {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    address: " 1 Example Road ", addressLine2: "Apartment 2", city: "Ikeja",
    region: "Lagos", name: "Ada Example", phone: "+2348000000000", deliveryNote: "Call on arrival",
    country: "GB",
  })) form.set(key, value);
  const delivery = deliveryFromForm(form);
  assert.equal(delivery.destinationCountry, "NG");
  assert.equal(delivery.shippingAddress.country, "NG");
  assert.equal(delivery.address, "1 Example Road, Apartment 2, Ikeja, Lagos, Nigeria");
  assert.deepEqual(delivery.shippingAddress.addressLines, ["1 Example Road", "Apartment 2"]);
  assert.equal(delivery.shippingAddress.recipientName, "Ada Example");
  assert.equal(delivery.shippingAddress.postalCode, "");
  assert.equal(delivery.shippingAddress.deliveryInstructions, "Call on arrival");
  assert.equal("shippingMinor" in delivery, false);
});

test("confirmed map authority stays bound to the entered address and does not merge postcode into the city", () => {
  const form = new FormData();
  for (const [k, v] of Object.entries({ address: "37 Agadez Cres", addressLine2: "Wuse 2", city: "Abuja",
    region: "Federal Capital Territory", postalCode: "904101", name: "Example", phone: "08000000000" })) form.set(k, v);
  const confirmation = { address: deliveryFromForm(form).address,
    point: { lat: 9.07110967348681, lng: 7.471527223429963 },
    confirmationToken: "synthetic-private-confirmation-token", expiresAt: new Date(Date.now() + 600000).toISOString() };
  const result = deliveryFromForm(form, confirmation);
  assert.equal(result.destinationVerification, "customer_confirmed_ng");
  assert.deepEqual(result.destinationPoint, confirmation.point);
  assert.equal(result.shippingAddress.postalCode, "904101");
  assert.equal(result.shippingAddress.city, "Abuja");
  assert.equal(result.address, "37 Agadez Cres, Wuse 2, Abuja, Federal Capital Territory, Nigeria");
  assert.throws(() => deliveryFromForm(form, { ...confirmation, expiresAt: "2000-01-01" }), /Confirm/);
  form.set("city", "Lagos");
  assert.throws(() => deliveryFromForm(form, confirmation), /Confirm/);
});

test("a landmark-only Nigerian address needs neither a house number nor a postcode", () => {
  const form = new FormData();
  for (const [k, v] of Object.entries({ address: "Opposite the market, by the church", city: "Agbor",
    region: "Delta", name: "Example", phone: "08000000000" })) form.set(k, v);
  const result = deliveryFromForm(form);
  assert.equal(result.shippingAddress.postalCode, "");
  assert.deepEqual(result.shippingAddress.addressLines, ["Opposite the market, by the church"]);
  assert.match(result.address, /Agbor, Delta, Nigeria$/);
});
