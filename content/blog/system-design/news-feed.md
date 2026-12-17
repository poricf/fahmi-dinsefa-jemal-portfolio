---
title: System Design: Social Media News Feed
summary: Designing a Facebook-style news feed: follow people, post, and scroll a feed of the people you follow. The interesting part is fan-out, and what to do when one account has fifty million followers.
tags: System Design, Caching, Fan-out, Kafka, Redis
date: Nov 13, 2026
order: 1
---

A news feed looks like the simplest product on the internet. You follow people, they post, you scroll. Underneath it is one of the classic scaling problems: every post has to reach every follower, and every feed load has to gather posts from hundreds of people in under half a second.

What makes it a good interview question is that the naive design works fine on a laptop and falls over in two very different ways at scale. Reads get too slow if you compute the feed on demand, and writes explode if you precompute it for everyone. The answer is a mix of both, and getting there is the whole conversation.

I'll walk through it the way I'd do it on a whiteboard, following Hello Interview's [delivery framework](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery): requirements, entities and API, a simple design that works, then deep dives where the real scaling problems live.

# Understanding the Problem

## Functional Requirements

Core requirements:

1. Users should be able to create posts.
2. Users should be able to follow (and unfollow) other users.
3. Users should be able to view a feed of posts from the people they follow, newest first.
4. Users should be able to page through their feed, scrolling back as far as they want.

Below the line (out of scope):

- Likes, comments and shares.
- Ranking the feed with a model. I'll stick to reverse chronological order.
- Private accounts and per-post privacy settings.
- Media upload (images and video go to a blob store plus CDN, a separate design).

I keep ranking out on purpose. Ranked feeds still need the same candidate-gathering machinery underneath, so solving chronological well is the foundation either way.

## Non-Functional Requirements

1. Scale: around 1 billion users, a few hundred million daily actives. Following is unbounded in one direction: a user can be followed by tens of millions of accounts.
2. Latency: loading a page of the feed should take under 500ms at p99.
3. Availability over consistency: if a new post shows up in a follower's feed a few seconds late, nobody notices. If the feed fails to load, everybody notices. So I'll accept eventual consistency for feed contents, with a target of about a minute for a post to propagate.
4. Read-heavy: people scroll far more than they post. I'll assume reads outnumber writes by at least 100 to 1, which pushes work toward the write path.

Out of scope:

- Spam and abuse detection.
- Strict ordering across authors (two posts made in the same second can appear in either order).

# The Set Up

## Core Entities

- **User**: an account, the thing that posts and follows.
- **Post**: author id, content, created_at.
- **Follow**: an edge from follower to followee. Directed, so it's not a mutual friendship.
- **Feed**: the ordered list of post ids a given user should see. It is derived data, but naming it now matters, because later we'll decide to store it.

## API

```text
POST   /posts                    { content }            -> { post_id }
PUT    /users/{id}/followers                            -> 200
DELETE /users/{id}/followers                            -> 200
GET    /feed?cursor={c}&limit=20                        -> { posts: [...], next_cursor }
```

The current user never appears in a body or path. It comes from the auth token the gateway validates, so nobody can post or follow as someone else by editing a request. Following is a `PUT` on the target's followers collection because it's idempotent: following someone twice should be a no-op, not an error and not a duplicate edge.

The feed takes a `cursor`, not a page number. I'll explain why in the deep dives; for now, it's the token the client sends back to get the next page.

# High-Level Design

## 1) Users can create posts and follow other users

These two are simple, so I'd do them together. A client talks to an API gateway (auth, rate limiting, routing), which forwards to a stateless Post Service and a stateless Follow Service. Stateless means I can run as many copies behind a load balancer as I need.

![Post and Follow services writing to their own tables](/blog/diagrams/news-feed-follow-post.svg)

For storage I'd pick DynamoDB (Cassandra would also work). The access patterns are simple key lookups and range scans, the data is huge, and I don't need joins. The key design is what matters:

- **Posts**: partition key `author_id`, sort key `created_at` (plus post id to break ties). "Recent posts by this author" is then a single range query.
- **Follows**: partition key `follower_id`, sort key `followee_id`. "Who do I follow" is one query. A global secondary index flipped the other way (`followee_id` then `follower_id`) answers "who follows this person", which we'll need very soon.

## 2) Users can view a feed of people they follow

The first version I'd draw is fan-out on read. When a user opens their feed, the Feed Service asks the Follows table who they follow, then asks the Posts table for recent posts from each of those people, merges by time, and returns the top 20.

![Naive feed: look up followees, then query posts per followee](/blog/diagrams/news-feed-read-naive.svg)

It's correct, and I'd say so. Then I'd point at the problem: if I follow 500 people, that's 500 queries per page load. Even run in parallel, the p99 of 500 calls is the p99 of the slowest one, and at a few hundred million daily users refreshing their feeds, that's an enormous amount of repeated work. Almost every feed load recomputes something that barely changed since the last one.

## 3) Users can page through their feed

Pagination in the naive design is awkward too. To get page 2, I'd have to re-run the whole merge and skip the first 20, or remember per-followee positions. Both are bad. Fixing feed reads properly is the first deep dive, and it also gives us clean pagination.

So, the honest summary of the high-level design: writes are fine, reads work but won't hold up. That's exactly where I'd want the interview to go next.

# Potential Deep Dives

## How do we make loading the feed fast?

**Bad solution: fan-out on read with more caching.** Keep the naive design and cache each author's recent posts in Redis. This helps (the per-author queries hit memory instead of disk), but the Feed Service still does hundreds of lookups and a big merge on every request. It doesn't change the shape of the problem.

**Good solution: precompute feeds on write.** Flip the work around. When someone posts, find their followers and push the post id into each follower's feed. Reading a feed is now one lookup: "give me the first 20 ids of my feed". Since reads outnumber writes 100 to 1, doing the work once per post instead of once per read is the right trade.

The catch is doing it synchronously. If the Post Service writes to every follower's feed before returning, posting takes as long as the slowest fan-out, and a failure halfway leaves some followers with the post and some without.

**Great solution: asynchronous fan-out through a queue.** The Post Service writes the post to the Posts table and publishes a `post.created` event to Kafka, then returns immediately. A pool of fan-out workers consumes the topic, reads the author's followers from the Follows index, and writes the post id into each follower's feed in a Redis cluster.

![Asynchronous fan-out: Kafka and workers build feeds in Redis, reads become one lookup](/blog/diagrams/news-feed-fanout-write.svg)

Some details I'd call out:

- **Feed storage**: one Redis sorted set per user, `feed:{user_id}`, with the post id as member and the timestamp as score. `ZADD` to insert, `ZREVRANGEBYSCORE` to read a page.
- **Bounded size**: trim each feed to the latest ~500 ids with `ZREMRANGEBYRANK`. Nobody scrolls back through 10,000 posts, and an unbounded feed per user would not fit in memory. If someone does scroll past the cached window, I fall back to the slow fan-out-on-read path for that deep page.
- **Ids, not posts**: the feed stores only post ids. The Feed Service hydrates them with one batch get against a post cache (and Posts table behind it). Storing ids means an edited or deleted post is fixed in one place, and the feed cache stays small.
- **Retries are safe**: if a worker crashes mid fan-out, Kafka redelivers the event. Writing the same post id into a sorted set twice is a no-op, so the fan-out is idempotent for free.
- **Inactive users**: there's no point maintaining feeds for people who haven't logged in for a month. I'd skip them during fan-out and rebuild their feed with the slow path when they come back.

Rough capacity check, because here it drives a decision: if 500 ids at ~16 bytes each (id plus score, before Redis overhead) are kept for 300 million active users, that's a few terabytes of feed data. That's a sharded Redis cluster, not one box, and it's why storing ids instead of full posts matters.

## How do we handle users with millions of followers?

This is the question the interviewer is waiting for. Fan-out on write assumes posting is cheap. For an account with 50 million followers, one post means 50 million feed writes. That takes minutes even with many workers, and a few celebrities posting at once can back up the whole fan-out pipeline for everyone else.

**Bad solution: fan out anyway, just add workers.** Scaling the worker pool helps throughput, but the cost per post is still proportional to follower count, and the write volume spikes whenever a famous account posts. The queue lag shows up as normal users' posts arriving late.

**Good solution: pure fan-out on read for everyone.** It avoids the write storm but puts us back to slow reads for every user. We'd be fixing 0.01% of accounts by breaking the other 99.99%.

**Great solution: hybrid push and pull.** Pick a threshold, say 100k followers. Below it, fan out on write as before. Above it, don't fan out at all. Instead:

- Each user keeps a small set of the high-follower accounts they follow. Most people follow a few dozen at most.
- Each celebrity's recent posts are kept in a cache, which is cheap: there are only so many celebrities and they post a handful of times a day.
- At read time, the Feed Service takes the precomputed feed (the push part), pulls the recent posts of the celebrities this user follows (the pull part), and merges them by timestamp.

![Hybrid feed: push for normal authors, pull for high-follower accounts](/blog/diagrams/news-feed-hybrid.svg)

The read is now one feed lookup plus a few dozen cache lookups at most, which is fine. The write path never sees a 50-million follower fan-out.

The trap here is the boundary. An account crossing 100k followers needs to switch modes, and you don't want a gap where their posts are neither pushed nor pulled. I'd store an `is_high_fanout` flag on the user, flip it in one place, and have the read path pull from that account's recent posts as soon as the flag is set, even if some followers still have older pushed copies. Duplicates are removed at merge time by post id.

## How do we deal with hot posts and hot keys?

Even with the hybrid model, a celebrity's post is read by millions of people within minutes. Every one of those reads asks the same cache key for the same post. On a Redis cluster that key lives on one shard, so one node takes the whole spike while the rest sit idle.

**Bad solution: one cache entry per post.** Works until a post goes viral, then the shard holding it saturates its network or CPU and starts timing out, which slows down every other key on that shard too.

**Good solution: replicate hot keys.** Store popular posts under N keys (`post:{id}:0` to `post:{id}:N-1`) so they land on different shards, and have readers pick one at random. This spreads the load N ways. The downside is knowing which posts are hot and invalidating N copies on edit.

**Great solution: a small in-process cache in front of Redis, plus read replicas.** Each Feed Service instance keeps a tiny LRU of post objects with a short TTL, a few seconds. A viral post gets served from memory on every instance after the first miss, and Redis sees one request per instance per few seconds instead of millions. Combine that with Redis read replicas for the post cache and the hot-key problem mostly disappears. The trade-off is a few seconds of staleness on edits, which I'm happy to accept given the requirements.

The same idea applies to the celebrity recent-posts cache from the previous section, since every follower of a big account reads it.

## How do we paginate the feed correctly?

**Bad solution: offset pagination.** `?page=2` or `?offset=20` breaks on a live feed. If three new posts arrive between page 1 and page 2, every item shifts down by three, and the user sees the last three posts of page 1 again. And an offset into a merged push-and-pull feed doesn't map to anything stable.

**Great solution: cursor pagination on time.** The cursor encodes the position of the last item returned: its timestamp and post id (the id breaks ties). The next request asks for posts strictly older than that, from both the precomputed feed (`ZREVRANGEBYSCORE feed:{user} (cursor_ts -inf LIMIT 0 20`) and the celebrity pull. New posts at the top don't move anything, so pages never repeat or skip.

I'd make the cursor opaque to the client, just a base64 string, so I can change what's inside it later (for example, to add a separate position for the pull part) without breaking apps. Refreshing the top of the feed is the same call with no cursor.

## How does the system scale for reads?

Putting it together, here's the full design.

![Full design: write path through Kafka to fan-out workers, read path through Feed and Post caches](/blog/diagrams/news-feed-full.svg)

Every service is stateless and scales horizontally behind the gateway. The pieces that hold data each scale on their own key:

- **Feed Cache**: a Redis cluster sharded by `user_id` with consistent hashing, so adding nodes moves only a fraction of keys. Each shard has a replica. If a feed is lost anyway, it can be rebuilt from the Follows and Posts tables using the slow path, so Redis here is a cache, not the source of truth.
- **Posts and Follows**: DynamoDB partitioned by author and follower, which spreads load naturally. A few very large follower lists are paged through by the fan-out workers rather than read at once.
- **Kafka**: partitioned by author id, so posts from one author are processed in order. Adding partitions and workers raises fan-out throughput.

If I had to pick the one metric to watch, it's fan-out lag: the time between a post being written and the last follower feed being updated. It tells you whether the write path is keeping up long before users complain.

# What Is Expected at Each Level

**Mid-level**: I'd expect a clean set of requirements, sensible entities and API, and a working high-level design, including the naive fan-out on read. With some prompting, they should see why it's slow and get to precomputing feeds in a cache. The celebrity problem might need a hint.

**Senior**: Should get to fan-out on write without help and explain why the read-to-write ratio justifies it. They should raise the high-follower problem themselves and land on a hybrid model, and talk about pagination with cursors and why offsets break on a live feed. Clear reasons for choosing DynamoDB, Kafka and Redis, not just names.

**Staff+**: Should move quickly through the basics and spend time on what makes this hard in practice: the threshold and transition between push and pull, hot keys, feed rebuilds for returning users, what's a cache versus a source of truth, and which metrics (fan-out lag, cache hit rate, p99 per stage) show the system is healthy. I'd also expect them to say what they'd cut for a first version.

# Credit

This walkthrough follows the structure of [Hello Interview](https://www.hellointerview.com)'s delivery framework and their breakdown of the Facebook News Feed problem ([read theirs](https://www.hellointerview.com/learn/system-design/problem-breakdowns/fb-news-feed)). Their write-ups are some of the clearest system design material out there, and the framework is what I use when I practice. The explanation and wording here are my own, and the diagrams were drawn for this post.
