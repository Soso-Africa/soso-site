import React from "react";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DeliveryLocationPicker } from "./DeliveryLocationPicker";

test("normal checkout uses the entered address without duplicate input or an inline map", () => {
  const client = new QueryClient();
  const html = renderToStaticMarkup(<QueryClientProvider client={client}>
    <DeliveryLocationPicker address="Example Close, Meadow Estate, Lagos, Nigeria" city="Lagos" region="Lagos"
      onChange={() => {}} onNeedHelp={() => {}} />
  </QueryClientProvider>);
  assert.match(html, /At this address\? Use my location/);
  assert.match(html, /Address help/);
  assert.doesNotMatch(html, /<input|Latitude|Longitude|Enter coordinates|Nudge pin|map-delivery-pin|input-location-search/);
  assert.doesNotMatch(html, /data-testid="dialog-delivery-location"/);
  assert.ok(html.length < 5000, "closed location helper should not inflate the form");
  client.clear();
});

test("location helper stays out of the form until the basic delivery address is entered", () => {
  const client = new QueryClient();
  const html = renderToStaticMarkup(<QueryClientProvider client={client}>
    <DeliveryLocationPicker address="" city="" region="" onChange={() => {}} />
  </QueryClientProvider>);
  assert.equal(html, "");
  client.clear();
});
