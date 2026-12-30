---
title: Learning Rust: Part 44 - Rust vs Go, After Living With Both
summary: A year into Rust, with Go on the side. GC vs ownership, simplicity, compile times, concurrency and errors, and when I would honestly pick each one.
tags: Rust, Go, Opinion
---

Last week's actors and channels looked a lot like Go to me. A task that owns its state and talks through a channel is basically a goroutine with a select loop. That made me want to write the post I've been putting off: Rust vs Go, now that I've lived with both for a while.

Earlier I wrote a separate post on this blog, [Case Study: My Thoughts on Discord's Switch](/blog/discord-migration-thoughts), about why Discord moved a service from Go to Rust. That post was about one company and one garbage collector. This one is more personal: what it actually feels like to write both.

One disclaimer. My Go is much shallower than my Rust. I've built small services and exercises in it, not big systems. Take this as a learner's comparison, not a verdict.

# Memory: A Collector vs a Contract

In Go, you allocate and forget. The garbage collector cleans up later, and most of the time you never think about it. That is a real productivity win.

In Rust, nothing is collected. Every value has one owner, and when the owner goes out of scope, the value is dropped right there. You can watch it happen:

```rust
struct Buffer {
    name: String,
    data: Vec<u8>,
}

impl Drop for Buffer {
    fn drop(&mut self) {
        println!("freeing {} ({} bytes)", self.name, self.data.len());
    }
}

fn main() {
    let a = Buffer { name: "a".into(), data: vec![0; 1024] };
    {
        let b = Buffer { name: "b".into(), data: vec![0; 64] };
        println!("using {}", b.name);
    } // b is freed exactly here
    println!("still using {}", a.name);
} // a is freed exactly here
```

The output is "using b", "freeing b", "still using a", "freeing a", in that order, every time. That predictability was the whole point of the Discord story. A collector has to go looking for garbage. Ownership already knows.

The cost is that I pay for it while writing code instead of while running it. In Go I never had a Part 2 or a Part 9 (the borrow checker and lifetimes). In Rust I had both, and they hurt.

# Simplicity: Go Wins, and It's Not Close

Go is a small language on purpose. I could read most Go codebases after a weekend. There is usually one obvious way to write something, and `gofmt` ends every style argument.

Rust is big. Traits, generics, lifetimes, macros, async, `Pin`. After 43 parts of this series, I still find features I haven't used. When I open an unfamiliar Rust crate, I sometimes need an hour before I understand the types, not the logic.

If I had a team of people new to both languages and two weeks to ship a CRUD service, I'd pick Go without thinking.

# Errors: Same Idea, Different Ergonomics

Both languages treat errors as values, not exceptions. That part surprised me when I first saw it: Go and Rust agree more than they disagree here.

In Go it looks like this:

```text
data, err := os.ReadFile(path)
if err != nil {
    return nil, err
}
```

In Rust, the same idea fits in one character:

```rust
use std::fs;
use std::num::ParseIntError;

fn parse_ports(text: &str) -> Result<Vec<u16>, ParseIntError> {
    text.split(',').map(|s| s.trim().parse::<u16>()).collect()
}

fn load(path: &str) -> Result<Vec<u16>, Box<dyn std::error::Error>> {
    let text = fs::read_to_string(path)?;
    let ports = parse_ports(&text)?;
    Ok(ports)
}

fn main() {
    println!("{:?}", parse_ports("80, 443, 8080"));
    println!("{:?}", parse_ports("80, http"));
    if let Err(e) = load("missing.txt") {
        println!("error: {e}");
    }
}
```

The bigger difference is not the `?`. It's that in Go I **can** ignore `err` and the program compiles. In Rust, a `Result` I forget to handle is a warning, and I can't get the value out without dealing with the error case. Collecting into `Result<Vec<_>, _>` and stopping at the first failure is still one of my favourite tricks.

# Concurrency: Goroutines vs Ownership

Goroutines are wonderful. `go f()` and you're done. Channels are built into the language, and the runtime handles scheduling.

But Go will happily let two goroutines write to the same map, and you find out from the race detector or from production. Rust stops that at compile time. This little example gives each thread its own mutable slot, and the compiler checks that no two threads touch the same one:

```rust
use std::thread;

fn main() {
    let words = vec!["go", "rust", "python", "dart"];
    let mut lengths = vec![0; words.len()];

    thread::scope(|s| {
        for (w, slot) in words.iter().zip(lengths.iter_mut()) {
            s.spawn(move || {
                *slot = w.len();
            });
        }
    });

    println!("{:?}", lengths); // [2, 4, 6, 4]
}
```

Async is where Go clearly feels nicer. In Go, every function can block and the runtime deals with it. In Rust I had to learn futures, Tokio, `Send` bounds and, from Part 42, `Pin`. The result is very efficient, but the learning cost is real.

# Compile Times and Tooling

Go compiles almost instantly. Rust doesn't. A clean build of an Axum project takes long enough to make tea. `cargo check` and incremental builds help a lot, but Go wins this one.

Tooling is closer. `cargo` is the best build tool I've used in any language, and Clippy (Part 40) taught me more idioms than any book. Go's toolchain is simpler and also very good.

# When I Would Pick Each

- **Go**: a typical web backend, internal tools, a team that needs to move fast, anything where "good enough and simple" wins.
- **Rust**: when latency has to be predictable, when memory matters, when bugs are expensive, or when I want the compiler to carry the weight on a codebase I'll maintain for years.
- **Rust**, honestly, also when I just want to enjoy myself. I like the difficulty. I said that in Part 0 and it's still true.

# What I Took Away

- Go trades control for simplicity, and for most backends that's a fair trade.
- Rust's ownership gives predictable memory behaviour without a collector, paid for at compile time and in learning time.
- Both treat errors as values; Rust just makes them harder to ignore.
- Goroutines are easier; Rust makes shared-state bugs compile errors.
- The right answer depends on the problem, not on which language is "better".

In **Part 45**, I use my holiday break to pull the whole year together into one project: a small URL shortener with Axum and sqlx.
