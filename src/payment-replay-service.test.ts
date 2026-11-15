import assert from "node:assert/strict";
import test from "node:test";
import { decideReplay } from "./payment-replay-service.ts";

test("holds a high-risk payment for review instead of replaying it", () => {
  const result = decideReplay({
    event_id: "evt_risk_1",
    payment_id: "pay_1",
    amount_usd: 12500,
    risk_score: 0.21,
    occurred_at: "2026-01-02T03:04:05.000Z"
  });
  assert.deepEqual(result, { event_id: "evt_risk_1", action: "manual_review", reason: "risk-sensitive payment" });
});
