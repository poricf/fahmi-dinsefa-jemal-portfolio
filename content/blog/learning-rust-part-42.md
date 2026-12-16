---
title: Learning Rust: Part 42 - How Futures Actually Work: Pin and Poll
summary: I wrote a future by hand, a waker, and a tiny executor with only std. Then I finally understood why Pin exists and what async fn turns into.
tags: Rust, Async, Futures
---
Last week I made peace with the borrow checker. This week I went after the part of Rust I'd been using without understanding: what actually happens when I write `.await`.

In Part 19 I learned that futures are lazy and need a runtime. Since then I've used Tokio for AxumPress's preview server and for the Axum API. It worked, but it was magic. So this week's exercise was: no Tokio, only `std`, and build the pieces myself.

# The Future Trait

Here is the whole trait, as it is in std:

```text
pub trait Future {
    type Output;
    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output>;
}
```

That's it. A future is something you can **poll**. Each poll returns one of two things:

- `Poll::Ready(value)`: done, here's the result.
- `Poll::Pending`: not done yet. I'll let you know when it's worth asking again.

"Let you know" is what the `Context` is for. It carries a **Waker**. A future that returns `Pending` must arrange for that waker to be called when progress is possible. If it doesn't, nobody will ever poll it again and it just hangs.

# A Hand-Written Future and Executor

My first future counts down. Each poll it decreases a number and asks to be polled again, until it hits zero. To run it, I needed an executor, so I wrote the smallest one I could: poll, and if pending, park the thread until the waker unparks it.

```rust
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll, Wake, Waker};
use std::thread::{self, Thread};

// A future that needs to be polled `remaining` more times before it's ready.
struct Countdown {
    remaining: u32,
}

impl Future for Countdown {
    type Output = &'static str;

    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        if self.remaining == 0 {
            Poll::Ready("liftoff")
        } else {
            println!("poll: {} to go", self.remaining);
            self.remaining -= 1;
            cx.waker().wake_by_ref(); // "poll me again"
            Poll::Pending
        }
    }
}

// A waker that unparks the thread running block_on.
struct ThreadWaker(Thread);

impl Wake for ThreadWaker {
    fn wake(self: Arc<Self>) {
        self.0.unpark();
    }
}

fn block_on<F: Future>(fut: F) -> F::Output {
    let mut fut = Box::pin(fut);
    let waker = Waker::from(Arc::new(ThreadWaker(thread::current())));
    let mut cx = Context::from_waker(&waker);

    loop {
        match fut.as_mut().poll(&mut cx) {
            Poll::Ready(value) => return value,
            Poll::Pending => thread::park(), // sleep until someone calls wake
        }
    }
}

fn main() {
    let result = block_on(Countdown { remaining: 3 });
    println!("{result}");
}
```

It prints:

```text
poll: 3 to go
poll: 2 to go
poll: 1 to go
liftoff
```

The `Wake` trait made this much easier than I expected. Implement `wake`, wrap it in an `Arc`, and `Waker::from` turns it into a real waker. If `thread::park` ever wakes up for no reason (it's allowed to), the loop just polls again, which is harmless.

# A Future That Really Waits

Countdown wakes itself immediately, which is cheating a bit. A real future waits for something outside, like a timer or a socket. So I wrote a `Sleep` future where a background thread does the waiting and calls the waker when time is up:

```rust
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll, Waker};
use std::thread;
use std::time::Duration;

struct Shared {
    done: bool,
    waker: Option<Waker>,
}

// A timer future: a background thread sleeps, then wakes us.
struct Sleep {
    shared: Arc<Mutex<Shared>>,
}

impl Sleep {
    fn new(dur: Duration) -> Self {
        let shared = Arc::new(Mutex::new(Shared {
            done: false,
            waker: None,
        }));
        let thread_shared = Arc::clone(&shared);

        thread::spawn(move || {
            thread::sleep(dur);
            let mut s = thread_shared.lock().unwrap();
            s.done = true;
            if let Some(w) = s.waker.take() {
                w.wake();
            }
        });

        Sleep { shared }
    }
}

impl Future for Sleep {
    type Output = ();

    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<()> {
        let mut s = self.shared.lock().unwrap();
        if s.done {
            Poll::Ready(())
        } else {
            // Store the latest waker so the timer thread knows whom to wake.
            s.waker = Some(cx.waker().clone());
            Poll::Pending
        }
    }
}
```

And now the moment I'd been waiting for. With my own `block_on` (plus a poll counter), I can use real `async`/`.await` with no runtime crate at all:

```rust
async fn greet() -> String {
    Sleep::new(Duration::from_millis(200)).await;
    String::from("woke up")
}

fn main() {
    println!("{}", block_on(greet()));
}
```

On my machine it printed `ready after 2 polls` and then `woke up`. Polled once, returned `Pending`, the thread slept for 200 ms, the timer called `wake`, polled again, `Ready`. No busy loop. That's the whole idea of async in one example.

Tokio does the same thing at a much larger scale: instead of one thread per timer, it uses the OS (epoll on Linux) to learn when sockets are ready, and it schedules thousands of tasks on a few threads. But the contract is identical: `poll`, `Pending`, `wake`, `poll` again.

# What async fn Turns Into

The compiler turns an `async fn` into a **state machine**: an enum with one variant per `.await` point, holding the variables that are alive there. Conceptually, `greet` becomes something like this, which I wrote by hand and it really runs with the same `block_on`:

```rust
enum Greet {
    Start,
    Waiting(Sleep),
    Done,
}

impl Future for Greet {
    type Output = String;

    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<String> {
        loop {
            match &mut *self {
                Greet::Start => {
                    *self = Greet::Waiting(Sleep::new(Duration::from_millis(200)));
                }
                Greet::Waiting(sleep) => match Pin::new(sleep).poll(cx) {
                    Poll::Pending => return Poll::Pending,
                    Poll::Ready(()) => {
                        *self = Greet::Done;
                        return Poll::Ready(String::from("woke up"));
                    }
                },
                Greet::Done => panic!("polled after completion"),
            }
        }
    }
}
```

The real generated code is different in the details, but this is the shape. Seeing it written out answered something from Part 19: futures are lazy because they're just a value in the `Start` state. Nothing runs until someone polls.

# Why Pin Exists

This was the part I never understood. Look at this async function:

```rust
async fn holds_a_borrow() -> usize {
    let data = vec![1, 2, 3];
    let first = &data[0]; // a reference into `data`...
    std::future::ready(()).await; // ...held across an .await
    *first + data.len()
}
```

Both `data` and `first` are alive across the `.await`, so both are stored **inside** the state machine. That means the future contains a reference that points into the future itself. It's **self-referential**.

Now imagine moving that future to a different memory address, like pushing it into a `Vec` that reallocates. The data moves, but the reference still points at the old place. That's exactly the use-after-move bug from my C++ days.

`Pin<&mut Self>` is the promise: **once pinned, this value won't move again**. That's why `poll` takes `Pin<&mut Self>`, and why my `block_on` uses `Box::pin`. Types that are safe to move anyway, like `Countdown` or `Sleep`, implement `Unpin`, and for them `Pin` is basically free, which is why `Pin::new(sleep)` worked above. Futures from `async fn` like this one are not `Unpin`. If I pass one to a function that requires `T: Unpin`, the compiler says the async fn body "cannot be unpinned".

# What I Took Away

- A future is just something with a `poll` method that returns `Ready` or `Pending`.
- Returning `Pending` is a promise to call the **Waker** later. Forget it and the task hangs forever.
- An executor is a loop: poll, sleep until woken, poll again. I wrote one in about 20 lines of std.
- `async fn` compiles to a state machine enum that stores variables living across `.await`.
- Those state machines can point into themselves, so they must not move. That's what **Pin** guarantees.

In **Part 43**, I use these ideas at the higher level again: **actors and channels in Tokio**.
