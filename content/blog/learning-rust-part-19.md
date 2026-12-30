---
title: Learning Rust: Part 19 - Async Rust, Part One: Why Futures Are Lazy
summary: I expected async Rust to work like JavaScript or Python. It doesn't. A future does nothing until something polls it, and the standard library doesn't ship anything to do that.
tags: Rust, Async, Futures
---

I've been putting this one off. Every Rust web framework I looked at, including Axum, is async. If I want to build anything on the web, I can't skip it any longer.

I came in with expectations from JavaScript and Python's `asyncio`. Some of them held up. The most important one didn't.

# Why Async at All?

In Part 14, I spawned OS threads. Threads are great when you have a handful of things running in parallel. But a web server might have ten thousand connections open, and most of them are just **waiting**: for the network, for a database, for a slow client.

A thread per connection means ten thousand stacks and a lot of context switching for code that's mostly asleep. Async lets one thread juggle many waiting tasks: when one task would block, it steps aside and another runs.

Go hides all of this behind goroutines. Rust makes it visible, which is more work but also more control.

# async fn and .await

The syntax looks familiar:

```rust
async fn fetch_title(id: u32) -> String {
    format!("Post #{id}")
}

async fn build_page() -> String {
    let title = fetch_title(7).await;
    format!("<h1>{title}</h1>")
}

fn main() {
    let page = build_page();
    // println!("{}", page);
    // ERROR: `impl Future<Output = String>` doesn't implement `std::fmt::Display`
    drop(page);
}
```

That error was my first surprise. `build_page()` does **not** return a `String`. An `async fn` returns a **future**: a value that represents a computation that will produce a `String` later. `.await` is how you get the result out, and you can only use `.await` inside another `async` function or block.

# Futures Are Lazy

This is the part that broke my JavaScript mental model:

```rust
async fn say_hello() {
    println!("hello from the future");
}

fn main() {
    let future = say_hello();
    println!("I created a future...");
    drop(future);
    println!("...and dropped it. Nothing else was printed.");
}
```

Run it and `hello from the future` never shows up. Calling an async function doesn't start it.

In JavaScript, calling an `async` function starts running it immediately and gives you a Promise for the result. In Rust, calling it just builds a value that **describes** the work. Nothing happens until someone asks the future to make progress. If you create a future and forget to `.await` it, the compiler warns you that futures do nothing unless polled. Python coroutines behave closer to Rust here: calling one gives you a coroutine object that does nothing until you `await` it or hand it to the event loop.

Why design it this way? Because a future that doesn't run on its own doesn't need its own thread, its own heap allocation or a hidden scheduler. It's just a struct. That's the zero-cost idea from Part 7 again.

# The Future Trait, From Far Away

Underneath, a future is anything that implements the `Future` trait. Simplified, it looks like this:

```text
trait Future {
    type Output;
    fn poll(self: Pin<&mut Self>, cx: &mut Context) -> Poll<Self::Output>;
}

enum Poll<T> {
    Ready(T),
    Pending,
}
```

There's `type Output`, an associated type, exactly like `Item` from last week. Calling `poll` asks the future "are you done?". It answers `Ready(value)` or `Pending`. If it's pending, it has arranged to wake someone up later (that's what `Context` carries) so they know to poll again.

The compiler turns each `async fn` into a state machine that implements this trait. Every `.await` is a point where it can return `Pending` and pick up later from the same spot.

I'm not going to pretend I understand `Pin` yet. For now, the high-level picture is enough.

# So Who Calls poll?

Here's the second surprise: the standard library defines `Future`, but it doesn't include anything that runs one. There's no built-in event loop like Python's `asyncio.run`. You need an **executor**, and in practice that comes from a crate.

To convince myself, I built the world's dumbest executor with only `std`, following the shape of examples I found online:

```rust
use std::future::Future;
use std::pin::pin;
use std::sync::Arc;
use std::task::{Context, Poll, Wake};
use std::thread::{self, Thread};

struct ThreadWaker(Thread);

impl Wake for ThreadWaker {
    fn wake(self: Arc<Self>) {
        self.0.unpark();
    }
}

fn block_on<F: Future>(future: F) -> F::Output {
    let mut future = pin!(future);
    let waker = Arc::new(ThreadWaker(thread::current())).into();
    let mut cx = Context::from_waker(&waker);
    loop {
        match future.as_mut().poll(&mut cx) {
            Poll::Ready(value) => return value,
            Poll::Pending => thread::park(),
        }
    }
}

async fn add(a: i32, b: i32) -> i32 {
    a + b
}

async fn compute() -> i32 {
    let x = add(1, 2).await;
    let y = add(x, 10).await;
    x * y
}

fn main() {
    let result = block_on(compute());
    println!("result = {result}");
}
```

It polls the future. If it's `Pending`, it puts the thread to sleep until the waker unparks it, then polls again. That's it. This one is useless for real work: it runs one future, and nothing here ever actually waits on I/O. But seeing it run made "you need a runtime" click. A real runtime does the same loop, plus timers, network I/O and thousands of tasks.

# Async vs Threads

How I'm thinking about it now:

- **Threads** are for CPU-heavy work that should run in parallel. The OS schedules them.
- **Async** is for lots of tasks that mostly wait on I/O. The runtime schedules them, and a task only gives up control at an `.await`.
- That last point matters. If an async task runs a long loop without awaiting, it blocks every other task on that thread. Cooperative scheduling means you have to cooperate.

# What I Took Away

- An `async fn` returns a **future**, not the value. `.await` gets the value out.
- Rust futures are **lazy**: nothing runs until something polls them.
- `Future::poll` returns `Ready` or `Pending`, and the compiler builds the state machine for you.
- The standard library has no runtime. Something has to drive the future.
- Async is for waiting, threads are for computing.

In **Part 20**, I meet the runtime everyone actually uses: **Tokio**, with `spawn`, `join!`, `select!` and async channels.
