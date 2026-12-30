---
title: Learning Rust: Part 14 - Fearless Concurrency
summary: Threads, channels, Arc and Mutex. How ownership turns data races into compile errors, and what it still lets through.
tags: Rust, Concurrency, Threads
---

Concurrency is where I've seen the scariest bugs. In my operating systems course we wrote C with pthreads, and a race condition could pass the tests ten times and fail on the eleventh.

Rust's claim is that the same ownership rules from Part 2 make most of these bugs **compile errors**. They call it "fearless concurrency". This week I tested that claim.

# Spawning Threads

```rust
use std::thread;
use std::time::Duration;

fn main() {
    let handle = thread::spawn(|| {
        for i in 1..=3 {
            println!("worker: {i}");
            thread::sleep(Duration::from_millis(10));
        }
    });

    println!("main: waiting");
    handle.join().unwrap(); // wait for the worker to finish
    println!("main: done");
}
```

Nothing surprising yet. The interesting part is what happens when a thread needs data from `main`.

# move Closures Come Back

```rust
use std::thread;

fn main() {
    let v = vec![1, 2, 3];

    // let handle = thread::spawn(|| println!("{:?}", v));
    // ERROR: closure may outlive the current function, but it borrows `v`

    let handle = thread::spawn(move || println!("{:?}", v));
    handle.join().unwrap();
}
```

The compiler can't know how long the thread will run, so a **borrowed** `v` might be freed while the thread still uses it. `move` (from Part 10) gives the thread **ownership**. Problem solved, at compile time.

# Message Passing: Channels

One approach is to not share memory at all and send messages instead. The Go proverb is "Do not communicate by sharing memory; share memory by communicating." Rust has channels for that:

```rust
use std::sync::mpsc;
use std::thread;

fn main() {
    let (tx, rx) = mpsc::channel();

    for id in 0..3 {
        let tx = tx.clone();
        thread::spawn(move || {
            tx.send(format!("hello from worker {id}")).unwrap();
        });
    }
    drop(tx); // close our copy so the loop below can end

    for msg in rx {
        println!("{msg}");
    }
}
```

`mpsc` means multiple producer, single consumer. Here's the part I love: `send` **moves** the value into the channel. After sending, the sender can't touch it anymore. You can't change data you've already handed to another thread, because ownership says it's gone.

# Shared State: Arc and Mutex

Sometimes threads really do need to share one value, like a counter. In C, this is where bugs live. In Rust:

```rust
use std::sync::{Arc, Mutex};
use std::thread;

fn main() {
    let counter = Arc::new(Mutex::new(0));
    let mut handles = vec![];

    for _ in 0..10 {
        let counter = Arc::clone(&counter);
        handles.push(thread::spawn(move || {
            let mut n = counter.lock().unwrap();
            *n += 1;
        })); // the lock is released here, when `n` goes out of scope
    }

    for h in handles {
        h.join().unwrap();
    }

    println!("Result: {}", *counter.lock().unwrap()); // always 10
}
```

Two pieces:

- **Mutex<T>**: the data lives **inside** the mutex. You physically can't reach the `0` without calling `.lock()`. In C, the mutex and the data are separate things, and nothing stops you from forgetting the lock.
- **Arc<T>**: Atomically Reference Counted. It lets several threads own the same value, and frees it when the last owner is done.

And unlocking? It happens automatically when the guard `n` is dropped. You can't forget to unlock.

# Send and Sync: The Secret Sauce

Why couldn't I just use `Rc` (the non-atomic, single-threaded version of `Arc`)? Try it and the compiler says `Rc<...> cannot be sent between threads safely`.

That comes from two marker traits:

- **Send**: this type is safe to **move** to another thread.
- **Sync**: this type is safe to **share** (`&T`) between threads.

`Rc` updates its counter without atomic operations, so it isn't `Send`. `thread::spawn` requires its closure to be `Send`. The compiler checks this automatically for every type, including the ones you write.

So "fearless concurrency" isn't a special feature. It's ownership + borrowing + traits (Parts 2, 7 and 10) all working together.

# What I Learned the Hard Way

Rust prevents **data races**. It doesn't prevent **deadlocks** or logic bugs. If thread A locks X then Y, and thread B locks Y then X, Rust will compile it and your program will hang. "Fearless" means you're not scared of memory corruption. You still have to think.

# What I Took Away

- **move** closures give threads ownership, so they can't outlive borrowed data.
- **Channels** move values between threads. Once you send something, you can't touch it.
- **Arc<Mutex<T>>** shares mutable state, and the data is only reachable through the lock.
- **Send** and **Sync** let the compiler check thread safety for every type.
- Data races are compile errors. Deadlocks are still your problem.

In **Part 15**, I look at how Rust does the things I used to do with inheritance in Java: **trait objects** and object-oriented patterns.
