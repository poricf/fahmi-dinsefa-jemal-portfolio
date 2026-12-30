---
title: Learning Rust: Part 20 - Tokio, the Runtime
summary: Last week I learned futures do nothing on their own. This week I met Tokio, the runtime that drives them: spawn, join!, select!, timers and async channels.
tags: Rust, Async, Tokio
---

Last week ended with a toy executor I wrote with only `std`. It could run exactly one future and couldn't wait on anything real. This week I swapped it for the runtime almost every async Rust project uses: **Tokio**.

It was also the week things started to feel familiar. A lot of Tokio maps onto ideas I already had from Go and from Part 14's threads.

# Setting It Up

```toml
[dependencies]
tokio = { version = "1", features = ["full"] }
```

`full` turns on everything: the multi-threaded runtime, timers, networking, channels, macros. Real projects pick only the features they need, but for learning, `full` saves a lot of confusion.

Then the entry point:

```rust
use std::time::Duration;
use tokio::time::sleep;

async fn fetch(name: &str, ms: u64) -> String {
    sleep(Duration::from_millis(ms)).await;
    format!("{name} done after {ms}ms")
}

#[tokio::main]
async fn main() {
    let posts = fetch("posts", 300).await;
    let config = fetch("config", 100).await;
    println!("{posts}\n{config}");
}
```

`#[tokio::main]` is a macro that turns `async fn main` into a normal `main` that starts the runtime and blocks on your future. It's basically last week's `block_on`, done properly.

One trap: I first used `std::thread::sleep` here. It compiled, but it blocks the whole thread, so no other task can run on it. Inside async code, always use `tokio::time::sleep`, which returns a future and lets the runtime do other work while it waits.

# Doing Things at the Same Time: join!

The code above takes about 400ms, because the second `fetch` doesn't start until the first is done. Awaiting one after the other is sequential, just like normal code.

To run them concurrently, `join!` polls both futures together and waits for all of them:

```rust
use std::time::Duration;
use tokio::time::sleep;

async fn fetch(name: &str, ms: u64) -> String {
    sleep(Duration::from_millis(ms)).await;
    format!("{name} done after {ms}ms")
}

#[tokio::main]
async fn main() {
    let (posts, config) = tokio::join!(fetch("posts", 300), fetch("config", 100));
    println!("{posts}\n{config}");
}
```

Now it's about 300ms, the time of the slowest one. Both futures run inside the same task, taking turns at each `.await`.

# Tasks: tokio::spawn

`join!` is for a fixed handful of futures. For something more like a goroutine, there's `tokio::spawn`. It hands a future to the runtime as an independent **task**, which can run on any of the runtime's worker threads:

```rust
use std::time::Duration;

#[tokio::main]
async fn main() {
    let mut handles = Vec::new();

    for id in 0..3u64 {
        handles.push(tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(100 * (3 - id))).await;
            id * 10
        }));
    }

    for handle in handles {
        let value = handle.await.unwrap(); // Err only if the task panicked or was cancelled
        println!("got {value}");
    }
}
```

It's the same shape as `thread::spawn` from Part 14, and the same rules apply for the same reasons. The task might outlive the function that spawned it, so the future must be `'static`, which is why the `async move` is there. And because it might move between threads, it must be `Send`. The first time I held an `Rc` across an `.await` inside a spawned task, the compiler refused with a "future cannot be sent between threads safely" error. Send and Sync from Part 14 were still protecting me.

The big difference from OS threads is the cost. A spawned task is just a future plus a bit of bookkeeping, so spawning thousands of them is normal.

# Racing Futures: select!

`select!` waits for **whichever finishes first** and drops the rest. That makes timeouts easy:

```rust
use std::time::Duration;
use tokio::time::sleep;

async fn slow_api() -> String {
    sleep(Duration::from_secs(3)).await;
    "finally".to_string()
}

#[tokio::main]
async fn main() {
    tokio::select! {
        result = slow_api() => println!("api said: {result}"),
        _ = sleep(Duration::from_secs(1)) => println!("gave up after 1s"),
    }
}
```

This prints `gave up after 1s`. The `slow_api` future is dropped, and since futures are lazy, dropping it just stops it. There's no thread left running in the background. That's where last week's "futures are just values" idea pays off.

For the simple timeout case, there's also a helper: `tokio::time::timeout(Duration::from_secs(1), slow_api()).await` returns `Err` if time runs out.

# Async Channels

Channels work like `std::sync::mpsc`, except that `send` and `recv` are async, so waiting on them doesn't block the thread:

```rust
use tokio::sync::mpsc;

#[tokio::main]
async fn main() {
    let (tx, mut rx) = mpsc::channel::<String>(32);

    for id in 0..3 {
        let tx = tx.clone();
        tokio::spawn(async move {
            tx.send(format!("hello from task {id}")).await.unwrap();
        });
    }
    drop(tx); // otherwise rx.recv() waits forever

    while let Some(msg) = rx.recv().await {
        println!("{msg}");
    }
}
```

The `32` is the buffer size. When the buffer is full, `send(...).await` waits, which gives you backpressure for free. And look: `while let` from Part 17, in the wild.

Tokio also has `oneshot` (exactly one value, good for replies), `broadcast` (every receiver gets every message) and `watch` (receivers only see the latest value). I haven't needed those yet.

# When Work Isn't Waiting

If I have something CPU-heavy or a blocking library call inside async code, I shouldn't run it directly on a runtime thread. `tokio::task::spawn_blocking` moves it to a separate pool meant for blocking work. Same lesson as last week: async is for waiting, not for crunching.

# What I Took Away

- `#[tokio::main]` starts the runtime and runs your `async fn main`.
- Awaiting one after another is sequential. `join!` runs futures concurrently.
- `tokio::spawn` creates cheap tasks that need `'static` and `Send`, just like threads.
- `select!` races futures and drops the losers, so timeouts are easy.
- Use `tokio::time::sleep` and async channels, never blocking calls, inside async code.

In **Part 21**, I finally start the project my mentor challenged me with: building my own blog engine in Rust, which became AxumPress.
