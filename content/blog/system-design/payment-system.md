---
title: System Design: A Stripe-like Payment System
summary: Designing a payment platform where merchants create payments, charge cards through the card networks and get told what happened. The hard part is not throughput, it's never charging anyone twice and always knowing where the money is.
tags: System Design, Payments, Idempotency, Distributed Systems, Kafka
date: Nov 27, 2026
order: 3
---

Most system design problems are about scale: more posts, more reads, more users. A payment system is different. The traffic is modest compared to a social feed, but every bug costs someone real money. Charge a customer twice and you get a chargeback and an angry email. Lose track of a payment and the merchant ships goods they were never paid for.

So this one is about correctness under failure. Networks time out, processes crash halfway through, the card network answers late or never. The design has to give a clear answer for every one of those cases.

We're designing something like Stripe: merchants integrate with an API, their customers enter a card, we charge it through the card networks, and we tell the merchant what happened. I'll follow Hello Interview's [delivery framework](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery): requirements, entities and API, a high-level design that grows one requirement at a time, then deep dives.

# Understanding the Problem

## Functional Requirements

Core requirements:

1. Merchants should be able to create a payment (an amount, a currency, a description) and get back an id.
2. Users should be able to pay that payment with a card, and the system should charge the card through the card network.
3. Merchants should be able to check the status of a payment at any time.
4. Merchants should be notified (webhooks) when a payment succeeds, fails or changes state.

Below the line (out of scope):

- Refunds, disputes and chargebacks (I'll mention where they plug in).
- Payouts to the merchant's bank account.
- Subscriptions, invoices, multi-currency conversion.
- Fraud scoring beyond a hook in the flow.

## Non-Functional Requirements

1. **Correctness over availability for money movement.** A payment must never be charged twice, and its final state must never be lost. If I have to choose, I'd rather return an error than guess. Reads of payment status can be served slightly stale, but the write path is strongly consistent.
2. **Durability and auditability.** Every state change and every cent is recorded permanently. Finance teams and regulators need to reconstruct what happened years later.
3. **Security.** Card numbers are handled under PCI DSS. Raw card data should live in as few places as possible.
4. **Scale.** Let's say 10,000 payment attempts per second at peak (big shopping days), a few hundred million per day on average. That's a lot for a single Postgres box on writes, but easy to shard by merchant or payment id.
5. **Latency.** Our own overhead should be under ~200 ms. The card network round trip dominates and can take a second or two, which we don't control.
6. **Availability.** 99.99% for the API. When we're down, merchants can't take money.

Out of scope: multi-region active-active writes (I'd do single-writer per shard with regional failover), and the internals of the card networks themselves.

# The Set Up

## Core Entities

- **Merchant**: the business using us. Has API keys and a webhook URL.
- **Payment** (Stripe calls it a PaymentIntent): amount, currency, status, merchant, the idempotency key it was created with.
- **PaymentMethod**: a token that stands for a card. Never the raw card number.
- **Attempt**: one try at charging the card with the processor. A payment can have several (a decline, then a retry with another card).
- **Event**: a record that something happened (`payment.succeeded`), which drives webhooks.
- **LedgerEntry**: a debit or credit on an account, for the books.

## API

```text
POST /v1/payments
  headers: Idempotency-Key: <uuid>
  body: { amount: 4999, currency: "usd", description }
  -> { id: "pay_123", status: "requires_payment_method", client_secret }

POST /v1/payment_methods            (called from the customer's browser)
  body: { card number, expiry, cvc }
  -> { id: "pm_abc" }

POST /v1/payments/{id}/confirm
  headers: Idempotency-Key: <uuid>
  body: { payment_method: "pm_abc" }
  -> { id, status: "processing" | "succeeded" | "failed" }

GET  /v1/payments/{id}
  -> { id, amount, currency, status, last_error }

Merchant-side webhook (we call them):
POST https://merchant.example/webhooks
  body: { event_id, type: "payment.succeeded", data: { payment } }
```

The merchant id comes from the secret API key, never from the body, so one merchant can't read or create payments for another. Amounts are integers in the smallest currency unit (cents). Floats and money don't mix.

The `Idempotency-Key` header on every write is not decoration. It's the core of the first deep dive, and I'd put it in the API from the start so the interviewer sees I'm thinking about retries before they ask.

# High-Level Design

## 1) Merchants can create a payment

The simplest piece. The merchant's server calls us with its secret key. An API gateway handles authentication, TLS and per-merchant rate limits, and forwards to a stateless Payment Service. The service inserts a row into Postgres with status `requires_payment_method` and returns the id.

![Merchant creates a payment through the gateway into Postgres](/blog/diagrams/payment-system-create.svg)

Why Postgres: we need transactions and strong consistency on a small, hot row (the payment), and we'll want to update a payment and write an event in the same transaction later. A relational database gives that for free. At our write rate we'll shard it, and payment id or merchant id is a natural shard key because almost every query is "this payment" or "this merchant's payments".

The payment row is the heart of the system. Its status is a small state machine:

```text
requires_payment_method -> processing -> succeeded
                                      -> failed -> (new attempt) -> processing
                                      -> unknown -> succeeded | failed   (resolved later)
```

Every transition is an `UPDATE ... WHERE id = ? AND status = :expected`. If the row has already moved, the update touches zero rows and we know someone else got there first. That one condition prevents a lot of races.

## 2) Users can pay with a card, and we charge it

Now the card. The first decision I'd make, before drawing anything else: the merchant's servers and our main Payment Service should never see a raw card number.

The customer types the card into a form we host (an iframe or our JavaScript SDK on the merchant's page). The browser sends the card straight to a **Card Vault** service, which encrypts it with keys held in an HSM or a cloud KMS, stores it, and returns a token like `pm_abc`. The browser hands that token to the merchant, and the merchant calls `confirm` with it.

![Card data goes to the vault in the PCI zone; everything else only sees a token](/blog/diagrams/payment-system-charge.svg)

On confirm, the Payment Service moves the payment to `processing`, writes an Attempt row, and calls a **PSP Adapter**. The adapter lives inside the PCI zone: it swaps the token for the real card number, talks to the processor or acquirer (an ISO 8583 message or the processor's REST API), and returns approved or declined. Then the service moves the payment to `succeeded` or `failed`.

Two reasons for the adapter layer. First, it keeps card data in a tiny, locked-down part of the system. Second, real payment companies talk to many processors (different regions, card brands, fallback when one is down), and an adapter per processor keeps that mess out of the core service.

In reality card payments are two steps: **authorization** (the issuer holds the funds) and **capture** (we actually take them, often batched later). I'd mention it and model capture as another state, but keep the diagram simple.

## 3) Merchants can check the status of a payment

`GET /v1/payments/{id}` reads the row. Nothing clever. If read volume gets high (merchants love to poll), I'd serve it from a read replica and accept a few hundred milliseconds of lag, because webhooks are the real notification mechanism. A merchant who needs the exact current state right after confirming already has it in the confirm response.

## 4) Merchants get webhooks when things change

Here's the first place where it's easy to be subtly wrong. The naive version: after updating the payment row, the service calls the merchant's webhook URL.

The trap: the database commit and the HTTP call are two separate things. If the process crashes between them, the payment succeeded but the merchant never hears about it. If we call the webhook first and then the commit fails, we told the merchant about a success that isn't recorded. And a slow merchant endpoint now slows down our payment path.

So the payment update and the event are written in **one database transaction**: update `payments`, insert a row into an `outbox` table. Then a **CDC** process (Debezium reading the Postgres WAL) publishes outbox rows to Kafka. A Webhook Dispatcher consumes from Kafka, signs each event, and POSTs it to the merchant, retrying on failure.

![Transactional outbox, CDC into Kafka, then a dispatcher that signs and retries](/blog/diagrams/payment-system-events.svg)

Now either both the state change and the event exist, or neither does. Kafka gives us a durable buffer, so a merchant whose endpoint is down for an hour doesn't lose events, and other consumers (the ledger, analytics, fraud) can read the same stream.

Putting it together:

![Full design: API path, PCI zone, outbox and CDC, webhooks, ledger and reconciliation](/blog/diagrams/payment-system-full.svg)

# Potential Deep Dives

## How do we avoid double-charging when a request is retried?

The merchant calls `confirm`, the network drops the response, and the merchant's HTTP client retries. Or the customer double-clicks Pay. Without care, we charge the card twice.

**Bad solution: tell merchants not to retry.** Networks fail, and a merchant who never retries loses real sales on timeouts. Retries are correct behaviour; we have to make them safe.

**Good solution: dedupe on payment status.** Since `confirm` uses `UPDATE ... WHERE status = 'requires_payment_method'`, a second confirm on the same payment finds it already `processing` and doesn't send a second charge. This covers retries of confirm on the same payment. It does not cover `POST /v1/payments` being retried: that creates two payments, and the merchant might confirm both.

**Great solution: idempotency keys on every write.** The merchant generates a unique key per logical operation (say, per order) and sends it in a header. We store it in a table with a unique constraint on `(merchant_id, idempotency_key)`, along with a hash of the request body and, once done, the response:

```sql
CREATE TABLE idempotency_keys (
  merchant_id     bigint      NOT NULL,
  key             text        NOT NULL,
  request_hash    bytea       NOT NULL,
  status          text        NOT NULL,   -- in_progress | completed
  response_code   int,
  response_body   jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, key)
);
```

The flow:

1. Try to insert the key as `in_progress`. If the insert succeeds, this is the first request: do the work.
2. If the key already exists and is `completed`, return the stored response. The client gets exactly what the first call returned.
3. If it exists and is `in_progress`, another request is working on it right now: return a 409 and let the client retry later.
4. If the body hash differs, it's a client bug (same key, different request): return a 422.

The important detail is that the key lives in the **same Postgres shard and transaction** as the payment it creates, so "key recorded" and "payment created" can't disagree. A Redis-only cache of keys is tempting for speed, but if Redis loses a key during a failover we're back to double charges. Keys can expire after 24 hours or so, which is longer than any reasonable retry window.

Idempotency on our side isn't enough on its own, though. We also send our own idempotency reference (the Attempt id) to the processor, so if our adapter retries its call, the processor dedupes too. Every hop that can retry needs a key.

## What happens when the card network times out?

This is the question I'd most want to get right in an interview, because it's where payments differ from almost every other system.

We send the authorization, and we get no answer within our timeout. Did the issuer approve it? We don't know. The money may or may not be held on the customer's card.

**Bad solution: treat a timeout as a failure.** We mark the payment failed, the merchant shows "payment declined", the customer tries again and gets charged twice (the first one did go through). Or we retry the charge blindly with no idempotency on the processor side. Same result.

**Good solution: mark it unknown and ask.** A timeout is a third outcome, not a failure. We move the payment to `unknown` (shown to the merchant as `processing`) and don't let it proceed. A Reconciler worker picks up `unknown` payments and asks the processor "what happened to attempt X?" using our reference. Most processors support a status lookup or a safe retry with the same reference. If it was approved, we move to `succeeded`; if there's no record, we can safely retry or mark failed. If it stays unknown too long, we send a void or reversal so the hold drops off the customer's card.

**Great solution: also reconcile against settlement files.** Lookups catch most cases, but the source of truth for money is the processor's settlement report: a daily file of everything that actually settled. A batch job loads it (into S3, then a warehouse or a Postgres staging table) and matches every line against our payments and ledger. Anything that exists on one side but not the other, or differs in amount, becomes a ticket for a human or an automatic fix (refund a captured payment we think failed, for example).

![A timeout leaves the payment unknown; the reconciler resolves it by lookup and settlement files](/blog/diagrams/payment-system-reconcile.svg)

The mindset I'd say out loud: our database is our belief about the world, and the processor is the world. Reconciliation is how we keep the two in sync, and we assume they will drift.

## How do we make webhooks reliable without trusting the network?

With the outbox and Kafka in place, events never get lost inside our system. Delivery to the merchant is the remaining problem.

**Bad solution: one POST, fire and forget.** The merchant's server deploys for two minutes and misses a `payment.succeeded`. They never ship the order.

**Good solution: retry with exponential backoff.** The dispatcher treats only a 2xx as success. On anything else (timeout, 500, connection refused) it schedules the next attempt with exponential backoff and jitter: 1 minute, 5, 30, a few hours, up to about three days. Attempts are recorded in a delivery log so merchants can see and replay them in a dashboard. A slow or dead merchant goes into its own retry path so it doesn't block delivery to everyone else (one Kafka partition shouldn't be held hostage by one merchant's endpoint).

**Great solution: retries plus signatures plus idempotent receivers.** Retries mean the merchant will sometimes get the same event twice, so every event carries a stable `event_id` and we tell merchants to dedupe on it. Each request is signed with HMAC-SHA256 over the timestamp and body using a per-merchant secret, sent in a header. The merchant recomputes it and rejects anything that doesn't match or whose timestamp is more than a few minutes old, which stops forged and replayed webhooks. And since order isn't guaranteed (a `succeeded` can arrive before a delayed `processing`), the event includes the full current payment object so the merchant can just apply the latest state. If they're unsure, they can always call `GET /v1/payments/{id}`.

## How do we keep card data safe and our PCI scope small?

**Bad solution: store card numbers in the payments table**, encrypted or not. Now every service, database, backup, log line and engineer with database access is in PCI scope. Audits become enormous and one leaked backup is a disaster.

**Good solution: encrypt card numbers in a separate database** with keys in a KMS. Better, but if the Payment Service still decrypts cards to send them to the processor, it's still in scope, and so is everything it logs.

**Great solution: tokenize at the edge.** The card goes from the customer's browser directly to the Card Vault, which is the only service that can decrypt it, and only the PSP Adapter can ask for detokenization. Both sit in an isolated network segment with strict access, audit logging and envelope encryption (a data key per record, wrapped by a master key in the HSM). Everything else (the merchant, the Payment Service, Kafka, the ledger) only ever sees `pm_abc` and maybe the last four digits. The CVC is never stored at all; it's passed through once for authorization. Most of the system is then out of PCI scope, which is exactly why Stripe-like products exist: merchants avoid handling card data entirely.

## How do we know where every cent went?

A `payments.status` column tells you what happened to one payment. It doesn't tell finance how much money we owe each merchant, how much is in transit from the processor, or how much went to fees.

**Bad solution: compute balances by summing payments.** It works until there are refunds, partial captures, fees, currency conversions and disputes. Then every report is a different query with different bugs, and when a number is wrong there's no trail.

**Great solution: a double-entry ledger.** Every money movement is recorded as a set of entries that sum to zero. A successful $49.99 charge with a $1.75 fee might write: debit `processor_receivable` 4999, credit `merchant_balance` 4824, credit `fee_revenue` 175. Entries are append-only; a mistake is fixed with new reversing entries, never by editing. The Ledger Writer consumes payment events from Kafka and writes entries keyed by event id, so replaying the stream doesn't double-post.

This gives us an invariant we can check constantly: the sum of all entries is zero, and every account's balance is the sum of its entries. If either check fails, something is wrong and we know where to look. The settlement-file reconciliation from earlier then compares the ledger's `processor_receivable` against what the processor actually paid out.

# What Is Expected at Each Level

**Mid-level**: A clean API with integer amounts, a payment table with statuses, the flow from create to confirm to processor and back, and some form of notification. I'd expect them to recognize that retries can double-charge and suggest idempotency keys when prompted, even if the details are rough.

**Senior**: Idempotency keys designed properly (stored transactionally, request hash, in-progress handling), the payment as an explicit state machine with conditional updates, tokenization to shrink PCI scope, and the outbox pattern (or CDC) instead of dual writes for webhooks. They should bring up the timeout case themselves and not treat it as a failure.

**Staff+**: The reconciliation mindset: our database is a belief that must be continuously checked against the processor's settlement data. A double-entry ledger with invariants, multi-processor routing and failover, sharding and regional failover strategy, and the operational side: how merchants replay webhooks, how finance gets correct numbers, how an on-call engineer finds a stuck payment. They should be the one driving the conversation toward these failure modes.

# Credit

This walkthrough follows the structure of [Hello Interview](https://www.hellointerview.com)'s delivery framework and their breakdown of the payment system problem ([read theirs](https://www.hellointerview.com/learn/system-design/problem-breakdowns/payment-system)). Their breakdowns are some of the best interview prep I know, and I'd recommend reading the original alongside this one.

The diagrams were drawn for this post.
