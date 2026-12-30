---
title: Backend 101
summary: For anyone who has been reading about backend here and there and is still confused. One small app, and the problems you will actually face while it grows.
tags: Backend
date: Aug 1, 2025
order: 0
---

I'm writing this blog for anyone who has been reading about backend here and there and is still confused. Even if you are already a backend engineer but really lost yourself, haha, this is for you too. If you are just starting, you can still follow, but don't worry if some words are new.

I have been learning since 2021 and I still am, and I was really struggling. There are a lot of resources out there, but you know, either they teach you only CRUD, or they are language specific, or they only have certain concepts, and some of them won't teach you what you will actually face.

I took a real-time backend systems course from EPIC Institute of Technology, and it plays a big role in this blog. My classes at Adama Science and Technology University are in here too: Networking, Distributed Systems, and Special Topics in CSE. You will see Networking when two computers have to talk, and Distributed Systems when one server is not enough anymore. I also learned a lot from the Backend from First Principles series by Sriniously on YouTube. I have also read books and open source code, and some of this is from experience. And now AI is also coming. I believe the language is not going to matter that much, but transferable skills are important.

So I don't want to go topic by topic. We will start with one small app and keep growing it, and every part starts from a problem you will actually face. The tools come after that, when we need them. This is the plan.

## 1. I have data, where do I put it?

I start here because everything we do is related to data. At the end of the day, backend is querying data and processing it. So what is a table, a row, a column, and how do you write a query to get back what you saved. Also SQL or NoSQL, and how to choose without following the hype. Only the basics for now. We will come back to databases when the app starts hurting.

## 2. Now someone wants that data

The data is there, but how does a client ask for it? First, how do two computers even talk? DNS finds the server. Then TCP makes sure everything arrives and in order, while UDP is lighter but doesn't promise that, so when do you use which? On top of that comes the HTTP protocol, HTTPS to keep it private, routing, and the error codes.

The app and the client can be written in different languages, so they need a format they both understand. Most of the time that is JSON. It is easy to read, but it is not always the fastest, so we will also see when a binary format is better.

Then we build the CRUD, but properly. You can't send a million rows at once, so pagination (offset or cursor), sorting and filtering. And before writing the code, agree on what the API looks like. That is API-first development, with the OpenAPI standard, Swagger and Postman.

## 3. People will send you garbage

Wrong types, null values, dates in a strange format, or a value that has the right type but makes no sense. So we validate: types, JSON schema, fields that depend on each other, conditional and chained validation. Then we transform: type casting, normalization, sanitization.

Validating on the client side is for the user experience, validating on the server is for safety, and you need both. Some checks can even happen at the gateway, before your code runs. Some of the garbage is an attack, like SQL injection. And when you say no, handle it gracefully and don't expose too much in the error.

## 4. Not everyone should see everything

Who is this user, and what are they allowed to do? That is authentication and authorization. Sessions, cookies, tokens, JWT, OpenID Connect and MFA for the first one, RBAC and ABAC for the second one. Under it there is hashing and some cryptography, because you are holding sensitive info.

Then someone will try to break it. CSRF, broken auth, too many requests so you need rate limiting (token bucket, sliding window), and audit logging so you know who did what. The edge cases are where it hurts, like consistency when you remove someone's access but their old token still works, so we go through them with the principles of secure design.

## 5. My code is becoming a mess

At some point everything is in one file and you are afraid to touch it. So separation of concerns: MVC, the presentation layer, the business logic layer and the data access layer.

Some things repeat in every request, like auth, logging, CORS, CSP, compression, parsing the data and handling errors. That is what middleware is for, before and after the response, and the order of the chain matters. The request context carries the user info and the metadata along the way, with timeouts, and you should keep it lightweight.

And how do you change things without fear? Tests. TDD, integration, regression and user acceptance testing. Also maintainability, because lines of code don't tell you if the code is good.

## 6. It was fast, now it is slow

Slow can mean two things, one request takes long (latency) or you can't handle many of them (throughput). So first find the bottleneck, don't guess. Performance and stress testing help here. A lot of the time it is the database, so this is where we come back to it: indexing, query optimization, proper use of joins, lazy loading and batches. Is the ORM helping you or hiding the slow query? And sometimes it is not the database, it is a memory leak.

When one database is not enough, you add read replicas for the reads, and then sharding, which is splitting the data itself. But a replica can be a little behind, so sometimes a user saves something and doesn't see it. That is eventual consistency, and you should know when it is okay and when it is not.

Then caching, so you don't run the same heavy query again and again. In the browser, on the server, in memory, in the database, or in Redis with its persistence, and a CDN for static assets. When to write and when to read, so write-behind, write-back and read-through. What to throw away, so LRU, LFU and TTL. The cache levels, cache hit and cache miss, and invalidation, so users don't see old data. Also hot keys, when everyone is asking for the same thing.

And when searching in the database is not enough, Elasticsearch. What is happening behind the scenes with segments and shards, relevance score and boosting, fuzzy search, the type-ahead experience, and Kibana.

## 7. Two people did it at the same time

Two requests change the same data at the same moment, which one wins? That is a race condition. Transactions, locks, and data integrity with things like foreign keys. Also migrations, because the tables will change while people are using them.

And sometimes it is the same person. They click pay twice, or the network drops and the app tries again. Did you just charge them two times? This is what an idempotency key is for. The client sends the same key with the retry, and the server knows it already did this one.

Then concurrency in your own code, and how it is different from parallelism. It depends on what the task is waiting for, so IO bound vs CPU bound.

## 8. The user should not wait for this

Sending an email, calling a 3rd party or a heavy computation should not block the response. So you return, and trigger a background job. A producer puts it in the queue and a consumer picks it up, with something like Kafka or RabbitMQ. Sometimes one event has to reach many places, which is pub/sub and fan-out. Some tasks depend on others, so chains and task groups, and when one fails you retry, but wait a bit longer each time (backoff). The same job can run twice, so idempotency again. Some jobs run on a schedule, like DB backups, data synchronization, cleaning logs and caches, or clearing the data of a user.

Sometimes you are the one waiting for another system. You can keep asking, which is polling, or they can call you back, which is a webhook. We will look at the payload, the retries, testing it on your machine with ngrok, and real ones from GitHub and Slack.

And some things are too big or never stop. Large files, so object storage, chunking and streaming. Real-time, so WebSocket, or server-sent events when only the server is talking.

## 9. It broke and I don't know why

There are different types of errors. Some you can handle, some are fatal, and you want to know about them early, before the user tells you. When one part is down the rest should keep working, which is graceful degradation. So timeouts, circuit breakers, and finding the single point of failure before it finds you.

To know what happened you need the 3 pillars of observability: logs, metrics and traces. Structured logging, Sentry for the errors, Grafana for monitoring, alerts by email or Slack. But the alerts should be meaningful, or you will start ignoring them. And be careful what you log, for security and compliance.

## 10. It works on my machine

Now get it to a real server and keep it there. The 12 factor principles are a good guide for this. Config first: env variables, command line flags, static files, and where to keep the sensitive ones.

Then the DevOps side, and DevSecOps. Version control, CI/CD pipelines, infrastructure, Docker containers, and Kubernetes when you really need it. Rolling deployment, so users don't notice a new version. That only works with graceful shutdown, so signal handling and the steps to stop without losing requests.

And when more people come, scaling. Vertical is a bigger server, horizontal is more servers. For more servers you need a load balancer in front, and your app should be stateless so any server can answer. Then the hard choices: when the network between your servers breaks, do you stay available or stay consistent? That is the CAP theorem. And whether you need microservices or not.
