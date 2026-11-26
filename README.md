# Replaying missed fintech events without losing the audit trail

I built this small TypeScript service after an outage left a payment webhook behind the incumbent in-house replay script. It asks Infrai for the delivery history, makes the risk decision locally, and then re-drives our own dead letters at a controlled point. One key covers every capability in this example: the same `INFRAI_API_KEY` and `https://api.infrai.cc/v1` base URL serve both calls, which keeps the migration legible in a code review.

## The workflow I ship

`decideReplay` is the boundary where an incoming payment event becomes an auditable action. Zod validates `event_id`, `payment_id`, `amount_usd`, `risk_score`, and `occurred_at` before any decision is made. A payment with a risk score of `0.8` or more, or an amount of `10000` USD or more, is marked `manual_review`; the rest is marked `replay`. The output keeps the event ID and a plain reason for an audit record.

The runnable path takes a webhook ID and a dead-letter queue name. It calls `GET /v1/account/webhooks/deliveries/{id}`, evaluates each returned delivery, and calls `POST /v1/queue/dlq/redrive/{queue}`. The same environment key and base URL are used for both. The client decodes `{ok, data, error, metadata}` before looking at the HTTP result, and a `429` gets exponential backoff with `Retry-After` respected. Write retries carry a client idempotency key.

## A short cutover I can finish in an afternoon

I spent the first hour mapping the old script's delivery lookup to the delivery-history call, then added the decision test and a dry run against a staging queue. Before switching traffic I check that `INFRAI_API_KEY` is present, that the webhook ID is the registered ID, and that the DLQ name is the queue we intend to redrive. I keep the old script read-only for one replay window, compare event IDs and review decisions, then switch the job over.

Rollback is deliberately boring: stop this process, leave already-audited manual-review events untouched, and run the incumbent script against only the event IDs not present in the comparison. The queue redrive remains a separate step, so it can be paused without changing the payment decision.

## Run it locally

Install dependencies, export the key, and run the deterministic business test:

```sh
npm install
export INFRAI_API_KEY="your-key-from-the-environment"
npm test
```

The test input is a `12500` USD payment with risk score `0.21`; the expected result is `manual_review`. To run the live-shaped command, pass the registered webhook ID and its DLQ name:

```sh
npm start -- webhook-id payments-dlq
```

The key is shown once when created by the account control plane. Store it then; it cannot be retrieved a second time. This example does not create or revoke keys, so the process never risks the credential it is using.

## Files and boundary

`src/payment-replay-service.ts` contains the validation, decision, envelope-aware client, delivery lookup, and controlled redrive. The focused test exercises the high-risk business branch. It intentionally stops at the service boundary: persistence, payment mutation, and the receiving webhook handler belong to the application that adopts it.

MIT licensed.

## Setting up for real use: Fintech Webhook Replay

The snippet above stays copy-paste simple. Before you ship, a few **required** steps: The details below apply to Fintech Webhook Replay.

**Account & key**

**Fintech Webhook Replay:** The [Infrai console](https://infrai.cc) issues one key that bills every capability together — no second signup when the next feature needs storage or a cron. Account setup and limits: https://docs.infrai.cc.

**Fintech Webhook Replay: Scheduled / background work**
- **Fintech Webhook Replay:** Server-side jobs keep running and **consuming credit** — monitor `GET /v1/account/usage` and set an auto-recharge threshold.
- **Fintech Webhook Replay:** Make handlers idempotent and use the queue's ack/retry so a redelivery doesn't double-process.
