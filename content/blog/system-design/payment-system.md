---
title: System Design: A Stripe-like Payment System
summary: Follow one $49.99 pair of sneakers through a Stripe-like payment system, and see every place it can go wrong: a double click, a dropped connection, a card network that never answers.
tags: System Design, Payments, Idempotency, Distributed Systems, Kafka
date: Feb 6, 2026
order: 3
---

Reyan is buying sneakers. They cost $49.99. Reyan types in the card number, clicks **Pay**, and the button spins.

And spins.

So Reyan clicks it again.

That second click is why payment systems are hard. A news feed that shows a post twice is a little embarrassing. A payment system that charges Reyan twice is a refund, a chargeback (Reyan's bank forcibly pulling the money back from the shop, plus a fee), an angry email, and a merchant who stops trusting you.

Most system design problems are about scale. This one isn't, really. The traffic is modest next to a social feed. This one is about **being right when everything around you fails**: networks drop responses, servers crash halfway through, and the card network sometimes just doesn't answer. For every one of those moments the design needs a clear answer.

So let's build something like Stripe and follow Reyan's $49.99 all the way through it. I'm using Hello Interview's [delivery framework](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery) as the skeleton: requirements first, then a simple design, then the hard parts.

# What Are We Building?

A merchant (the sneaker shop) integrates with our API. Their customer (Reyan) enters a card. We charge it through the card networks and tell the shop what happened. That gives four jobs:

1. The shop can **create a payment**: an amount, a currency, a description. It gets back an id.
2. Reyan can **pay it with a card**, and we charge that card through the card network.
3. The shop can **check the status** of a payment at any time.
4. The shop gets **notified** when a payment succeeds, fails or changes. We do that with **webhooks**: instead of the shop asking us over and over, we call a URL on the shop's server and tell it.

What I'm leaving out: refunds, disputes, payouts to the shop's bank account, subscriptions, currency conversion, and real fraud scoring. They all plug into the same design later.

How well does it need to work? The rules here are stricter than usual:

- **Never charge twice, never lose a payment.** If I have to choose between an error and a guess, I return the error. Anything that moves money is **strongly consistent**: once a write succeeds, every later read sees it, no exceptions. Just checking a payment's status is allowed to be a second or so out of date.
- **Keep everything forever.** Every state change and every cent is recorded, because finance and regulators will ask what happened years from now.
- **Touch card numbers as little as possible.** Visa, Mastercard and the other card brands wrote a security standard called [PCI DSS](https://www.pcisecuritystandards.org/) (Payment Card Industry Data Security Standard). Any company that stores, processes or even just passes along card numbers has to follow it: encryption, network isolation, access logs, yearly audits. Every server, database and log that touches a raw card number is "in scope", which means it gets audited. So the fewer places card numbers go, the cheaper and safer everything is.
- **Scale:** about 10,000 payment attempts per second on a big shopping day. That's too many writes for one Postgres server, but we can split the data across several servers by payment or merchant.
- **Speed:** our own overhead under about 200 ms. The card network round trip takes a second or two and we can't change that.
- **Availability:** 99.99% for the API, which is under an hour of downtime a year. When we're down, nobody can take money.

# The Pieces and the API

Before any boxes and arrows, here are the nouns:

- **Merchant**: the sneaker shop. It has API keys and a webhook URL.
- **Payment**: Reyan's $49.99, with a status. (Stripe calls it a PaymentIntent.)
- **PaymentMethod**: a token that stands in for Reyan's card. Never the card number itself.
- **Attempt**: one try at charging the card. A payment can have several: declined, then retried with another card.
- **Event**: "this payment succeeded". Events drive the webhooks.
- **LedgerEntry**: a debit or credit in the books.

And the API:

```text
POST /v1/payments
  headers: Idempotency-Key: <uuid>
  body: { amount: 4999, currency: "usd", description }
  -> { id: "pay_123", status: "requires_payment_method", client_secret }

POST /v1/payment_methods            (called from Reyan's browser)
  body: { card number, expiry, cvc }
  -> { id: "pm_abc" }

POST /v1/payments/{id}/confirm
  headers: Idempotency-Key: <uuid>
  body: { payment_method: "pm_abc" }
  -> { id, status: "processing" | "succeeded" | "failed" }

GET  /v1/payments/{id}
  -> { id, amount, currency, status, last_error }

Webhook (we call the shop):
POST https://merchant.example/webhooks
  body: { event_id, type: "payment.succeeded", data: { payment } }
```

Three small things that matter a lot:

- The amount is **4999**, not 49.99. Money is an integer number of cents. Floating point and money don't mix: `0.1 + 0.2` is not `0.3`.
- The merchant id comes from the **secret API key**, never from the request body. Otherwise one shop could read another shop's payments.
- That `Idempotency-Key` header looks like decoration. It's actually what saves Reyan from that double click. More on that soon.

# Step 1: The Shop Creates a Payment

Reyan reaches checkout. The shop's server calls us: "I need $49.99."

The request first hits an **API gateway**, the front door for every request. It checks the API key, handles HTTPS encryption so the services behind it don't have to, and enforces rate limits (no shop can flood us with requests). Then it passes the request to the **Payment Service**. That service is stateless: it keeps nothing in memory between requests, so we can run as many copies as we like behind the gateway. That service inserts a row into Postgres with status `requires_payment_method` and returns `pay_123`.

![The shop creates a payment: gateway, Payment Service, one row in Postgres](/blog/diagrams/payment-system-create.svg)

Why Postgres and not some trendy NoSQL store? Because we need **transactions**. A transaction is a group of database writes that either all happen or none happen, even if the server crashes halfway. Very soon we'll want to update a payment and record an event in the same transaction, and a relational database like Postgres gives us that for free.

At 10,000 writes per second we'll **shard** it: split the data across several Postgres servers, each owning a slice (for example, payments whose id hashes to 0-99 go to server 1, and so on). The field we split on is the **shard key**. Payment id or merchant id works well, because almost every question is either "this payment" or "this shop's payments", so a query only has to visit one server.

That row is the heart of the whole system. Its status is a small state machine:

```text
requires_payment_method -> processing -> succeeded
                                      -> failed -> (new attempt) -> processing
                                      -> unknown -> succeeded | failed   (resolved later)
```

Notice `unknown`. Keep it in mind; it comes back later.

A **state machine** just means the payment can only be in one of these statuses, and can only move along the arrows. Every move between states is a conditional update:

```sql
UPDATE payments SET status = 'processing'
WHERE id = 'pay_123' AND status = 'requires_payment_method';
```

It says "move to `processing`, but only if it's still `requires_payment_method`". If another request already moved the row, this updates zero rows and we know we lost the race. That one `AND status = ...` quietly prevents a whole family of bugs.

# Step 2: Reyan Types In the Card

Here's the rule I'd set before drawing anything else: **the shop's servers and our main Payment Service never see Reyan's card number.**

The card form is ours, not the shop's. It's embedded in the shop's page, either as an iframe (a small window showing a page from our domain inside theirs) or through our JavaScript library. When Reyan types in the card, the browser sends it straight to a **Card Vault**, a small service whose only job is storing cards.

The vault encrypts the card and stores it. The encryption keys live in an **HSM** (Hardware Security Module, a tamper-resistant device that holds keys and never lets them out) or a cloud **KMS** (Key Management Service, the same idea rented from AWS or Google). Then it hands back a **token**: `pm_abc`. A token is a random id that points to the card in the vault. On its own it's useless to a thief. The browser gives that token to the shop, and the shop calls `confirm` with it.

![The card goes straight to the vault in the PCI zone; everything else only ever sees a token](/blog/diagrams/payment-system-charge.svg)

Quick vocabulary before the next part. We don't talk to Reyan's bank directly. We go through a **payment processor** (sometimes called a PSP, payment service provider), which forwards the charge over the **card network** (Visa, Mastercard) to the **issuer**, the bank that gave Reyan the card. The issuer says yes or no.

On confirm, the Payment Service moves the payment to `processing`, records an Attempt, and calls a **PSP Adapter**. The adapter lives next to the vault in a locked-down part of the network. It swaps the token for the real card number and sends the charge to the processor, and gets back "approved" or "declined". Some processors take a normal REST API call. Older ones speak ISO 8583, the decades-old binary message format that card networks use between themselves. The Payment Service moves the payment to `succeeded` or `failed`.

Why the extra adapter layer? Two reasons:

- It keeps card data inside a tiny, heavily guarded corner of the system.
- Real payment companies talk to many processors, for different regions, card brands, or as a fallback when one is down. One adapter per processor keeps that mess out of the core service.

One honest detail: real card payments happen in two steps. **Authorization** asks the bank to put a hold on the money (it shows as "pending" in Reyan's banking app). **Capture** actually takes it, often in a batch later, for example when the sneakers ship. ([Stripe explains holds here.](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method)) I'd model capture as one more state and keep the drawing simple.

# Step 3: "Did It Go Through?"

The shop calls `GET /v1/payments/pay_123`, and we read the row. Nothing clever.

Shops love to poll (ask again and again). If reads pile up, I'd serve them from a **read replica**: a copy of the database that follows the main one and only answers reads. It can be a few hundred milliseconds behind, which is fine for a status check. Webhooks are the real way shops learn what happened. The confirm response already carries the exact state right after confirming.

# Step 4: Telling the Shop

Reyan's payment succeeded. The shop needs to know so it can ship the sneakers.

The obvious version: update the row, then call the shop's webhook URL. It looks fine, and it's wrong in a sneaky way.

The database commit and the HTTP call are **two separate things**, and the server can die between them:

- Commit, then crash before the call: Reyan paid, and the shop never hears about it. No sneakers.
- Call first, then the commit fails: we told the shop about a payment we never recorded.
- And a slow shop server now slows down our payment path.

The fix is the **transactional outbox** ([pattern explained here](https://microservices.io/patterns/data/transactional-outbox.html)). In one database transaction we update `payments` and insert a row into an `outbox` table that says "tell the shop this payment succeeded". Both happen, or neither does.

Then something has to carry outbox rows out of the database. That's **CDC**, change data capture: a tool that watches the database for new rows and streams them out. Postgres writes every change to a log on disk first (the write-ahead log), and a tool called [Debezium](https://debezium.io/documentation/reference/stable/transformations/outbox-event-router.html) reads that log and publishes each new outbox row to **Kafka**. Kafka is a durable message log: producers append messages, consumers read them at their own pace, and nothing is lost if a consumer is down for a while.

Finally, a **Webhook Dispatcher** reads events from Kafka, signs each one, and POSTs it to the shop, retrying when it fails.

![Transactional outbox, then CDC into Kafka, then a dispatcher that signs and retries](/blog/diagrams/payment-system-events.svg)

Now a shop whose server is down for an hour doesn't lose events, because they wait in Kafka. And other consumers, like the ledger, analytics and fraud, can read the same stream.

Here's everything we have so far:

![The whole system: API path, PCI zone, outbox and CDC, webhooks, ledger and reconciliation](/blog/diagrams/payment-system-full.svg)

It works. Now let's break it.

# Breaking It: Reyan Double-Clicks

Back to the spinning button. Reyan clicks twice. Or the shop's server sends `confirm`, the response gets lost on the network, and its HTTP client retries. Either way, two requests arrive for the same purchase.

"Just tell shops not to retry" isn't an answer. Networks fail, and a shop that never retries loses real sales on every timeout. Retrying is correct. Our job is to make it **safe**.

Our conditional update already helps a little. The second `confirm` finds the payment already in `processing` and does nothing. But if the shop retries **creating** the payment, we get two payments, and they might both get confirmed.

The real fix is **idempotency keys**. "Idempotent" means doing something twice has the same effect as doing it once. Pressing an elevator button is idempotent; ordering a pizza isn't. We want "charge Reyan" to behave like the elevator button.

The shop generates one unique key per order (a random UUID) and sends it with every write. We store it with a unique constraint, so the database itself refuses a second row with the same key:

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

When a request arrives:

1. Insert the key as `in_progress`. If that works, it's the first request, so do the work.
2. If the key exists and is `completed`, return the saved response. The retry gets exactly what the first call got.
3. If it exists and is `in_progress`, the first request is still running. Return a 409 (HTTP's "Conflict" status) and let the client try again shortly.
4. If the same key comes with a different body, that's a client bug. Return a 422 ("Unprocessable": we understood the request, but it doesn't make sense).

The part people miss: the key must live in **the same Postgres shard and the same transaction** as the payment. Keeping keys only in Redis (a fast in-memory store) is tempting, but Redis can lose recent writes when it fails over, meaning a backup server takes over after the main one dies. If a key disappears that way, the double charges are back. Keys can expire after about 24 hours, which is longer than any sane retry window.

And it doesn't stop at our door. When our adapter calls the processor, we send our Attempt id as the processor's idempotency reference, so if **we** retry, the processor dedupes too. **Every hop that can retry needs a key.** (Stripe's own post on this, [Designing robust and predictable APIs with idempotency](https://stripe.com/blog/idempotency), and Brandur Leach's [Implementing Stripe-like idempotency keys in Postgres](https://brandur.org/idempotency-keys) are both great reads.)

Reyan's second click now gets back the same answer as the first, and Reyan is charged once.

# Breaking It: The Network Goes Silent

This is my favourite part, because it's where payments are unlike almost any other system.

We send the authorization to the card network. Our timeout fires. No answer.

Did Reyan's bank approve it? **We don't know.** The hold might already be on the card. Or not.

The tempting move is to call it a failure. That's the worst thing we can do. The shop shows "payment declined", Reyan tries again and gets charged twice, because the first one actually went through.

The insight: a timeout is **not** a failure. It's a third answer, "I don't know". So the payment moves to `unknown` (the shop sees `processing`), and nothing moves forward until we find out.

A **Reconciler** worker picks up `unknown` payments and asks the processor: "What happened to attempt X?" Most processors support a status lookup, or a safe retry with the same reference. If it was approved, the payment moves to `succeeded`. If the processor has no record, we can safely retry or fail it. If it stays unknown too long, we send a **void**: a message that cancels the authorization, so the hold drops off Reyan's card.

Lookups catch most cases. But the final truth about money is the processor's **settlement file**. "Settlement" is the moment money actually moves between banks, usually once a day in a batch. The processor sends a daily file listing every payment that settled and how much it paid us. A batch job loads it and matches every line against our payments and our ledger. Anything that shows up on one side but not the other, or with a different amount, becomes a ticket for a human or an automatic fix.

![A timeout leaves the payment unknown; the reconciler settles it by lookup and by the settlement file](/blog/diagrams/payment-system-reconcile.svg)

This is where it clicked for me: **our database is only our belief about the world, and the processor is the world.** Reconciliation is how we keep the two in sync, and we assume they drift.

# Breaking It: The Shop's Server Is Down

Thanks to the outbox and Kafka, events never get lost inside our system. But the shop's server can still be deploying at the exact second we send `payment.succeeded`.

So the dispatcher only counts a 2xx response (200 OK and friends) as delivered. Anything else gets retried with **exponential backoff**: wait longer after each failure, 1 minute, 5, 30, a few hours, up to about three days. We also add **jitter**, a small random delay, so thousands of retries don't all hit the shop in the same second. ([AWS has a great post on why jitter matters.](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/)) Every attempt goes into a delivery log, so the shop can see and replay events from a dashboard. A slow shop gets its own retry lane so it doesn't hold up delivery for everyone else.

Retries create new problems, so three more rules:

- **Duplicates.** The shop will sometimes get the same event twice. Every event carries a stable `event_id`, and shops dedupe on it.
- **Fakes.** Anyone could POST "payment succeeded" to the shop's webhook URL. So we sign every event. Each shop gets a secret that only we and the shop know. We run the timestamp and the event body through **HMAC-SHA256**, a function that mixes a message with a secret into a fingerprint that's impossible to produce without the secret. The fingerprint goes in a header. The shop computes it again with its copy of the secret and rejects anything that doesn't match, or that's more than a few minutes old. That stops forged events and replayed old ones. ([Stripe's webhook docs](https://docs.stripe.com/webhooks) show this from the shop's side.)
- **Order.** A `succeeded` can arrive before a delayed `processing`. So each event carries the full current payment, and the shop just applies the latest state. When in doubt, it calls `GET`.

# Breaking It: Someone Steals a Backup

Imagine card numbers sitting in the `payments` table, encrypted or not. Every service, backup, log line and engineer with database access is now in PCI scope: covered by those PCI DSS rules and audits from earlier. Audits become huge, and one leaked backup is a disaster.

Putting cards in a separate encrypted database helps. But if the Payment Service still decrypts cards to send them to the processor, it's still in scope, along with everything it logs.

What we already built is the real answer: **tokenize at the edge.** The card goes from Reyan's browser straight to the vault. Only the vault can decrypt it, and only the PSP Adapter can ask for that. Both live in an isolated network with strict access and audit logs (a record of every time anyone touches a card).

The cards use **envelope encryption**. Each card is encrypted with its own data key. That data key is then encrypted with a master key that never leaves the HSM. To read a card you need the HSM's help every time, and stealing the database gets you nothing but locked boxes. Everyone else sees `pm_abc` and maybe the last four digits. The CVC (the 3 digits on the back) is never stored at all. It passes through once for authorization, and the PCI rules forbid keeping it.

That's half the reason Stripe exists: shops get to never touch card data. ([Stripe's security guide](https://docs.stripe.com/security/guide) explains how this keeps a shop's own PCI work small.)

# Breaking It: "Where Did the Money Go?"

A `status` column tells you what happened to one payment. It doesn't tell finance how much we owe each shop, how much is still in transit from the processor, or how much went to fees.

Summing up payments works until refunds, partial captures, fees, currency conversion and disputes show up. Then every report is a different query with different bugs, and when a number is wrong there's no trail to follow.

So we keep books the way accountants have for centuries: a **double-entry ledger**. Money never appears from nowhere or vanishes. It always moves from one account to another. So every movement is recorded twice: a **debit** on one side and a **credit** on the other, and together they add up to zero. Reyan's $49.99 with a $1.75 fee for us becomes:

```text
debit   processor_receivable   4999
credit  merchant_balance       4824
credit  fee_revenue             175
                               ----
                                  0
```

Read it like this: the processor now owes us 4999 cents, we owe the shop 4824, and we keep 175 as our fee. Entries are append-only. A mistake is fixed with new reversing entries, never by editing old ones. The Ledger Writer reads payment events from Kafka and writes entries keyed by event id, so replaying the stream never posts twice.

That gives us something we can check all day long: all entries sum to zero, and each account's balance is the sum of its entries. Rules that must always be true like this are called **invariants**. ([Modern Treasury's Accounting for Developers](https://www.moderntreasury.com/journal/accounting-for-developers-part-i) is the best intro I've found.) If either check fails, something is broken and we know where to start looking. The settlement-file job then checks `processor_receivable` against what the processor actually paid us.

# Where Reyan's $49.99 Ended Up

One purchase, and here's everything that protected it:

- The **double click** hit an idempotency key and got the same answer twice.
- The **card number** went only to the vault. The shop never saw it.
- The **"success"** and its event were written in one transaction, so the shop was guaranteed to hear about it.
- If the card network had **gone silent**, the payment would have been `unknown`, not "declined", until a reconciler found out the truth.
- The shop's **webhook** was retried, signed and deduplicated.
- And the **ledger** knows where every one of those 4,999 cents went.

If you're preparing for an interview, here's roughly how deep each level should go. A solid mid-level answer gets the API, the state machine and the basic flow, and reaches for idempotency keys when pushed. A senior answer brings up idempotency, tokenization, the outbox and the timeout case without being asked. A staff answer is driven by the reconciliation mindset: the ledger, its invariants, settlement files, multiple processors, and how an on-call engineer finds a stuck payment at 3 am.

# Credit

This walkthrough follows the structure of [Hello Interview](https://www.hellointerview.com)'s delivery framework and their breakdown of the payment system problem ([read theirs](https://www.hellointerview.com/learn/system-design/problem-breakdowns/payment-system)). Their breakdowns are some of the best interview prep I know, and I'd recommend reading the original alongside this one.

The diagrams were drawn for this post.
