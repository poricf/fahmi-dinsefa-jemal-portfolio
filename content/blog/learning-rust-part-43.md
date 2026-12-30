---
title: Learning Rust: Part 43 - Actors and Channels in Tokio
summary: Tokio's four channels (mpsc, oneshot, broadcast, watch), the actor pattern where one task owns the state, and shutting everything down gracefully.
tags: Rust, Async, Tokio
---
Last week I built futures and a waker by hand. This week I went back up to Tokio, but with new eyes. When a task waits on a channel, I now know it returned `Pending` and stored a waker, and the sender's `send` is what wakes it.

In Part 14 I used `std::sync::mpsc` with threads. Tokio has async channels, and there are four kinds. Then I used them for the pattern that changed how I structure async code: **actors**.

All the code here needs Tokio in `Cargo.toml`:

```toml
[dependencies]
tokio = { version = "1", features = ["full"] }
```

# The Four Channels

```rust
use tokio::sync::{broadcast, mpsc, oneshot, watch};

#[tokio::main]
async fn main() {
    // mpsc: many senders, one receiver, bounded
    let (tx, mut rx) = mpsc::channel::<String>(32);
    for id in 0..3 {
        let tx = tx.clone();
        tokio::spawn(async move {
            tx.send(format!("job {id} done")).await.unwrap();
        });
    }
    drop(tx);
    while let Some(msg) = rx.recv().await {
        println!("{msg}");
    }

    // oneshot: exactly one value, used for replies
    let (reply_tx, reply_rx) = oneshot::channel();
    tokio::spawn(async move {
        let _ = reply_tx.send(42);
    });
    println!("answer: {}", reply_rx.await.unwrap());

    // broadcast: every subscriber gets every message
    let (btx, mut a) = broadcast::channel::<&str>(16);
    let mut b = btx.subscribe();
    btx.send("new post published").unwrap();
    println!("a got: {}", a.recv().await.unwrap());
    println!("b got: {}", b.recv().await.unwrap());

    // watch: only the latest value matters
    let (wtx, mut wrx) = watch::channel("draft");
    wtx.send("published").unwrap();
    wrx.changed().await.unwrap();
    println!("status: {}", *wrx.borrow());
}
```

How I think about them now:

- **mpsc**: a work queue. Many producers, one consumer. It's **bounded** (32 here), so if the consumer is slow, `send().await` waits. That's backpressure for free. The `drop(tx)` matters, same as in Part 14: the loop only ends when every sender is gone.
- **oneshot**: one value, one time. Perfect for "send a request, wait for the answer".
- **broadcast**: every receiver sees every message. Good for events. If a receiver falls too far behind, it gets a `Lagged` error instead of slowing everyone down.
- **watch**: keeps only the **latest** value. Good for config or state like "are we shutting down?". Receivers don't care about history, only the current value.

The order of the three "job done" lines changes between runs, since the tasks run concurrently. Everything else prints the same every time.

# The Actor Pattern

In an Axum app, the usual way to share mutable state is `Arc<Mutex<...>>`. It works, but every handler has to lock, and the locking logic spreads everywhere.

An **actor** flips it around. One task **owns** the state, and nobody else touches it. Everyone else sends it messages. My exercise was a view counter for blog posts:

```rust
use std::collections::HashMap;
use tokio::sync::{mpsc, oneshot};

enum Command {
    View {
        slug: String,
    },
    Get {
        slug: String,
        reply: oneshot::Sender<u64>,
    },
}

// The actor: owns its state, nobody else touches it.
struct ViewCounter {
    counts: HashMap<String, u64>,
    rx: mpsc::Receiver<Command>,
}

impl ViewCounter {
    async fn run(mut self) {
        while let Some(cmd) = self.rx.recv().await {
            match cmd {
                Command::View { slug } => {
                    *self.counts.entry(slug).or_insert(0) += 1;
                }
                Command::Get { slug, reply } => {
                    let n = self.counts.get(&slug).copied().unwrap_or(0);
                    let _ = reply.send(n);
                }
            }
        }
        println!("all handles dropped, actor stopping");
    }
}
```

The state is a plain `HashMap`. No `Mutex`, no `Arc`. It's safe because only this one task ever has it, and it handles one message at a time. Ownership from Part 2, applied to a whole task.

Notice the `Get` command carries a **oneshot sender**. That's how you ask an actor a question: send your reply channel along with the request.

# The Handle

The rest of the app shouldn't know about `Command` at all. It gets a small, cloneable handle with normal async methods:

```rust
// The handle: cheap to clone, this is what the rest of the app uses.
#[derive(Clone)]
struct ViewHandle {
    tx: mpsc::Sender<Command>,
}

impl ViewHandle {
    fn spawn() -> (Self, tokio::task::JoinHandle<()>) {
        let (tx, rx) = mpsc::channel(32);
        let actor = ViewCounter {
            counts: HashMap::new(),
            rx,
        };
        let task = tokio::spawn(actor.run());
        (Self { tx }, task)
    }

    async fn view(&self, slug: &str) {
        let _ = self
            .tx
            .send(Command::View {
                slug: slug.to_string(),
            })
            .await;
    }

    async fn get(&self, slug: &str) -> u64 {
        let (reply, rx) = oneshot::channel();
        let cmd = Command::Get {
            slug: slug.to_string(),
            reply,
        };
        if self.tx.send(cmd).await.is_err() {
            return 0;
        }
        rx.await.unwrap_or(0)
    }
}

#[tokio::main]
async fn main() {
    let (views, actor_task) = ViewHandle::spawn();

    let mut tasks = Vec::new();
    for _ in 0..100 {
        let views = views.clone();
        tasks.push(tokio::spawn(async move {
            views.view("learning-rust-part-43").await;
        }));
    }
    for t in tasks {
        t.await.unwrap();
    }

    println!("views: {}", views.get("learning-rust-part-43").await);

    drop(views);
    actor_task.await.unwrap();
}
```

It prints `views: 100`, then `all handles dropped, actor stopping`. A hundred tasks, no lock in sight, and the count is right because messages are handled one by one.

The handle is what you'd put in Axum's `State`. Handlers call `views.view(&slug).await` and never think about channels.

The shutdown is my favourite part. When the last `ViewHandle` is dropped, the last sender is gone, `recv()` returns `None`, the `while let` ends, and the actor finishes on its own. No special "stop" message needed.

# Graceful Shutdown

Not every task is a nice actor that stops when its senders drop. Some loop forever, like a worker doing periodic cleanup. For those I used a `watch` channel as a shutdown signal, with `select!` from Part 20:

```rust
use std::time::Duration;
use tokio::sync::watch;
use tokio::time::sleep;

async fn worker(id: u32, mut shutdown: watch::Receiver<bool>) {
    loop {
        tokio::select! {
            _ = sleep(Duration::from_millis(300)) => {
                println!("worker {id}: tick");
            }
            _ = shutdown.changed() => {
                println!("worker {id}: cleaning up");
                break;
            }
        }
    }
}

#[tokio::main]
async fn main() {
    let (shutdown_tx, shutdown_rx) = watch::channel(false);

    let mut handles = Vec::new();
    for id in 1..=2 {
        handles.push(tokio::spawn(worker(id, shutdown_rx.clone())));
    }

    // In a real server this would be: tokio::signal::ctrl_c().await
    sleep(Duration::from_millis(700)).await;
    println!("main: shutting down");
    let _ = shutdown_tx.send(true);

    for h in handles {
        h.await.unwrap();
    }
    println!("main: all workers finished");
}
```

Each worker ticks twice, then both print "cleaning up", and main prints "all workers finished" last. The key is the final loop: main **waits** for every worker's `JoinHandle`. Without it, main would return and the runtime would just drop the tasks in the middle of whatever they were doing.

Why `watch` and not `broadcast`? Because a worker that starts listening late still sees the current value. Shutdown is a state, not an event.

# What I Took Away

- **mpsc** for work queues (bounded, with backpressure), **oneshot** for replies, **broadcast** for events, **watch** for "latest value" state.
- An **actor** is a task that owns its state and processes messages one at a time. No locks needed.
- Hide the channel behind a cloneable **handle** with normal async methods.
- When all senders drop, `recv()` returns `None`, and the actor shuts itself down.
- For graceful shutdown: signal with `watch`, react with `select!`, and always await the `JoinHandle`s.
- This is the same Go idea from Part 14, "share memory by communicating", but with ownership enforced by the compiler.

In **Part 44**, I finally write the comparison I've been thinking about all year: **Rust vs Go, after living with both**.
