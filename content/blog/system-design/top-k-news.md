---
title: System Design: Top-K Trending News
summary: Designing a service that shows the K most-viewed news articles over the last hour, day, month and all time, fed by a firehose of view events and served to a homepage in milliseconds.
tags: System Design, Stream Processing, Kafka, Flink, Count-Min Sketch
date: Dec 11, 2026
order: 5
---

Every news site has a "Trending now" box. It looks like the simplest widget on the page: sort articles by views, take the first ten. The problem is the input. Every page view anywhere on the site is an event, and there can be hundreds of thousands of them per second. You can't run `ORDER BY views DESC` on that and expect it to come back while the reader is still looking at the page.

So this problem is really two problems glued together. One is counting a huge stream of events without falling over. The other is answering "what are the top K right now?" for several time windows, fast, for millions of homepage loads. The interesting part is that both get easier once you accept a little bit of staleness and, maybe, a little bit of inaccuracy.

As with the rest of this series, I'll follow Hello Interview's [delivery framework](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery): requirements, entities and API, a high-level design that works, then deep dives where the real trade-offs live.

# Understanding the Problem

## Functional Requirements

Core requirements:

1. Users should be able to view a news article, and that view should be counted.
2. Users should be able to see the top K most-viewed articles for a time window: last hour, last day, last month, or all time (K up to 100).

Below the line (out of scope):

- Per-user personalized trending ("trending for you").
- Trending by region, topic or language (I'll mention how the design extends, but won't build it).
- Arbitrary time ranges like "between 3 and 5 pm last Tuesday".
- Fraud and bot detection on views (important in real life, but its own system).

## Non-Functional Requirements

1. Scale: assume around 100M daily readers and about 40k view events per second on average, with spikes to 400k per second when big news breaks. A few million articles get at least one view in a month.
2. Low read latency: the top-K list should come back in under 50 ms at p99, because it sits on the homepage.
3. Freshness: the "last hour" list can be up to about a minute stale. Nobody notices if a story enters the list 40 seconds late.
4. Availability over consistency: if the counting pipeline lags, I'd rather serve a slightly old list than an error. Trending is a hint, not a bank balance.
5. Accuracy: counts must be close and the ranking must be right for the clearly popular stories. Small errors far down the tail are acceptable, as long as we can reconcile to exact numbers later.

Below the line:

- Exact, auditable view counts for advertiser billing (that would be a separate, batch-only pipeline).
- Multi-region active-active counting.

The freshness and accuracy numbers are the important ones. They are what lets us precompute and approximate later.

# The Set Up

## Core Entities

- Article: id, title, url, published time. Owned by the CMS, we only reference it.
- View event: article id, timestamp, and maybe a session id. Immutable, append-only, huge volume.
- Count: how many views an article had in a given time bucket (a minute, an hour, a day).
- Top-K list: for one window, an ordered list of (article id, count), plus when it was computed.

## API

```text
POST /views
  body: { "articleId": "a_123" }
  -> 202 Accepted

GET /top?window=hour|day|month|all&k=10
  -> { "window": "hour", "computedAt": "...", "items": [ { "articleId": "a_123", "views": 48211 }, ... ] }
```

The view endpoint returns `202`, not `200`. The client doesn't wait for the count to be updated, it only waits for the event to be accepted. The session id and timestamp come from the server (cookie and clock), not the body, so a client can't backdate views. In practice the view would often not be a separate call at all: the article page load itself can emit the event from the server that renders it.

The read endpoint takes a fixed set of windows. That is a deliberate choice: fixed windows can be precomputed, arbitrary ranges can't.

# High-Level Design

## 1) Users can view an article and the view is counted

The naive version is a `views` column on the article row and `UPDATE articles SET views = views + 1`. At 40k writes per second spread over a handful of hot rows, that is a lot of row-lock contention on the stories everyone is reading. And it only gives you all-time counts, not "last hour".

So I'd start by decoupling the view from the counting. The View Service is stateless: it validates the request, stamps it with a server timestamp and appends an event to Kafka. That's it. The reader gets a `202` as soon as Kafka acknowledges the write.

A stream processor (I'd pick Flink) consumes the topic and counts views per article per minute. It writes those counts into a store keyed by `(article_id, minute)`. Now we have time-bucketed counts, which is exactly what the windows need.

![Write path: the view is appended to Kafka and counted asynchronously into per-minute buckets](/blog/diagrams/top-k-news-views.svg)

Why Kafka in the middle and not the View Service writing counts directly? Three reasons. It absorbs spikes (Flink can fall behind for a minute and catch up). It is a durable log, so if a counter crashes it replays from its last committed offset. And the same events can be read by other consumers later, like the batch job in the last deep dive.

## 2) Users can see the top K articles for a window

With per-minute counts in a database, a first attempt at the read is: sum the last 60 minute buckets per article, sort, take K. That works on a small site. On ours, "last day" means summing 1440 buckets for every article that had a view, on every homepage load. Way too slow, and the result is the same for every reader anyway.

That last point is the key insight: the top-K list is global. Ten million readers asking for "top 10 this hour" all want the same answer. So we should compute it once, not once per request.

The design becomes: the stream side keeps computing the top K for each window and writes the finished list to Redis under keys like `top:hour`, `top:day`, `top:month`, `top:all`, about once a minute. The Top-K Service on the read path does one `GET` and returns it. It is a few kilobytes of JSON. You can even put it behind the CDN with a 30 second TTL and most requests never reach us.

![Read path: lists are precomputed per window into Redis, and the Top-K Service just reads them](/blog/diagrams/top-k-news-read.svg)

At this point the design works end to end. Reads are trivially fast. All the hard parts moved to the stream side: how to count that many events, how to build windows that slide, and how to keep a top K without holding every article in memory. That is where the deep dives go.

# Potential Deep Dives

## How do we ingest hundreds of thousands of view events per second?

**Bad solution: one write per view, straight to a database.** Even with a write-optimized store like Cassandra, 400k increments per second on a few hot keys is painful. Counters in Cassandra are not idempotent either, so retries double count.

**Good solution: Kafka, partitioned by article id.** The View Service appends events to Kafka with `article_id` as the message key. Kafka hashes the key to a partition, so every view of the same article lands on the same partition and therefore the same Flink task. That matters: the task can keep the count for that article in local state without coordinating with anyone. Kafka handles this volume easily with enough partitions (a few hundred gives plenty of room to scale consumers).

The challenge is that each event is still a message. At peak, that's 400k messages per second through the brokers and into Flink, most of which just say "+1".

**Great solution: pre-aggregate near the source.** Each View Service instance keeps a small in-memory map of `article_id -> count` and flushes it every few seconds as one message per article: `(a_123, +312)`. If you have 100 View Service instances and a story is getting 50k views per second, Kafka sees about 100 messages every 5 seconds for that story instead of 250k. The trade-off is a few seconds of extra delay, which our freshness budget of a minute easily covers, and the risk of losing up to 5 seconds of counts if an instance dies before flushing. For trending, losing a few seconds of views from one instance doesn't change the ranking. If it ever mattered, the batch reconciliation in the last deep dive fixes it.

## How do we compute top K over sliding windows like "the last hour"?

"Last hour" is a sliding window: at 10:37 it means 9:37 to 10:37, and a minute later it moves.

**Bad solution: query the counts table on every request.** Sum the buckets, sort, limit. Covered above: correct, but the cost is per request and grows with the window. Month is hopeless.

**Good solution: Flink sliding windows.** Flink can do this natively: a window of 1 hour that slides every minute. The catch is how it is implemented. A sliding window of size 60 minutes with a 1 minute slide means each event belongs to 60 overlapping windows, so Flink keeps 60 copies of state. For the month window with a minute slide, that is 43,200 overlapping windows. That doesn't fly.

**Great solution: tumbling minute buckets, then merge.** Flink counts in non-overlapping 1 minute buckets (a tumbling window), which is cheap: each event touches exactly one bucket. A sliding window is then just a sum of buckets:

- last hour = the last 60 minute buckets
- last day = the last 24 hour buckets
- last month = the last 30 day buckets

Minute buckets roll up into hour buckets, hour buckets into day buckets. Each level keeps only as much history as the next window needs. The Top-K Builder merges the right buckets every minute and publishes the lists.

![Sliding windows built from tumbling buckets that roll up minute to hour to day](/blog/diagrams/top-k-news-windows.svg)

There is a nice trick for the hour window: you don't need to re-sum 60 buckets every minute. Keep a running total per article, add the newest minute and subtract the minute that just fell out of the window. That makes each slide proportional to the number of articles in two buckets, not sixty.

The cost of this approach is granularity. "Last day" built from hour buckets moves in steps of an hour at its tail end, so it is really "the last 24 to 25 hours". I'd say that out loud in an interview and argue it's fine for a trending box. If someone needs it smoother, use a finer bucket for the tail (for example, minute buckets for the oldest hour of the day window).

## Do we need exact counts, or can we approximate?

To produce a top K, something has to know the count of every article in the window. A few million articles times a few counters is honestly not that much memory, so for this exact problem I'd start with exact counts in Flink keyed state (RocksDB backed) and say so. But the interviewer often pushes: what if it was search queries, or URLs, with hundreds of millions of distinct keys? Then exact counting gets expensive and you reach for a sketch.

**Good solution: exact hash map of counts plus a min-heap of size K.** For each article we keep a count. Next to it we keep a min-heap holding the current top K. The heap's root is the smallest count that still made the top K. When an article's count goes up, compare it with the root: if it's bigger, it either updates its place in the heap or replaces the root. Each update is O(log K), and K is at most 100, so this is very cheap. The memory cost is the hash map, which grows with the number of distinct keys.

**Great solution (at much larger key spaces): Count-Min Sketch plus a min-heap.** A Count-Min Sketch is a small 2D array of counters, say 4 rows by 100,000 columns, with one hash function per row. To add a view for an article, hash it with each row's hash and increment that cell in each row. To estimate a count, read the same 4 cells and take the minimum.

```text
add(id):      for r in 0..d: table[r][h_r(id) % w] += 1
estimate(id): min over r of table[r][h_r(id) % w]
```

Collisions only ever add to a cell, so the estimate can be too high but never too low. Taking the minimum across rows picks the row with the fewest collisions. Memory is fixed no matter how many distinct articles exist. You keep the min-heap of size K next to it, using the sketch's estimate as the count, and you store real ids only for the K items in the heap.

The trade-off: popular items get accurate counts (their real count dwarfs the collision noise), but an article near the cutoff could be ranked slightly wrong because a collision inflated it. For a trending box that is acceptable. And since our article count is modest, I'd keep the sketch as the answer to "how would this change at 100x the keys" rather than the default.

One more thing about scale: with Kafka partitioned by article id, each Flink task only sees its own slice of articles, so it can only produce a partial top K. A final merge step takes each task's local top K and merges them. That merge is correct because any article in the global top K must also be in the top K of the partition that owns it.

## What happens when one story goes viral?

This is the hot key problem. Partitioning by article id is great until one article gets 30% of all traffic. Then one Kafka partition and one Flink task do 30% of the work while the rest sit idle, and that task falls behind.

**Bad solution: hope it doesn't happen.** It will. Breaking news is exactly when the trending box matters most.

**Good solution: pre-aggregation at the View Service.** Already covered in the ingest section. It turns a flood of `+1` events into a trickle of `+n` messages, which removes most of the hot key pressure before Kafka ever sees it. For most viral spikes this alone is enough.

**Great solution: two-stage aggregation with key salting for the really hot ones.** If pre-aggregation isn't enough, split the hot key. Instead of keying by `article_id`, key by `article_id + "#" + (random 0..7)`. The load for that article spreads over 8 partitions and 8 tasks, each counting part of it. A second stage, keyed by the plain `article_id`, sums the 8 partial counts. You only pay the extra hop for articles that are detected as hot (for example, above a rate threshold in the View Service), so normal articles stay on the simple path.

![Pre-aggregation and partial counts per partition, merged into one global top K](/blog/diagrams/top-k-news-hotkeys.svg)

The cost is complexity: a second stage, plus logic to decide which keys are hot. I'd present pre-aggregation as the default and salting as the escalation.

## How do we keep reads fast and the numbers correct over time?

Reads are already the easy part: a precomputed list in Redis, a stateless Top-K Service, and a CDN with a short TTL in front. Redis is a single point of interest though, so I'd run it with a replica, and I'd have the Top-K Service keep the last good list in memory. If Redis or the pipeline is down, readers get a list that's a few minutes old instead of an empty box. That is the availability-over-consistency choice from the requirements, made concrete.

Correctness over time is the more interesting question. The streaming path takes shortcuts: approximate counts if we used a sketch, up to a few seconds of lost pre-aggregated views on a crash, events that arrive late after their minute bucket closed.

**Good solution: handle late events with watermarks.** Flink lets you say "wait up to 30 seconds for late events before closing a minute bucket". That fixes most late data from slow clients, at the cost of 30 seconds more delay.

**Great solution: batch reconciliation (the lambda pattern).** Kafka also archives every raw event to S3 as Parquet files (Kafka Connect does this). An hourly Spark job reads them and recomputes exact counts for the hour, day and month buckets, then overwrites what the streaming path produced. The stream gives you fresh, approximately right answers within a minute. The batch job makes them exactly right within an hour or two. The month and all-time lists, which barely change minute to minute, can come almost entirely from the batch side.

![Full design: the stream path keeps lists fresh, the batch path makes them exact](/blog/diagrams/top-k-news-full.svg)

The trade-off is running two pipelines that must agree on what a "view" is. If the batch job deduplicates sessions and the stream doesn't, the numbers jump every hour. I'd share the counting logic between them, or keep the stream side deliberately simple and let batch be the source of truth. If the interviewer pushes on maintaining two codebases, the alternative is a kappa-style setup: a single Flink job that can reprocess the Kafka history from scratch when the logic changes, if retention allows it.

Extending to "trending by region" or "by topic" is now just a wider key: count by `(region, article_id)` and build one top-K list per region. Same pipeline, more lists.

# What Is Expected at Each Level

**Mid-level.** I'd expect a working design: views go through a queue instead of hitting the database directly, counts are bucketed by time, and the top-K list is precomputed and cached instead of sorted per request. Knowing that a heap keeps top K cheaply is a good sign. The interviewer will guide the deep dives.

**Senior.** You should drive the design toward the hard parts yourself: why tumbling buckets beat Flink sliding windows for long windows, partitioning by article id and why that makes local counting possible, pre-aggregation for hot keys, and a clear answer on freshness versus accuracy. You should mention Count-Min Sketch and be honest about when it's actually needed.

**Staff+.** Here I'd expect you to reason about the whole system's failure modes and costs. What happens when Flink lags by ten minutes, how late data is handled, why the stream and batch paths need the same definition of a view, and whether lambda or kappa is the better fit for this team. Also good judgment about what not to build: for a few million articles, exact counts might be simpler and good enough, and saying that is a staff-level answer.

That wraps up the series: a news feed, Google Docs, a payment system, a rate limiter, and now top-K. Different problems, but the same moves keep showing up: precompute what is read often, put a log between fast writers and slow work, and pick consistency or availability on purpose.

# Credit

This walkthrough follows the structure of [Hello Interview](https://www.hellointerview.com)'s delivery framework and their breakdown of the top-K problem ([read theirs](https://www.hellointerview.com/learn/system-design/problem-breakdowns/top-k)). Their guides are the best I've found for practicing these problems, and I'd recommend reading the original alongside this one. The diagrams were drawn for this post.
