---
title: Learning Rust: Part 39 - Workspaces, Features and Publishing a Crate
summary: One Cargo.toml stopped being enough. I split a project into a workspace, added an optional feature, wrote docs that are also tests, and did a publish dry run.
tags: Rust, Cargo, Crates
---
Last week I wrote contest code in a single file. This week went the other direction. Some of my helper code, like the reading-time calculation from AxumPress, kept getting copied between projects. In Python I'd make a package. In Rust, the answer is a **workspace**.

# One Repo, Several Crates

A workspace is a folder with a root `Cargo.toml` that lists member crates. They share one `Cargo.lock` and one `target/` folder, so dependencies are built once.

```text
ws/
  Cargo.toml
  readtime/
    Cargo.toml
    src/lib.rs
  site/
    Cargo.toml
    src/main.rs
```

The root file doesn't have a `[package]` at all:

```toml
[workspace]
resolver = "2"
members = ["readtime", "site"]
```

`readtime` is a small library. `site` is a binary that uses it through a **path dependency**:

```toml
[package]
name = "site"
version = "0.1.0"
edition = "2021"
publish = false

[dependencies]
readtime = { path = "../readtime", version = "0.1", features = ["slug"] }
```

The `version` next to `path` matters later: locally Cargo uses the path, but if you publish, crates.io uses the version. `publish = false` makes sure I never upload the binary by accident.

From the root, `cargo build` builds everything, `cargo run -p site` runs one member, and `cargo test --workspace` tests them all.

# Features: Optional Code

Not every user of `readtime` needs a slug function. Features let a crate turn code on and off at compile time:

```toml
[package]
name = "readtime"
version = "0.1.0"
edition = "2021"
description = "Estimate reading time and make slugs for blog posts"
license = "MIT"
repository = "https://github.com/poricf/readtime"

[features]
default = []
slug = []
```

And in the code, `#[cfg(feature = "slug")]` decides whether the function exists:

```rust
//! Tiny helpers for reading time and slugs.

/// Estimates reading time in minutes, at 200 words per minute.
///
/// ```
/// use readtime::minutes;
///
/// let text = "word ".repeat(450);
/// assert_eq!(minutes(&text), 3);
/// ```
pub fn minutes(text: &str) -> usize {
    let words = text.split_whitespace().count();
    words.div_ceil(200).max(1)
}

/// Turns a title into a URL slug.
#[cfg(feature = "slug")]
pub fn slugify(title: &str) -> String {
    title
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_text_is_one_minute() {
        assert_eq!(minutes(""), 1);
    }

    #[cfg(feature = "slug")]
    #[test]
    fn slug_works() {
        assert_eq!(slugify("Hello, Rust World!"), "hello-rust-world");
    }
}
```

This isn't an `if` at runtime. Without the feature, `slugify` is simply not compiled. It reminded me of `#ifdef` from my C days, except Cargo manages the flags, and they are declared in one place instead of scattered over Makefiles.

The `site` binary then uses both:

```rust
use readtime::{minutes, slugify};

fn main() {
    let title = "Workspaces, Features and Publishing a Crate";
    let body = "word ".repeat(900);
    println!("/blog/{} ({} min read)", slugify(title), minutes(&body));
}
```

It prints `/blog/workspaces-features-and-publishing-a-crate (5 min read)`.

## The Surprise: Features Are Unified

Here's something that confused me. I ran `cargo test -p readtime` and one unit test ran. Then I ran `cargo test --workspace` and **two** ran, including `slug_works`.

The reason: Cargo builds each crate once per build, with the **union** of all features anyone asked for. `site` asked for `slug`, so in a workspace build `readtime` had it on. The lesson is that features should be **additive**. Turning one on should only add things, never remove or change behaviour, because you don't control who else turns it on.

To test the crate with the feature on its own, there's `cargo test -p readtime --features slug`.

# Docs Are Tests

Look at the `///` comment on `minutes`. That code block isn't just documentation. `cargo test` compiles and runs it as a **doc test** (Part 8 introduced them). If I change the function and the example becomes wrong, the test fails.

```bash
cargo doc --no-deps --open
```

That builds an HTML site in the same style as docs.rs. `//!` at the top of the file documents the crate itself, and `///` documents the item below it. Seeing my own little crate rendered like the real ones on docs.rs was a nice moment.

# Publishing (a Dry Run)

To publish, crates.io wants a `description` and a `license` at minimum, which is why they're in the `readtime` manifest. Before actually uploading anything, there's a dry run:

```bash
cargo publish --dry-run -p readtime
```

Cargo packages the crate, builds that package in isolation (so a missing file shows up now, not after publishing), and then stops with `aborting upload due to dry run`. I stopped there. The world doesn't need my reading-time crate, and publishing is permanent: you can **yank** a version so new projects don't pick it up, but you can't delete it.

## Semver, Seriously This Time

In Part 6 I learned that `"1.2"` in Cargo.toml means "compatible with 1.2". Publishing made me see the other side. If I'm the author, the rules are on me:

- Bug fix, no API change: bump the patch, `0.1.0` to `0.1.1`.
- New public function or feature: minor bump.
- Removing or changing a public item: a breaking change. Before 1.0, that means `0.1` to `0.2`.

Even making a feature-gated function required again counts as breaking for people who relied on it being optional. A library's public API is a promise.

# What I Took Away

- A **workspace** keeps related crates in one repo with one lock file and one build folder.
- **Path dependencies** plus a `version` let you work locally and still publish.
- **Features** are compile-time switches. Keep them additive, because Cargo unifies them.
- `///` examples are **doc tests**, so documentation can't silently go stale.
- `cargo publish --dry-run` checks everything before a permanent upload.

In **Part 40**, I let tools judge my code: **Clippy, rustfmt and a CI pipeline** that runs them on every push.
