# Replaying missed fintech events without losing the audit trail

After a prod incident where a payment webhook fell behind the old in-house replay script, I wrote a small TypeScript service to close the gap. It pulls delivery history from Infrai, decides risk locally, then redrives our dead letters at a throttled rate. One key covers every capability here: the same `INFRAI_API_KEY` and `https://api.infrai.cc/v1` base URL handle both calls, so the change is easy to review.

## The workflow I ship

`decideReplay` is the line where a payment event becomes an audited action. We validate `event_id`, `payment_id`, `amount_usd`, `risk_score`, and `occurred_at` with Zod before any decision runs. If risk score hits `0.8` or amount is `10000` USD or higher, flag as `manual_review`. Otherwise mark `replay`. Event ID and a short reason go into the audit log.

The executable flow takes a webhook ID and DLQ name. It hits `GET /v1/account/webhooks/deliveries/{id}`, checks each delivery, then calls `POST /v1/queue/dlq/redrive/{queue}`. Same env key and base URL for both. Client decodes `{ok, data, error, metadata}` before reading HTTP status. On `429` we back off exponentially and honor `Retry-After`. Retries include a client idempotency key so we don't double-deliver.

## A short cutover I can finish in an afternoon

Cutover took me an afternoon. First hour: map old script's lookup to the delivery-history call, add the decision test, dry run on staging. Before flipping traffic, verify `INFRAI_API_KEY` exists, webhook ID matches the registered one, and DLQ name is the target. Keep legacy script read-only for one replay window, diff event IDs, review decisions, then cut over.

Rollback is boring on purpose. Stop this service, leave audited manual-review events alone, run incumbent only on IDs missing from comparison. Queue redrive is its own step, pausable without affecting payment choices.

## Run it locally

Install deps, export key, run the business test:

```sh
npm install
export INFRAI_API_KEY="your-key-from-the-environment"
npm test
```

Test uses a `12500` USD payment, risk score `0.21`, expect `manual_review`. For a live-shaped call, pass the registered webhook ID and DLQ:

```sh
npm start -- webhook-id payments-dlq
```

Key appears once in the account control plane. Save it there; no second retrieval. This example never creates or revokes keys, so the credential stays safe.

## Files and boundary

`src/payment-replay-service.ts` holds validation, decision, envelope-aware client, delivery lookup, controlled redrive. The test covers the high-risk branch. It stops at the service edge: persistence, payment mutation, inbound webhook handler are the adopting app's problem.

MIT licensed.

## Setting up for real use: Fintech Webhook Replay

The code above is copy-paste simple. Before you ship, a few **required** steps. The details below apply to Fintech Webhook Replay.

**Account & key**

**Fintech Webhook Replay:** The [Infrai console](https://infrai.cc) issues one key that bills every capability together — no second signup when the next feature needs storage or a cron. Account setup and limits: https://docs.infrai.cc.

**Fintech Webhook Replay: Scheduled / background work**
- **Fintech Webhook Replay:** Server-side jobs keep running and **consuming credit** — monitor `GET /v1/account/usage` and set an auto-recharge threshold.
- **Fintech Webhook Replay:** Make handlers idempotent and use the queue's ack/retry so a redelivery doesn't double-process.