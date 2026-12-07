import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import type { Request, Response } from "express";
import { checkoutTiming } from "./checkout-timing";

test("checkout timings retain parallel stages and log only durations and outcome", async () => {
  const response = new EventEmitter() as EventEmitter & { headersSent: boolean; statusCode: number; setHeader: (key: string, value: string) => void };
  const headers: Record<string, string> = {};
  response.headersSent = false;
  response.statusCode = 201;
  response.setHeader = (key, value) => { headers[key] = value; };
  const logs: unknown[] = [];
  const timed = checkoutTiming({ log: { info: (fields: unknown) => logs.push(fields) } } as unknown as Request, response as unknown as Response, "quote");
  assert.deepEqual(await Promise.all([
    timed("catalogue", async () => "valid"),
    timed("currencies", async () => "NGN"),
  ]), ["valid", "NGN"]);
  await assert.rejects(timed("quote_verify", async () => { throw new Error("sensitive provider body"); }));
  assert.match(headers["Server-Timing"], /catalogue;dur=\d+/);
  assert.match(headers["Server-Timing"], /currencies;dur=\d+/);
  assert.match(headers["Server-Timing"], /quote_verify;dur=\d+/);
  response.emit("finish");
  assert.equal(logs.length, 1);
  const fields = logs[0] as Record<string, unknown>;
  assert.equal(fields.checkoutAction, "quote");
  assert.equal(fields.statusCode, 201);
  assert.doesNotMatch(JSON.stringify(logs), /sensitive|provider body/);
});
