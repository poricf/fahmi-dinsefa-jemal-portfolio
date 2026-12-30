---
title: System Design: Google Docs
summary: Designing a collaborative editor where many people type into the same document at once and see each other's edits and cursors live. OT vs CRDT, routing every editor of a doc to one server, and storing operations without the log growing forever.
tags: System Design, Real-Time, WebSockets, OT, CRDT
date: Dec 26, 2025
order: 2
---

Google Docs looks like a text box with a save button you never have to press. The hard part only shows up when two people type into the same paragraph at the same moment, and both of them expect to end up looking at the same document.

That is what makes it a good interview question. Most of the design is ordinary CRUD. One part, merging concurrent edits, is a real distributed systems problem, and everything else (how you route connections, how you store data, how you handle offline users) bends around the answer you pick there.

I'll follow Hello Interview's [delivery framework](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery): requirements, entities, API, a high-level design built one requirement at a time, then deep dives. The diagrams grow the same way they would on a whiteboard.

# Understanding the Problem

## Functional Requirements

Core requirements:

1. Users should be able to create a new document.
2. Users should be able to edit a document concurrently with other users.
3. Users should be able to see other users' edits in real time.
4. Users should be able to see other users' cursors and who is currently in the document.

Below the line (out of scope):

- Sharing UI and fine-grained permissions (I'll assume a simple ACL exists).
- Rich formatting, images, tables, comments and suggestions.
- Version history browsing (though the storage design will make it cheap later).
- Search across documents.

## Non-Functional Requirements

1. Edits should show up for other editors fast: under ~100-200ms for people in the same region. Anything slower and typing together feels broken.
2. Eventual consistency between editors, but every editor must converge to exactly the same document once edits stop. Convergence is not negotiable; a doc that silently differs between two screens is the worst bug this product can have.
3. Durability: once the server acknowledges an edit, it must not be lost.
4. Scale: hundreds of millions of documents, millions of concurrent editing sessions. Most documents have one editor at a time, and I'd cap a single document at around 100 concurrent editors (more than that can join read-only).
5. High availability for opening and reading documents. For live editing of one doc, I'm fine with a few seconds of reconnect if the server holding it dies.

Out of scope:

- Multi-region active-active editing of the same document.
- Compliance features like retention policies and audit logs.

The cap in point 4 matters more than it looks. Because one document has a small, bounded number of editors, the whole live state of a document fits comfortably on one machine. That is the assumption that makes the rest of the design simple.

# The Set Up

## Core Entities

- **Document**: id, title, owner, created_at, plus the version of its latest snapshot.
- **Editor**: a user with access to a document (owner, editor, viewer).
- **Operation**: one change to the document, like "insert 'x' at position 14" or "delete 3 characters at position 20", tagged with the document version it was made against.
- **Snapshot**: the full document content as of some version.
- **Cursor / presence**: which user is in the doc and where their cursor is. Short-lived, never stored.

## API

Creating and listing documents is plain REST. Editing is not request/response at all: it is a stream of small messages in both directions, so it goes over a WebSocket.

```text
POST /docs                          { title } -> { docId }
GET  /docs/{docId}                  -> { title, snapshot, version }

WS   /docs/{docId}/connect

client -> server
  { type: "insert", version: 12, pos: 14, text: "x" }
  { type: "delete", version: 12, pos: 20, len: 3 }
  { type: "cursor", pos: 15 }

server -> client
  { type: "ack", version: 13 }
  { type: "op",  version: 13, op: {...}, userId }
  { type: "presence", users: [{ userId, pos }] }
```

The user id is never in a body. It comes from the auth token checked at the gateway and at WebSocket upgrade time, so a client can't type as someone else. The `version` on every operation is the important field: it tells the server what state of the document the client was looking at when it made the edit. Without it, the server has no way to know which edits the client hadn't seen yet.

# High-Level Design

## 1) Users can create a new document

This one is boring on purpose. The client calls the gateway, a stateless Document Service writes a row to Postgres with the owner and an empty ACL, and returns the id.

![Creating a document is a plain write to a metadata store](/blog/diagrams/google-docs-create.svg)

Postgres is a good fit here: document metadata and ACLs are relational (users, docs, roles), the write rate for creating docs is low, and I want transactions when I change permissions. The document content does not live in this row. Content is going to be a stream of operations, which has very different access patterns, so I keep it separate from the start.

## 2) Users can edit a document concurrently

The naive version: send the whole document on every save, last write wins. Two people type at the same time, one of them loses their work. Locking the doc (or a paragraph) while one person types fixes the data loss but kills the product.

So the client sends operations, not documents. When I type "x", the client sends "insert 'x' at 14, based on version 12". The interesting question is what happens when two operations based on version 12 arrive. Say the doc is `abc`:

- Alice inserts `X` at position 1, wanting `aXbc`.
- Bob, at the same moment, inserts `Y` at position 2, wanting `abYc`.

If the server applies Alice's op first and then applies Bob's op as written, Bob's `Y` lands at position 2 of `aXbc`, giving `aXYbc`. Bob wanted his `Y` after the `b`, and now it is before it. Worse, if Alice's own client applies the ops in the other order, she ends up with a different string than Bob. The two screens diverge.

This is exactly what Operational Transformation (OT) solves. The server keeps one ordered log of operations per document. When Bob's op arrives saying "I was at version 12" and the server is already at 13 (because Alice's op got in first), the server transforms Bob's op against every op he hadn't seen. Alice inserted one character at position 1, which is before Bob's position 2, so Bob's insert shifts right by one: `insert Y at 3`. Applied to `aXbc` that gives `aXbYc`, which is what both people intended.

```text
transform(insert(p1, s1), against insert(p2, s2)):
  if p2 < p1 or (p2 == p1 and otherUser < thisUser):
      return insert(p1 + len(s2), s1)
  return insert(p1, s1)
```

The tie-break on equal positions (by user id, or by server order) is what keeps everyone consistent when two people insert at the exact same spot. Deletes need their own cases (insert vs delete, delete vs delete, overlapping ranges), and that is where most of the bugs in real OT implementations live.

![Editors send ops against a version; the server orders, transforms and broadcasts them](/blog/diagrams/google-docs-collab.svg)

So the first real component is a Document Service that holds WebSocket connections. For each document it keeps the current version and recent ops in memory. When an op comes in it checks the ACL, transforms the op against anything newer than its base version, appends the result to an operations log with the next version number, acks the sender, and broadcasts it to everyone else.

For the operations log I'd use Cassandra (or DynamoDB), partitioned by `doc_id` and clustered by `version`. The access pattern is append to the end of one document's log and read a range of it back, which is exactly what a wide-row store is good at, and it handles a huge write volume across hundreds of millions of documents without me sharding Postgres by hand.

The client side has a matching piece of logic. Alice's client applies her own `X` immediately (optimistic local apply, otherwise typing would lag by a round trip) and keeps it as "pending" until the ack arrives. If an op from someone else arrives in the meantime, her client transforms that incoming op against her pending ones before applying it. That is the standard client/server OT model (the one Jupiter and Google Wave used): each client only ever has one conversation, with the server, so transforms stay simple.

## 3) Users can see other users' edits in real time

Most of this already falls out of requirement 2: the server broadcasts each accepted op over the open WebSocket. The new problem is scale. One server can't hold every document, so I'll have many collab servers, and that creates a trap.

The trap is putting Alice on server 1 and Bob on server 2 for the same document. Then neither server owns the order of operations, and I'm back to needing a distributed lock or a pub/sub hop on every keystroke. OT in this form needs exactly one place that decides "this op is version 13".

The fix is to route every connection for a given document to the same server. The WebSocket router hashes `doc_id` onto a consistent hash ring of collab servers. The ring membership lives in ZooKeeper or etcd: servers register and heartbeat, the router watches for changes. All editors of doc 42 land on server 1, doc 7 lands on server 2.

![Every editor of a document is routed to the server that owns it](/blog/diagrams/google-docs-routing.svg)

This is the right trade because of the cap I set earlier. A single document has at most ~100 editors and maybe a few hundred ops per second at peak, which one process handles easily. What I scale horizontally is the number of documents, and consistent hashing spreads those evenly, while moving only a small slice of documents when a server joins or leaves.

## 4) Users can see other users' cursors and presence

Cursor position changes constantly and is worthless a few seconds later. So it should never touch a database.

Since every editor of a doc is already on the same collab server, presence is just an in-memory map on that server: `doc_id -> { userId: cursorPos, lastSeen }`. Clients send cursor updates (throttled to a few per second), the server broadcasts them to the room, and drops a user when their socket closes or goes quiet for a few seconds. If the server dies, presence is lost, and that is fine: clients reconnect and re-announce themselves within seconds.

One subtle point: a cursor position is itself a position in the text, so when someone inserts text before my cursor, my cursor has to move. The cheap way is to transform cursor positions through incoming ops on each client, the same way pending ops are transformed. That keeps cursors from drifting without making them part of the durable log.

Putting it all together, with the snapshot and compaction pieces from the deep dives below:

![Full design: REST for metadata, WebSockets routed by doc id for editing, ops log plus snapshots for content](/blog/diagrams/google-docs-full.svg)

# Potential Deep Dives

## Should we use OT or CRDTs to merge concurrent edits?

This is the question the interviewer is waiting for, so I'd give both sides honestly.

**Good solution: Operational Transformation with a central server.** This is what I built above. Ops are positions in the text, the server picks a total order, and concurrent ops get transformed against each other. The strengths: ops are tiny, the document is a plain string, and the central server makes the hard cases (who wins at the same position) trivial to decide. The challenges: transform functions are notoriously hard to get right once you add deletes, formatting and structure, and OT basically requires that central server. Peer-to-peer OT exists but has a long history of subtle correctness bugs.

**Good solution: CRDTs.** A sequence CRDT (RGA, or what libraries like Yjs and Automerge implement) gives every character a unique id, like `(siteId, counter)`, and describes an insert as "put this after the character with id X" instead of "at position 14". Deletes leave tombstones. Because ops refer to ids, not positions, they commute: any replica that applies the same set of ops, in any order, ends up with the same document. In my example, Alice's `X` is "after `a`" and Bob's `Y` is "after `b`", so there is nothing to transform. The challenges: every character carries metadata, tombstones accumulate, and documents can be several times larger in memory than the raw text unless you compact (Yjs is quite good at this now).

**Great solution: pick based on the product, and say why.** For Google Docs specifically, with a server that is always in the loop and a single owner per doc, I'd stay with OT (that's also what Docs itself has used historically). The central server already exists for auth and persistence, so OT's main weakness costs me nothing, and I get a compact log. If the product needed long offline sessions or peer-to-peer sync (think Figma-like local-first apps or a notes app), I'd switch to a CRDT, because merging arbitrary histories without a coordinator is exactly what CRDTs are for. The point in the interview is not to name a winner, it's to tie the choice to the routing design: OT is why I need one owner per document.

## How do we route all editors of a document to one server, and what happens when it dies?

**Bad solution: round-robin load balancing plus pub/sub.** Every server can accept any document, and servers publish each op to a Redis channel per doc. Now two servers can assign version 13 to different ops at the same time, so you need a distributed lock or a database compare-and-set per keystroke. That's slow and fragile.

**Good solution: sticky routing by hash of doc id.** A fixed `hash(doc_id) % N` gets all editors to the same server. The challenge: when N changes, almost every document moves, which means a reconnect storm across the whole fleet.

**Great solution: consistent hashing with a coordination service.** Collab servers register in ZooKeeper or etcd, which holds the ring. The router (or a thin connection layer) looks up the owner for each doc. When a server joins, only the documents in its arc move. When a server dies, its heartbeat expires, its arc is reassigned to the next server on the ring, and clients reconnect. The new owner loads the latest snapshot plus the ops after it from storage, and every client resends its pending (unacked) ops with their base version. Since only acked ops were ever in the log, nothing durable is lost, and the pending ops get transformed like any late op.

Two details I'd mention. First, during a handover there is a short window where the old owner may still think it owns the doc, so I'd use a fencing token: each ownership change bumps an epoch, and the ops log rejects appends with an old epoch (a conditional write in Cassandra or DynamoDB). Second, a very hot document (a company all-hands doc) can't be split across servers in this design, which is the reason for the per-doc editor cap; extra people join as read-only viewers fed from a fan-out tier.

## How do we store documents so the operation log doesn't grow forever?

**Bad solution: store only the full document, overwrite on every edit.** Simple to read, but every keystroke rewrites the whole doc, you lose history, and you can't let a reconnecting client catch up from "version 12" because version 12 no longer exists.

**Good solution: store only operations.** The log is the source of truth, history and undo come for free, and catching a client up is "give me ops after version N". The challenge: opening a document that has been edited for two years means replaying millions of ops. That's way too slow for a page load.

**Great solution: operations plus periodic snapshots.** A compaction worker watches each doc's log. Every N ops (say every 1,000, or after a doc goes idle), it loads the latest snapshot, applies the newer ops, and writes a new snapshot to S3 tagged with its version, then records that version in the document's metadata row. Opening a document becomes: load the snapshot, then load and apply only the ops after it from Cassandra.

![Opening a doc reads the latest snapshot plus the ops after it; a worker folds ops into new snapshots](/blog/diagrams/google-docs-snapshots.svg)

Old ops can then be moved to cheap cold storage or deleted, depending on how much version history the product promises. The snapshot write is idempotent (same version, same content), so if the worker crashes midway it just runs again. The collab server never blocks on compaction; it keeps appending while the worker trails behind.

## How do we support offline editing?

**Bad solution: block editing when the connection drops.** Safe, but anyone on a train hates the product.

**Good solution: queue ops locally and replay them on reconnect.** The client keeps typing, stores its pending ops in IndexedDB along with the version they were based on, and sends them all when it comes back. The server transforms them against everything that happened in the meantime. This works for short gaps. The challenge is long gaps: if I edited a paragraph for two hours offline and someone else deleted that paragraph, OT will still converge, but the result may not be what either of us expected, and the server has to transform a large batch against a large history in one go.

**Great solution: bound it, and be honest about it.** Keep the queue-and-transform approach, but give the client the snapshot version it started from, cap how far behind a client can be (beyond that, the server sends a fresh snapshot and the client rebases its local ops onto it, like a git rebase), and surface conflicts in the UI when they touch the same region. If offline-first were a core requirement rather than a nice-to-have, this is the point where I'd revisit the first deep dive and move to a CRDT, since merging long divergent histories is its home turf.

## How do we keep presence cheap at scale?

**Bad solution: write cursor positions to the database.** Millions of tiny writes per second for data nobody will ever read again.

**Good solution: Redis pub/sub per document.** Works if editors of one doc could be on different servers, but in this design they aren't, so it adds a network hop for nothing.

**Great solution: keep presence in memory on the doc's owner server.** It is ephemeral by nature, it already has the right home, and losing it on a crash only costs a few seconds of missing cursors. Throttle cursor messages on the client, batch presence broadcasts on the server (send the whole room's cursors every 50-100ms instead of one message per move), and you avoid presence traffic dwarfing the actual edits.

# What Is Expected at Each Level

**Mid-level**: Get to a working design: REST for metadata, WebSockets for edits, a log of operations instead of whole-document saves. Recognise that two concurrent edits are a problem and know that OT or CRDTs exist to solve it, even if the details are thin. With some prompting, realise that editors of one doc should talk to the same server.

**Senior**: Walk through a concrete concurrent-edit example and show how the transform fixes it. Explain why OT pushes you toward a single owner per document and design the routing for it with consistent hashing. Have a clear story for snapshots plus ops, and for what happens on reconnect. Treat presence as ephemeral without being told.

**Staff+**: Compare OT and CRDTs on real trade-offs (metadata overhead, tombstones, the need for a coordinator, offline support) and tie the choice to product requirements. Handle ownership handover properly with fencing tokens and resent pending ops. Talk about hot documents, read-only fan-out, and how long offline sessions change the answer. Drive the conversation toward the parts that are actually hard instead of spending time on CRUD.

# Credit

This walkthrough follows the structure of [Hello Interview](https://www.hellointerview.com)'s delivery framework and their breakdown of Google Docs ([read theirs](https://www.hellointerview.com/learn/system-design/problem-breakdowns/google-docs)). Their breakdowns are some of the clearest system design material around, and the way they build a design up one requirement at a time is how I wanted to practise these problems. The writing and examples here are my own take, and the diagrams were drawn for this post.
