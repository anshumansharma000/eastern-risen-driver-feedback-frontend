import assert from "node:assert/strict";
import test from "node:test";
import { durationBucket, recordUxEvent } from "../lib/ux-metrics.ts";

test("UX measurement is opt-in and only sends a coarse duration and event name", async t => {
  const prior = process.env.NEXT_PUBLIC_UX_METRICS_ENABLED;
  t.after(() => {
    if (prior === undefined) delete process.env.NEXT_PUBLIC_UX_METRICS_ENABLED;
    else process.env.NEXT_PUBLIC_UX_METRICS_ENABLED = prior;
  });
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  delete process.env.NEXT_PUBLIC_UX_METRICS_ENABLED;
  recordUxEvent("feedback_submitted", 13200);
  assert.equal(fetch.mock.callCount(), 0);
  process.env.NEXT_PUBLIC_UX_METRICS_ENABLED = "true";
  recordUxEvent("feedback_submitted", 13200);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.ok(url.endsWith("/api/v1/ux-metrics"));
  assert.equal(options.credentials, "omit");
  assert.equal(options.referrerPolicy, "no-referrer");
  assert.deepEqual(JSON.parse(options.body), { event: "feedback_submitted", durationBucket: "10_29s" });
  assert.deepEqual([0,10000,30000,60000,180000,360000].map(durationBucket),
    ["under_10s","10_29s","30_59s","1_2m","3_5m","over_5m"]);
  fetch.mock.mockImplementationOnce(async () => { throw new Error("Offline"); });
  recordUxEvent("feedback_saved");
  await new Promise(resolve => setImmediate(resolve));
});
