---
title: Learning Rust: Part 37 - Measuring Performance: Benchmarks and Profiling
summary: Rust is fast, but my code isn't automatically fast. This week: release builds, black_box, criterion benchmarks, flamegraphs, and counting allocations with a custom allocator.
tags: Rust, Performance, Benchmarking
---

Last week I measured how big things are. This week I wanted to measure how **fast** they are.

In competitive programming I learned one rule the hard way: don't guess, measure. I've had solutions I was sure were fast get Time Limit Exceeded, and "slow" ones pass easily. Rust has a reputation for speed, but that doesn't mean my Rust is fast. So this week was about tools.

# Rule One: Use --release

The first mistake almost everyone makes: timing a debug build.

```rust
use std::hint::black_box;
use std::time::Instant;

fn sum_of_squares(n: u64) -> u64 {
    (1..=n).map(|x| x * x % 1_000_007).sum()
}

fn main() {
    let start = Instant::now();
    let mut total = 0;
    for _ in 0..100 {
        total += sum_of_squares(black_box(1_000_000));
    }
    println!("total = {total}, took {:?}", start.elapsed());
}
```

```bash
cargo run            # debug: no optimisations, lots of checks
cargo run --release  # optimised
```

Both print `total = 49936149541500`. In my run, the release build was close to **ten times** faster. Debug builds keep overflow checks, don't inline, and keep every iterator adapter as a real function call. They're for debugging, not for measuring.

## What black_box Is For

The optimiser is smart. If it can see that I call `sum_of_squares(1_000_000)` with a constant, it might compute the answer once, or even at compile time, and my "benchmark" measures nothing.

`std::hint::black_box` tells the compiler "pretend you don't know what this value is". It's a hint, not a guarantee, but it's what benchmark tools use too.

# Benchmarks with criterion

`Instant::now()` around a loop is fine for a quick check, but it's noisy. One run, background programs, CPU frequency changes. **criterion** runs your function many times, does the statistics, and tells you if a change made things faster or slower compared to the last run.

```toml
[dev-dependencies]
criterion = "0.5"

[[bench]]
name = "slug"
harness = false
```

```rust
// benches/slug.rs
use criterion::{criterion_group, criterion_main, Criterion};
use std::hint::black_box;

use my_blog::slugify;

fn bench_slugify(c: &mut Criterion) {
    c.bench_function("slugify", |b| {
        b.iter(|| slugify(black_box("Learning Rust: Part 37 - Measuring Performance")))
    });
}

criterion_group!(benches, bench_slugify);
criterion_main!(benches);
```

`harness = false` tells Cargo to let criterion provide `main` instead of the built-in test harness. Then `cargo bench` runs it. The part I like: run it once, change the code, run it again, and criterion reports the change with a confidence interval. No more "it feels faster".

# Profiling: Where Does the Time Go?

A benchmark tells you **how long**. A profiler tells you **where**. On Linux I used `perf` and the `flamegraph` tool:

```bash
cargo install flamegraph
cargo flamegraph --bin my_blog -- build
```

To get readable function names in a release build, I added debug info to the release profile:

```toml
[profile.release]
debug = true
```

A flamegraph is an SVG where each box is a function, and wider means more time. You look for the widest boxes near the top, because that's where your program actually spends its time. It's the CP lesson again: the slow part is rarely where you think, so look before you optimise.

# Allocations: The Hidden Cost

The most common slowdown in my code wasn't algorithms. It was **allocations**: `.clone()`, `.to_string()`, `format!`, collecting into a new `Vec`. Each one asks the allocator for heap memory.

I wanted to count them, and it turns out you can replace the global allocator with your own wrapper. Yes, this uses `unsafe` from Part 34, but it just forwards to the system allocator:

```rust
use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering};

struct CountingAlloc;

static ALLOCATIONS: AtomicUsize = AtomicUsize::new(0);

unsafe impl GlobalAlloc for CountingAlloc {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        ALLOCATIONS.fetch_add(1, Ordering::Relaxed);
        System.alloc(layout)
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        System.dealloc(ptr, layout)
    }
}

#[global_allocator]
static GLOBAL: CountingAlloc = CountingAlloc;

fn count<F: FnOnce()>(label: &str, f: F) {
    let before = ALLOCATIONS.load(Ordering::Relaxed);
    f();
    let after = ALLOCATIONS.load(Ordering::Relaxed);
    println!("{label}: {} allocations", after - before);
}

fn slugify_owned(title: String) -> String {
    title.to_lowercase().replace(' ', "-")
}

fn slugify(title: &str) -> String {
    let mut out = String::with_capacity(title.len());
    for c in title.chars() {
        if c == ' ' {
            out.push('-');
        } else {
            out.extend(c.to_lowercase());
        }
    }
    out
}

fn main() {
    let titles: Vec<String> = (0..1000).map(|i| format!("Learning Rust Part {i}")).collect();

    count("clone + to_lowercase + replace", || {
        let slugs: Vec<String> = titles.iter().map(|t| slugify_owned(t.clone())).collect();
        assert_eq!(slugs.len(), 1000);
    });

    count("borrow + with_capacity", || {
        let slugs: Vec<String> = titles.iter().map(|t| slugify(t)).collect();
        assert_eq!(slugs.len(), 1000);
    });

    count("push without with_capacity", || {
        let mut v = Vec::new();
        for i in 0..1000 {
            v.push(i);
        }
    });

    count("push with with_capacity", || {
        let mut v = Vec::with_capacity(1000);
        for i in 0..1000 {
            v.push(i);
        }
    });
}
```

```text
clone + to_lowercase + replace: 3001 allocations
borrow + with_capacity: 1001 allocations
push without with_capacity: 9 allocations
push with with_capacity: 1 allocations
```

The first version allocates three times per title: the `clone`, the `to_lowercase`, and the `replace`. (Plus one for the result `Vec`.) The second borrows the title as `&str` and builds the slug in one pre-sized `String`: one allocation per title.

The `Vec` numbers show the growth strategy from last week. Without a capacity, the `Vec` reallocates as it doubles. With `with_capacity`, it allocates once.

# Avoiding Premature Clones

That experiment changed how I write function signatures:

- Take `&str` instead of `String`, and `&[T]` instead of `Vec<T>`, when you only need to read. That was also one of my notes in the AxumPress review in Part 27.
- When I reach for `.clone()` to make the borrow checker happy, I stop and ask if a reference or a restructure would work.
- Use `with_capacity` when you know the size.

But I also learned the opposite lesson. A clone in code that runs once at startup costs nothing that matters. The point of measuring is to find the **few** places worth fixing, and leave the rest readable. Premature optimisation is still a trap, in Rust too.

# What I Took Away

- Always measure **release** builds. Debug builds can be many times slower.
- `std::hint::black_box` stops the optimiser from deleting your benchmark.
- **criterion** gives statistics and compares runs; `cargo bench` runs it.
- **Flamegraphs** show where time actually goes. It's rarely where I guessed.
- A counting **global allocator** makes hidden allocations visible.
- Borrow instead of clone, and use `with_capacity`, but only where it matters.

In **Part 38**, I bring Rust back to my first love: **competitive programming**, with fast input, BinaryHeap and a Dijkstra.
