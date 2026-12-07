import React from "react";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DomesticDeliveryFields } from "./DomesticDeliveryFields";
import { QuoteReview } from "./QuoteReview";

test("delivery form exposes Nigerian state, city and street fields without offering international shipping", () => {
  const html = renderToStaticMarkup(<DomesticDeliveryFields />);
  for (const name of ["address", "region", "city"]) assert.match(html, new RegExp(`name="${name}"`));
  assert.match(html, /Federal Capital Territory/);
  assert.match(html, /Nigeria only/);
  assert.equal((html.match(/<option value="[^"]+"/g) ?? []).length, 37);
  assert.doesNotMatch(html, /readOnly=""[^>]*value="Nigeria"/);
  assert.match(html, /<details(?![^>]*\sopen)[^>]*>[\s\S]*name="addressLine2"[\s\S]*Postal code \(if known\)[\s\S]*name="postalCode"[\s\S]*<\/details>/);
  assert.doesNotMatch(html, /United Kingdom|United States/);
});

test("map lookup help is accessible without declaring the shopper's address invalid", () => {
  const html = renderToStaticMarkup(<DomesticDeliveryFields help="The map service could not match this address. Your address may still be correct." />);
  assert.match(html, /<input(?=[^>]*name="address")(?=[^>]*aria-describedby="[^"]+")[^>]*>/);
  assert.match(html, /address may still be correct/);
  assert.match(html, /role="status"/);
  assert.doesNotMatch(html, /aria-invalid="true"|role="alert"/);
  assert.match(html, /nearest landmark/);
  assert.match(html, /No street number or postcode/);
  assert.doesNotMatch(renderToStaticMarkup(<DomesticDeliveryFields />), /aria-invalid="true"/);
});

test("delivery review shows the authoritative charge and address without calling it collection", () => {
  const html = renderToStaticMarkup(<QuoteReview formattedTotal="₦258,499.00" currency="NGN" chargeCurrency="NGN"
    expiresAt="2026-10-05T18:00:00Z" shippingCost="₦7,500.00" deliveryAddress="1 Example Road, Ikeja, Lagos, Nigeria" />);
  assert.match(html, /Order total/);
  assert.match(html, /₦258,499.00/);
  assert.match(html, /Delivery charge/);
  assert.match(html, /₦7,500.00/);
  assert.match(html, /Delivery within Nigeria/);
  assert.match(html, /Ikeja, Lagos, Nigeria/);
  assert.doesNotMatch(html, />Collection</);
});
