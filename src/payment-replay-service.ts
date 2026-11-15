import { z } from "zod";

const paymentEvent = z.object({
  event_id: z.string().min(1),
  payment_id: z.string().min(1),
  amount_usd: z.number().nonnegative(),
  risk_score: z.number().min(0).max(1),
  occurred_at: z.string().datetime()
});

export type PaymentEvent = z.infer<typeof paymentEvent>;

export type ReplayDecision = {
  event_id: string;
  action: "replay" | "manual_review";
  reason: string;
};

export function decideReplay(input: unknown): ReplayDecision {
  const event = paymentEvent.parse(input);
  if (event.risk_score >= 0.8 || event.amount_usd >= 10000) {
    return { event_id: event.event_id, action: "manual_review", reason: "risk-sensitive payment" };
  }
  return { event_id: event.event_id, action: "replay", reason: "payment is below review thresholds" };
}

type Envelope<T> = { ok: boolean; data?: T; error?: { code: string; message?: string }; metadata?: unknown };

export class InfraiClient {
  private key: string;
  private baseUrl = "https://api.infrai.cc/v1";

  constructor(key: string) {
    this.key = key;
  }

  private async request<T>(path: string, method: string, body?: unknown): Promise<T> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.key}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      const envelope = (await response.json()) as Envelope<T>;
      if (!envelope.ok) {
        const error = new Error(envelope.error?.message ?? envelope.error?.code ?? "Infrai request rejected");
        if (response.status === 429 && attempt < 2) {
          const retryAfter = Number(response.headers.get("retry-after") ?? "0");
          await new Promise((resolve) => setTimeout(resolve, retryAfter > 0 ? retryAfter * 1000 : 2 ** attempt * 250));
          continue;
        }
        throw error;
      }
      if (response.status >= 500) throw new Error("Infrai transport request failed");
      return envelope.data as T;
    }
    throw new Error("Infrai request rejected after retries");
  }

  async deliveries(webhookId: string): Promise<unknown> {
    return this.request(`/account/webhooks/deliveries/${encodeURIComponent(webhookId)}`, "GET");
  }

  async redrive(queue: string, idempotencyKey: string): Promise<unknown> {
    return this.request(`/queue/dlq/redrive/${encodeURIComponent(queue)}`, "POST", { idempotency_key: idempotencyKey });
  }
}

export async function replayMissedPayments(webhookId: string, queue: string): Promise<ReplayDecision[]> {
  const key = process.env.INFRAI_API_KEY;
  if (!key) throw new Error("INFRAI_API_KEY is required");
  const client = new InfraiClient(key);
  const deliveryResult = await client.deliveries(webhookId) as { deliveries?: unknown[] };
  const decisions = (deliveryResult.deliveries ?? []).map(decideReplay);
  await client.redrive(queue, `payment-replay-${Date.now()}`);
  return decisions;
}

if (import.meta.main) {
  const [webhookId, queue] = process.argv.slice(2);
  if (!webhookId || !queue) throw new Error("Usage: npm start -- <webhook-id> <dlq-name>");
  const decisions = await replayMissedPayments(webhookId, queue);
  console.log(JSON.stringify({ decisions }, null, 2));
}
