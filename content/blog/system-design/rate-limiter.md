---
title: System Design: A Distributed Rate Limiter
summary: Designing a rate limiter that enforces per-client limits across a whole fleet of API servers: algorithms, an atomic Redis Lua script, where the limiter should live, and what to do when Redis goes down.
tags: System Design, Rate Limiting, Redis, Distributed Systems, API Gateway
date: Mar 20, 2026
order: 4
---

A rate limiter answers one question, thousands of times a second: should this request go through? If a client has already made 100 requests this minute and the rule says 100, the answer is no, and the client gets a `429 Too Many Requests`.

On one server that is a hash map and a counter. The interesting part is the word distributed. Requests from the same client land on different API servers behind a load balancer, so no single server sees the full picture. The servers have to agree on a shared count, and they have to do it fast enough that the limiter doesn't become the slowest thing in the request path.

It's small enough to finish in an interview, but it touches real trade-offs: accuracy vs memory, consistency vs latency, and what "available" means when your shared store is down.

As with the rest of this series, I follow Hello Interview's [delivery framework](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery): requirements, core entities, API, a high-level design built one requirement at a time, then deep dives.

# Understanding the Problem

The "users" here are API clients: mobile apps, partner integrations, scripts someone wrote at 2am that loop forever. So the requirements read as "the system should" rather than "users should be able to".

## Functional Requirements

Core requirements:

1. The system should identify the client behind each request (API key, user id, or IP address) and decide whether to allow it based on configurable rules, for example "100 requests per minute per API key on /search".
2. The system should reject requests over the limit with HTTP 429 and tell the client where it stands through headers (limit, remaining, reset time, Retry-After).
3. Operators should be able to add and change rules without redeploying the API servers.

Below the line (out of scope):

- Billing and quota plans (monthly usage caps that cost money). Related, but a different system with different accuracy needs.
- DDoS protection at the network layer. That belongs to the CDN or edge (Cloudflare, AWS Shield), long before traffic reaches our gateway.
- Per-request cost estimation (charging an expensive query more tokens than a cheap one). I'll leave a hook for it but not design it.

## Non-Functional Requirements

1. Scale: around 1 million requests per second at peak across the fleet, with up to 100 million distinct client keys tracked at any time.
2. Low latency: the rate limit check should add under 5 ms at p99. It runs on every single request, so it has to be cheap.
3. Availability over strict consistency: if the limiter is slow or partly broken, the API should keep serving. A client getting 103 requests through instead of 100 during a failure is fine. The whole API returning 500s because the limiter is unhappy is not.
4. Accuracy: under normal operation, limits should be enforced within a few percent across all servers. A client must not get N times their limit just because there are N servers.

Out of scope:

- Exact, auditable counts. If we needed every request counted for billing, I'd log usage to Kafka and aggregate it separately.
- Global (cross-region) limits with strong guarantees. I'll touch on regions at the end, but I'm designing for one region first.

# The Set Up

## Core Entities

- **Client**: whoever is making the request, identified by API key, user id, or IP. This is what we count against.
- **Rule**: a limit definition: which endpoints it matches, which client attribute it keys on, the limit, the window, and the algorithm.
- **Counter (or bucket)**: the live state for one client under one rule, stored in Redis under a key like `rl:{rule}:{client}`.

That's it. Almost all the difficulty is in how fast and how correctly we update that one counter.

## API

Clients never call the limiter directly. What they see is the response contract:

```text
Any API request
  -> 2xx (normal response) with headers:
       X-RateLimit-Limit: 100
       X-RateLimit-Remaining: 37
       X-RateLimit-Reset: 1796371260
  -> 429 Too Many Requests with the same headers plus:
       Retry-After: 23
```

Internally there's the check itself (as a service call, though I'll argue it shouldn't be one) and a small rules API:

```text
POST /ratelimit/check
  { "route": "GET /search", "apiKey": "key_9f2", "ip": "203.0.113.7", "cost": 1 }
  -> { "allowed": true, "limit": 100, "remaining": 37, "resetAt": 1796371260 }

PUT  /rules/{ruleId}
  { "match": "GET /search", "keyBy": "apiKey", "limit": 100,
    "windowSeconds": 60, "algorithm": "token_bucket" }
  -> { "ruleId": "search-per-key", "version": 42 }

GET  /rules -> [ { ruleId, match, keyBy, limit, windowSeconds, algorithm, version } ]
```

The client identity comes from the authenticated API key, resolved by the gateway, not from anything the client can freely set. If you key on IP, use the address your load balancer saw, not a raw `X-Forwarded-For` header, which anyone can fake to dodge the limit.

Quick capacity math, because it drives the storage choice. One million checks per second, each one a read plus a write. A single Redis primary can do on the order of 100k simple operations per second, a bit less when each operation is a small Lua script. So we're looking at something like 10 to 20 shards. Memory is easy: 100 million keys at roughly 100 bytes each (key, a couple of fields, overhead) is about 10 GB, spread across those shards. Both numbers point at a sharded in-memory store, not a database.

# High-Level Design

## 1) The system identifies the client and decides allow or deny

I'd start with where the check runs. Every request already passes through an API gateway (or a reverse proxy like Envoy or NGINX) before reaching the backend services. That's the natural home for rate limiting: one place, before any expensive work happens.

The gateway does three things per request:

1. Work out the client key: API key from the auth header, falling back to user id, falling back to IP.
2. Find the matching rule for this route and client tier.
3. Check and update the counter for `rule + client`.

The trap is step 3. If each gateway kept its own counter, a client spread across 10 gateways would get 10 times their limit. The counters have to be shared. Redis fits: in-memory, single-threaded per shard (so operations on one key are serialized), sub-millisecond, with `INCR`, `EXPIRE` and Lua scripting.

![API gateway checks a shared Redis counter for each request before forwarding it](/blog/diagrams/rate-limiter-check.svg)

The simplest version is a fixed window counter: the key includes the current minute, `INCR` it, set an expiry on the first increment, and compare against the limit. It works, and it's a good first thing to put on the board. Its flaws (and better algorithms) are the first deep dive.

## 2) The system rejects over-limit requests with 429 and useful headers

When the counter says no, the gateway answers the client directly with a 429. The backend services never see the request, which is the whole point: the limiter protects them from load.

![Rejected requests get a 429 straight from the gateway and never reach the backend](/blog/diagrams/rate-limiter-reject.svg)

The headers matter more than people think. A well-behaved client reads `X-RateLimit-Remaining` to slow down before zero, and `Retry-After` to know when to try again instead of retrying in a tight loop. I'd send them on every response, not only on 429s.

Return 429, not 503: 503 means "we're broken", 429 means "you're sending too much", and retry libraries treat them differently. And count only allowed requests, otherwise a client retrying aggressively keeps itself locked out forever.

## 3) Operators can change rules without a deploy

Rules change all the time: a partner gets a higher tier, an endpoint under attack needs a tighter limit right now. Redeploying is too slow for that.

So rules get their own small service backed by Postgres. Rules are tiny (hundreds or thousands of rows) and change rarely, so a relational store with versioning and an audit trail is a good fit. The rules service validates a rule before accepting it (no limit of zero by accident, no regex that matches every route) and bumps a version number.

![Rules are stored in Postgres and pushed to every gateway, which keeps them in memory](/blog/diagrams/rate-limiter-rules.svg)

Gateways must not call the rules service on every request; that would put a network hop and a database in the hot path. Instead each gateway keeps the full rule set in memory and refreshes it. I'd do both push and poll: the rules service publishes "rules changed, version 42" (Redis pub/sub, or an etcd watch), and gateways also poll every 30 seconds in case they missed it. Push alone fails silently if a message is dropped; poll alone is slow. Together, a change lands everywhere within seconds.

Putting it all together:

![Full design: load balancer, stateless gateways with the limiter and cached rules, Redis Cluster for counters, rules service on the side](/blog/diagrams/rate-limiter-full.svg)

Gateways are stateless, all shared state is in Redis, and the rules service is off the hot path.

# Potential Deep Dives

## Which algorithm should we use, and what does each one get wrong?

There are four standard algorithms, and the interesting part is what each one gives up.

**Bad solution: fixed window counter.** One counter per client per window (`rl:search:key_9f2:202603201530`). `INCR`, check against the limit, let the key expire. It's cheap: one integer per client. The problem is the boundary. A client can send 100 requests at 15:30:59 and another 100 at 15:31:00, which is 200 requests in two seconds against a "100 per minute" limit. For protecting a backend from bursts, that's exactly the case you wanted to stop.

**Good solution: sliding window log.** Store a timestamp for every request in a Redis sorted set. On each request, remove entries older than the window (`ZREMRANGEBYSCORE`), count what's left (`ZCARD`), and add the new one if under the limit. This is perfectly accurate: it really is "at most 100 in any 60-second span". The cost is memory: a client with a limit of 10,000 per hour stores up to 10,000 entries. Across 100 million keys that doesn't fit, and each check does more work.

**Great solution (for windowed limits): sliding window counter.** Keep only two counters: the current window and the previous one, and estimate the sliding count by weighting the previous window by how much of it still overlaps:

```text
estimate = prev_count * (1 - elapsed_in_current / window) + curr_count
```

If we're 15 seconds into the current minute, 75% of the previous minute is still inside the sliding window, so it counts at 75%. This assumes requests in the previous window were spread evenly, which isn't exactly true, but the error is small in practice and the memory is two integers per client. It fixes the boundary burst of the fixed window at almost no cost.

**Great solution (what I'd pick): token bucket.** Each client has a bucket with a capacity (say 100 tokens) that refills at a steady rate (say 100 per minute, so about 1.67 per second). Each request takes a token; no token, no request. State is just two numbers: tokens left and the time of the last refill. You don't need a background job to refill: you compute the refill lazily on each request from the elapsed time.

I'd pick it because it separates what the windowed algorithms lump together: sustained rate (refill speed) and allowed burst (capacity). "10 per second sustained, bursts of 50 fine" is one rule. Real clients are bursty, and this lets you be generous with bursts while still capping the average. It also handles variable cost naturally: an expensive endpoint takes 5 tokens instead of 1. Stripe, AWS API Gateway and many others use token bucket or close variants for this reason.

Leaky bucket also comes up, but it queues requests instead of rejecting them, which adds latency. It fits traffic shaping more than telling clients no.

## How do we check and update the counter atomically across many servers?

The naive token bucket implementation is read-modify-write: `GET` the bucket, compute the new token count in the gateway, `SET` it back. With two gateways handling requests from the same client at the same moment, both read "1 token left", both allow, both write "0". The client got two requests through on one token. Under real concurrency this race happens constantly, and it's the most common bug in hand-rolled limiters.

**Bad solution: distributed lock.** Take a lock on the client's key (Redlock or `SET NX`), read, compute, write, release. Correct, but now each request costs three or four round trips and every request for a hot client serializes on a lock. Far too slow for a 5 ms budget.

**Good solution: optimistic `WATCH`/`MULTI`/`EXEC`.** Redis transactions retry if the key changed underneath you. It's correct, but under contention (exactly when rate limiting matters most) retries pile up.

**Great solution: a Lua script.** Redis runs a Lua script atomically: no other command touches the data while it executes. So the whole refill, check and take happens inside Redis in one round trip:

```lua
-- KEYS[1] = bucket key, e.g. rl:{search:key_9f2}
-- ARGV[1] = capacity, ARGV[2] = refill rate (tokens per second), ARGV[3] = cost
local capacity = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])
local cost = tonumber(ARGV[3])

-- use Redis' clock so gateways with skewed clocks agree
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)

local state = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(state[1]) or capacity
local ts = tonumber(state[2]) or now

local elapsed = math.max(0, now - ts)
tokens = math.min(capacity, tokens + elapsed * rate / 1000)

local allowed = 0
if tokens >= cost then
  tokens = tokens - cost
  allowed = 1
end

redis.call('HSET', KEYS[1], 'tokens', tokens, 'ts', now)
-- an idle bucket refills to full anyway, so let it expire
redis.call('PEXPIRE', KEYS[1], math.ceil(capacity / rate * 1000) + 1000)

return { allowed, math.floor(tokens) }
```

Details that matter: the script reads Redis' own clock with `TIME`, because gateway clocks drift and a gateway 2 seconds ahead would hand out free tokens (safe since Redis 5, where scripts replicate their effects). The expiry means idle clients cost nothing. And the gateway loads the script once with `SCRIPT LOAD` and calls it by hash with `EVALSHA`, so the script body isn't sent on every request.

One round trip, no locks, no races. This is the piece I'd make sure to put on the whiteboard.

## Where should the limiter live?

There are three options and they trade accuracy for latency.

**Bad solution: a separate rate limiter service.** Gateways call `POST /ratelimit/check` on a dedicated service, which calls Redis. Clean on paper, but it adds a network hop to every request and another fleet that scales with total traffic. It earns its place only when many different gateways need the same logic.

**Good solution: in-process in each application server.** Each service embeds a limiter library that talks to Redis. No extra hop, but now every team has to adopt the library and keep it updated, and limits get enforced after the request already reached the service, so a flood still costs you connections and threads.

**Great solution: at the API gateway (or as an Envoy sidecar / filter).** The check runs at the edge of our system, before routing, in a component that already sits on every request. One implementation, one place to configure, and rejected traffic never touches a backend. Envoy's global rate limit filter is a real-world example of this shape, and most managed gateways have it built in.

Inside the gateway I'd add one more layer for latency and resilience: a small local token bucket per client per gateway, sized generously (say the client's limit divided by the number of gateways, times two). It catches abusive clients without touching Redis at all, so the worst offenders get rejected in microseconds and don't add load to the shared store.

## How do we scale Redis and deal with hot keys?

At a million checks per second, one Redis instance won't do it. Redis Cluster splits the keyspace into 16,384 hash slots and spreads them over the primaries. The gateway's Redis client is cluster-aware: it hashes the key, knows which primary owns that slot, and talks to it directly. Each primary has a replica for failover.

![Redis Cluster: each key hashes to one slot owned by one primary, which replicates to a replica](/blog/diagrams/rate-limiter-redis.svg)

The important property is that all the state for one client under one rule lives on exactly one shard, so the Lua script never needs a cross-shard operation. If a rule ever needs two keys in one script (current and previous window for the sliding window counter), I'd put the shared part in braces, `rl:{search:key_9f2}:prev` and `rl:{search:key_9f2}:curr`, so Redis hashes only the part in braces and both keys land on the same slot.

Hot keys are the real problem. Sharding spreads different clients evenly, but one enormous client (a big partner, or a botnet hammering a single IP) maps to one key on one shard, and that shard melts while the others sit idle.

**Bad solution: add more shards or read replicas.** Neither helps. The hot key still lives on exactly one primary, and replicas don't take writes, while every check is a write.

**Good solution: split the hot key.** Store the big client's bucket as N sub-buckets (`rl:{search:key_9f2:0}` to `rl:{search:key_9f2:7}`), each with 1/N of the limit, spread across shards, and have the gateway pick one at random. The load spreads out, at the cost of some precision: one sub-bucket can run dry while another still has tokens.

**Great solution: absorb the hot client before it reaches Redis.** Even better, keep the traffic away from Redis entirely. This is where the local per-gateway bucket from the previous section pays off. A client that's way over its limit gets rejected locally and generates no Redis traffic at all. For a legitimately huge client, you can split their budget: give each gateway a slice of the limit (or batch the counting, so each gateway takes 10 tokens from Redis at a time and spends them locally). You lose a little precision near the limit, and you get rid of the hot spot. For a client allowed 50,000 requests per second, nobody will notice if the cap is enforced at 50,400.

## What happens when Redis is slow or down?

Every request depends on Redis now, so this question is guaranteed to come up.

**Bad solution: fail closed.** If we can't check, reject. It sounds safe, but a Redis failover (seconds) becomes a full API outage, and the protective component becomes the biggest single point of failure. That contradicts the availability requirement.

**Good solution: fail open.** If Redis doesn't answer within a tight timeout (say 5 to 10 ms), allow the request. The API stays up, and for a few seconds limits aren't enforced. For most APIs that's the right call, and it matches what we said in the non-functional requirements. The risk is that an attacker who can make Redis slow gets unlimited access, and that during the outage the backends lose their protection exactly when things are already going wrong.

**Great solution: fail open to the local limiter.** When Redis is unhealthy, each gateway falls back to its local in-memory buckets, using the client's limit divided by the current number of gateways. That's approximate (traffic isn't perfectly balanced), but clients are still roughly limited, the backends keep some protection, and nobody sees errors. Put a circuit breaker around the Redis calls, so that after a burst of timeouts the gateway stops trying for a few seconds instead of paying the timeout on every request, then probes again. Alert loudly, because running on local limits should be a rare, visible state.

One exception: for limits that protect something genuinely dangerous (login attempts, password resets, SMS sends that cost real money), I'd fail closed for those specific rules. The rule config gets a `failMode` field, and that's a decision per rule, not a global switch.

Replication is asynchronous, so after a failover a few clients get a few extra requests. That's an acceptable loss under the availability choice we made, and I'd say so out loud.

On multiple regions, briefly: I'd keep a separate Redis cluster per region and give each region its share of a client's global limit (or sync counts asynchronously). Synchronously checking a global counter across continents would blow the 5 ms budget many times over.

# What Is Expected at Each Level

**Mid-level.** Get to a working design: limiter at the gateway, shared counters in Redis, 429 with sensible headers. Know at least two algorithms and explain the fixed window boundary problem. With some prompting, notice that read-then-write is a race and fix it with an atomic operation.

**Senior.** Drive the design. Compare the algorithms and pick one for a reason (token bucket for burst tolerance and variable cost). Write or describe the Lua script and explain why it's atomic. Talk about sharding by key, rule distribution without hitting a database on every request, and have an opinion on fail open vs fail closed tied back to the non-functional requirements.

**Staff+.** Spend most of the time on the hard edges: hot keys, the local fallback limiter and circuit breaking, per-rule failure modes, the precision you give up and why that's fine, multi-region, and observing the limiter itself (rejections per rule, Redis latency, time spent in fallback). Also push back on scope: which limits truly need to be global, and which can be per-gateway and much cheaper.

# Credit

This walkthrough follows the structure of [Hello Interview](https://www.hellointerview.com)'s delivery framework and their breakdown of the distributed rate limiter ([read theirs](https://www.hellointerview.com/learn/system-design/problem-breakdowns/distributed-rate-limiter)). Their problem breakdowns are one of the best ways I know to practice this kind of design, and the framework is what keeps an interview answer from wandering. The writing and the design choices here are my own, and the diagrams were drawn for this post.
