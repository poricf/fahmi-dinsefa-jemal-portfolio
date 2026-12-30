---
title: Learning Rust: Part 48 - Reading Real Rust Code
summary: How I read big Rust codebases like ripgrep, Tokio and Axum without drowning: Cargo.toml first, then lib.rs, docs.rs, tests and examples, and following the traits.
tags: Rust, Open Source, Learning
---

Last week I wrote about how I'd teach Rust. One thing I left out: at some point, every learner has to read code that wasn't written for learners. For me that point came when I wanted to understand **why** an Axum handler can take almost any arguments, and the only real answer was in Axum's source.

The first time I opened a big Rust repository, I clicked around randomly for an hour and understood nothing. This week I tried to turn what I've learned since into a process.

# Step 1: Cargo.toml Before Any Code

In Python, I used to open `main.py` and start reading. In Rust, I now always start with `Cargo.toml`. It tells me:

- whether it's a **workspace** (many crates) or one crate;
- the **dependencies**, which tell me what problems the authors didn't solve themselves;
- the **features**, which tell me which code is optional.

ripgrep is a good example. Its root `Cargo.toml` defines a workspace, and the `crates/` folder holds separate crates like `ignore`, `globset`, `searcher` and `printer`. Just reading those names gave me the architecture before reading a single function: something decides which files to skip, something matches globs, something searches, something prints.

`cargo tree` helps too, when I want to see the whole dependency graph:

```bash
cargo tree --depth 1
```

# Step 2: lib.rs Is the Table of Contents

Next is `src/lib.rs` (or `main.rs` for a binary). In most well-kept crates, `lib.rs` is mostly `mod` and `pub use` lines, plus the crate-level documentation. It tells you what the crate considers public, which is the part worth understanding first.

I ignore everything private on the first pass. Private code is the "how". I want the "what" first.

# Step 3: Read the Docs Like an API, Not a Book

I used to treat docs.rs as a place to look up one function. Now I read the front page of a crate's docs top to bottom before touching its source, and then run this on whatever project I'm in:

```bash
cargo doc --open
```

That builds docs for my project **and all its dependencies**, offline, with the exact versions I'm using. On docs.rs, every item also has a "Source" link, which is often the fastest way from "what does this do" to "how does it do it".

# Step 4: Tests and Examples Are Documentation

This was the biggest change in how I read code. Tests show how the authors expect their code to be used, including the edge cases they cared about.

Axum's repository has an `examples/` folder with small, complete programs: one for a todo API, one for sqlx with Postgres, and many more. When I was building the JSON API in Part 29, those examples taught me more than the guide. They compile, and they're kept up to date.

For any crate I'm reading, I now look in this order: `examples/`, then `tests/`, then the `#[cfg(test)]` modules next to the code.

# Step 5: Follow the Traits

In Rust, the interesting behaviour usually lives in trait implementations, not in function bodies. So when something looks like magic, I ask: **which trait makes this work?**

For Axum, the question was how this compiles:

```text
async fn handler(Path(id): Path<u32>, State(db): State<Db>, Json(body): Json<Input>) -> ...
```

Following "go to definition" in rust-analyzer led me to the `Handler` trait, and from there to a macro, `all_the_tuples!`, that implements `Handler` for functions with zero, one, two, and many more arguments, as long as every argument can be extracted from the request.

To make sure I really understood it, I rebuilt a tiny version with only std:

```rust
struct Request {
    path: String,
    body: String,
}

// Anything that can be pulled out of a request.
trait FromRequest: Sized {
    fn from_request(req: &Request) -> Option<Self>;
}

struct Path(String);
struct Body(String);

impl FromRequest for Path {
    fn from_request(req: &Request) -> Option<Self> {
        Some(Path(req.path.clone()))
    }
}

impl FromRequest for Body {
    fn from_request(req: &Request) -> Option<Self> {
        if req.body.is_empty() { None } else { Some(Body(req.body.clone())) }
    }
}

// A handler is any function whose arguments can all be extracted.
trait Handler<Args> {
    fn call(&self, req: &Request) -> String;
}

macro_rules! impl_handler {
    ($($arg:ident),*) => {
        impl<F, $($arg,)*> Handler<($($arg,)*)> for F
        where
            F: Fn($($arg),*) -> String,
            $($arg: FromRequest,)*
        {
            #[allow(non_snake_case)]
            fn call(&self, req: &Request) -> String {
                $(
                    let $arg = match $arg::from_request(req) {
                        Some(value) => value,
                        None => return "400 Bad Request".to_string(),
                    };
                )*
                self($($arg),*)
            }
        }
    };
}

impl_handler!();
impl_handler!(A);
impl_handler!(A, B);

fn run<H: Handler<Args>, Args>(handler: H, req: &Request) -> String {
    handler.call(req)
}

fn health() -> String {
    "ok".to_string()
}

fn show(Path(p): Path) -> String {
    format!("you asked for {p}")
}

fn save(Path(p): Path, Body(b): Body) -> String {
    format!("saved {} bytes to {p}", b.len())
}

fn main() {
    let req = Request { path: "/notes/1".into(), body: "hello".into() };
    println!("{}", run(health, &req));
    println!("{}", run(show, &req));
    println!("{}", run(save, &req));

    let empty = Request { path: "/notes/2".into(), body: String::new() };
    println!("{}", run(save, &empty));
}
```

It prints `ok`, `you asked for /notes/1`, `saved 5 bytes to /notes/1`, and then `400 Bad Request` for the request with no body. The real Axum is async and far more careful, but the idea is the same. The `Args` type parameter is the trick: it lets one function type implement `Handler` for exactly one argument tuple, so the compiler can pick the right impl.

Part 7 (traits and generics) and Part 32 (`macro_rules!`) met in one place. That was a good feeling.

# Small Tools That Help

- **rust-analyzer**: "go to definition" and "find implementations" are how I follow traits.
- **cargo expand**: shows what a macro expands into. Essential when a derive or attribute is doing something I can't see.
- **ripgrep itself**: `rg "impl.*Handler"` finds trait impls faster than any IDE search.
- **git log on one file**: the history often explains why weird code is weird.

# What I Took Away

- Start from `Cargo.toml` and the crate names; the architecture is often right there.
- `lib.rs` and the public API come before private details.
- Examples and tests are the most honest documentation a crate has.
- When something looks like magic, find the trait that makes it work.
- Rebuilding a tiny version of a library's trick is the best way to check I understood it.

In **Part 49**, the last part of this series, I look back at a whole year of Rust and ask an honest question: am I competent now?
