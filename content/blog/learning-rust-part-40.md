---
title: Learning Rust: Part 40 - Clippy, rustfmt and CI
summary: I ran Clippy on code I thought was fine and it found six things. Then I set up rustfmt and a GitHub Actions pipeline so every push gets checked.
tags: Rust, Tooling, CI
---
Last week I made a workspace and a tiny library crate. Once code is meant for other people, "it compiles" isn't enough. This week I let the tools judge me.

# Clippy: A Code Reviewer That Never Gets Tired

Clippy is the official Rust linter. It ships with rustup, so there's nothing to install:

```bash
cargo clippy
```

I wrote a small program the way I would have written it a few months ago, then ran Clippy on it:

```rust
fn total_len(names: &Vec<String>) -> usize {
    let mut total = 0;
    for i in 0..names.len() {
        total += names[i].len();
    }
    return total;
}

fn has_rust(tags: &[String]) -> bool {
    tags.iter().filter(|t| *t == "rust").next().is_some()
}

fn main() {
    let names = vec!["fahmi".to_string(), "rust".to_string()];
    if names.len() == 0 {
        println!("empty");
    }
    println!("{}", total_len(&names));
    println!("{}", has_rust(&names));
    let s = format!("{}", "hello");
    println!("{}", s);
}
```

Six warnings. Every single one was fair:

- **ptr_arg**: `&Vec<String>` should be `&[String]`. A slice accepts more callers (arrays, parts of a Vec) and costs nothing.
- **needless_range_loop**: `for i in 0..names.len()` with `names[i]` is a C habit. Iterate over the items directly.
- **needless_return**: the last expression of a function is its return value. `return` at the end is noise.
- **filter_next**: `.filter(..).next()` is just `.find(..)`.
- **len_zero**: `names.len() == 0` should be `names.is_empty()`.
- **useless_format**: `format!("{}", "hello")` is a slow way to write `"hello".to_string()`.

Here's the version after fixing them (I went one step further and used `.any()`, since I only needed a yes or no):

```rust
fn total_len(names: &[String]) -> usize {
    names.iter().map(|n| n.len()).sum()
}

fn has_rust(tags: &[String]) -> bool {
    tags.iter().any(|t| t == "rust")
}

fn main() {
    let names = vec!["fahmi".to_string(), "rust".to_string()];
    if names.is_empty() {
        println!("empty");
    }
    println!("{}", total_len(&names));
    println!("{}", has_rust(&names));
    let s = "hello".to_string();
    println!("{s}");
}
```

Same output, and Clippy is silent. What I like is that each warning comes with a link explaining **why**. I learned more idioms from reading those explanations than from any style guide. It's like having the senior reviewer I used to be for my A2SV students, except it reviews me.

## Lint Levels

Lints can be turned up or down in code:

```rust
#![warn(clippy::pedantic)]

#[allow(clippy::needless_range_loop)]
fn main() {
    let grid = [[1, 2], [3, 4]];
    for i in 0..2 {
        println!("{}", grid[i][1 - i]);
    }
}
```

`clippy::pedantic` is a stricter group that I turn on sometimes to see what it says, but I don't treat it as law. And sometimes an index loop really is clearer, like the anti-diagonal above, so a targeted `allow` is fine. The point is that it becomes a decision instead of an accident.

# rustfmt: No More Style Arguments

```bash
cargo fmt
```

That's it. It formats the whole project in the official style. I resisted at first because I had my own opinions about aligning comments. Then I realised that every Rust project I read looks the same, and that's exactly why I can read them quickly.

You can tweak a few things in a `rustfmt.toml` at the project root. I keep mine almost empty:

```toml
edition = "2021"
max_width = 100
use_field_init_shorthand = true
```

`use_field_init_shorthand` turns `Config { name: name }` into `Config { name }`. Everything else stays default. The fewer settings, the fewer arguments.

# CI: Make the Robot Check Every Push

Running these locally only works when I remember to. So I set up a GitHub Actions workflow in `.github/workflows/ci.yml` that runs on every push and pull request:

```text
name: CI

on:
  push:
    branches: [main]
  pull_request:

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: dtolnay/rust-toolchain@stable
        with:
          components: rustfmt, clippy
      - uses: Swatinem/rust-cache@v2
      - name: Format
        run: cargo fmt --all -- --check
      - name: Clippy
        run: cargo clippy --all-targets --all-features -- -D warnings
      - name: Test
        run: cargo test --all-features
```

A few choices worth explaining:

- **cargo fmt -- --check** doesn't change files. It fails if anything isn't formatted.
- **-D warnings** turns Clippy warnings into errors, so CI fails on them. Locally they're just warnings, which is fine while I'm experimenting.
- **--all-targets** also lints tests and examples. **--all-features** makes sure feature-gated code from last week gets checked too.
- **rust-cache** caches the `target/` folder and dependencies. Without it every run compiles everything from scratch, and Rust builds are not fast.

The order is cheapest first. Formatting takes a second, so it fails fast before the slow test step.

# The Pre-Push Habit

CI catching problems is good. CI catching problems I could have caught in ten seconds is annoying. So before I push I run:

```bash
cargo fmt && cargo clippy --all-targets -- -D warnings && cargo test
```

If that passes locally, CI almost always passes too.

# What I Took Away

- **Clippy** teaches idioms: slices over `&Vec`, iterators over index loops, `is_empty`, `any`, `find`.
- Every lint links to an explanation. Read them, that's where the learning is.
- **rustfmt** ends style debates. Keep `rustfmt.toml` small.
- A CI pipeline with **fmt --check**, **clippy -D warnings** and **test** keeps the main branch honest.
- Use `allow` on purpose, not to silence things you don't understand.

In **Part 41**, I go back to where the pain started a year ago: **the borrow checker, revisited**, with the fights from Part 2 and what I know now.
