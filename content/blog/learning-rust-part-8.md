---
title: Learning Rust: Part 8 - Tests Live Next to the Code
summary: Rust ships testing in the toolchain. Unit tests beside the code, integration tests in tests/, examples in docs that actually run, and cargo test to drive it all.
tags: Rust, Testing, Cargo
---

After traits and generics last week, I wanted to slow down and check my own work. In competitive programming, "testing" meant pasting the sample input and praying. At A2SV I told students to write their own edge cases before submitting, and I didn't always follow my own advice.

Rust makes it hard to have an excuse. Testing is built into the language and into Cargo. No pytest to install, no framework to choose.

# A First Test

This week's exercise was a small library I called `textkit`, with a few helpers I knew I'd want for a blog one day: turn a title into a URL slug, estimate reading time, and parse a `key: value` line.

```rust
// src/lib.rs
pub fn slugify(title: &str) -> String {
    title
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join("-")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slug_basic() {
        assert_eq!(slugify("Learning Rust: Part 8"), "learning-rust-part-8");
    }

    #[test]
    fn slug_keeps_amharic() {
        assert_eq!(slugify("ሰላም World"), "ሰላም-world");
    }
}
```

Three things here were new to me:

- `#[test]` marks a function as a test. It takes no arguments.
- `#[cfg(test)]` means the whole `tests` module is only compiled when you run `cargo test`. It never ends up in the real binary.
- `use super::*;` pulls in everything from the parent module. Remember Part 6: a child module can see its parent's private items, so you can **test private functions** too. Python lets you do that by convention. Rust allows it by design.

The tests live in the same file as the code. At first that felt messy. Now I like it: when I change a function, its tests are right there.

# Running Them

```bash
cargo test
```

```text
running 2 tests
test tests::slug_basic ... ok
test tests::slug_keeps_amharic ... ok

test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
```

When an assertion fails, `assert_eq!` prints both sides, which saved me from adding print statements:

```text
assertion `left == right` failed
  left: "learning-rust-part-8"
 right: "learning-rust-part8"
```

The family is small: `assert!(cond)`, `assert_eq!(a, b)` and `assert_ne!(a, b)`. All of them take an optional message after the values, like `assert_eq!(value, "Hello", "value should be trimmed")`.

# Testing Panics and Errors

Some functions are supposed to panic on bad input. `#[should_panic]` checks that they do, and `expected` checks part of the message, so the test doesn't pass because of some unrelated panic:

```rust
pub fn reading_minutes(words: usize, wpm: usize) -> usize {
    if wpm == 0 {
        panic!("wpm must be greater than zero");
    }
    ((words + wpm - 1) / wpm).max(1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_posts_still_take_a_minute() {
        assert_eq!(reading_minutes(10, 200), 1);
        assert_eq!(reading_minutes(401, 200), 3);
    }

    #[test]
    #[should_panic(expected = "wpm must be greater than zero")]
    fn zero_wpm_panics() {
        reading_minutes(100, 0);
    }
}
```

The `(words + wpm - 1) / wpm` trick is ceiling division, straight out of my CP notebook.

For functions that return `Result` (Part 4), a test can return `Result` too. Then `?` works inside the test, and an `Err` fails it:

```rust
pub fn parse_field(line: &str) -> Result<(String, String), String> {
    let (key, value) = line
        .split_once(':')
        .ok_or(format!("no ':' in {line:?}"))?;
    Ok((key.trim().to_string(), value.trim().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_front_matter_line() -> Result<(), String> {
        let (key, value) = parse_field("title: Hello")?;
        assert_eq!(key, "title");
        assert_eq!(value, "Hello", "value should be trimmed");
        Ok(())
    }
}
```

That reads much nicer than a chain of `.unwrap()` calls.

# Integration Tests: The tests/ Folder

Unit tests sit inside the crate. **Integration tests** go in a `tests/` folder next to `src/`, and each file there is compiled as a separate crate that uses your library from the outside, exactly like a user would. So it can only call `pub` items.

```text
textkit/
  Cargo.toml
  src/lib.rs
  tests/slugs.rs
```

```rust
// tests/slugs.rs
use textkit::slugify;

#[test]
fn slugs_are_url_safe() {
    let slug = slugify("Rust & Go: A Comparison?");
    assert!(slug.chars().all(|c| c.is_alphanumeric() || c == '-'));
    assert_eq!(slug, "rust-go-a-comparison");
}
```

No `#[cfg(test)]` needed: Cargo already knows everything in `tests/` is test code. One catch: this only works for library crates. A binary with only `main.rs` has nothing to import, which is one reason people keep `main.rs` thin and put the logic in `lib.rs`. I'll do exactly that in Part 11.

# Doc Tests: Examples That Can't Lie

This one surprised me most. Code examples inside `///` doc comments are compiled and run by `cargo test`:

```rust
/// Turns a post title into a URL slug.
///
/// ~~~
/// assert_eq!(textkit::slugify("Hello, World!"), "hello-world");
/// ~~~
pub fn slugify(title: &str) -> String {
    title
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join("-")
}
```

(Normally the example sits between three backticks. I used tildes here so my blog's renderer doesn't get confused; rustdoc accepts both.)

I've read plenty of READMEs where the example code no longer works because the API changed. In Rust, a stale example is a failing test.

# Filtering and Other Flags

```bash
cargo test slug              # only tests whose name contains "slug"
cargo test --lib             # only unit tests
cargo test --test slugs      # only tests/slugs.rs
cargo test -- --nocapture    # show println! output from passing tests
cargo test -- --ignored      # run tests marked #[ignore]
```

By default the test harness hides `println!` output for tests that pass, and runs tests in parallel on several threads. That second part matters: if two tests write to the same file, they can trip over each other. `cargo test -- --test-threads=1` is the escape hatch.

# What I Took Away

- `#[test]` functions in a `#[cfg(test)] mod tests` live next to the code, and can test private functions.
- `assert_eq!` shows both sides when it fails. `#[should_panic(expected = ...)]` tests panics.
- Tests can return `Result` and use `?`.
- `tests/` holds integration tests that use your crate like an outsider would.
- Doc examples are compiled and run, so documentation stays honest.

In **Part 9**, I finally face the thing I'd been avoiding since Part 3: **lifetimes**.
