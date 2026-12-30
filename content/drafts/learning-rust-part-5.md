---
title: Learning Rust: Part 5 - Strings, Vectors & HashMaps
summary: Why Rust has two string types, why s[0] doesn't compile (Amharic helps explain it), and the collections I use every day.
tags: Rust, Strings, Collections
---

I thought strings would be the easy week. Every language has strings. Then I tried to get the first character of a string with `s[0]`, and the compiler refused.

# String vs &str

Rust has two main string types, and the difference is ownership (again).

- **String**: owned, growable, lives on the heap. Like a `Vec` of bytes that is guaranteed to be valid UTF-8.
- **&str**: a borrowed **slice** of string data. It points into a `String`, or into text baked into the binary.

```rust
fn main() {
    let literal: &str = "hello";              // baked into the binary
    let mut owned: String = String::from("hello");
    owned.push_str(", world");                // String can grow

    let slice: &str = &owned[0..5];           // borrow part of it
    println!("{literal} | {owned} | {slice}");
}
```

The rule I now follow: **functions take `&str`, structs own `String`.** A function that takes `&str` accepts both a literal and a borrowed `String`, so it's more flexible:

```rust
fn shout(s: &str) -> String {
    s.to_uppercase()
}

fn main() {
    let name = String::from("fahmi");
    println!("{}", shout(&name));    // &String turns into &str automatically
    println!("{}", shout("rust"));
}
```

# Why s[0] Doesn't Work

Rust strings are UTF-8. One "character" can take 1 to 4 bytes. I'm Ethiopian, and Amharic letters like ሰላም take 3 bytes each. If `s[0]` returned a byte, it would hand you a third of a letter.

```rust
fn main() {
    let word = "ሰላም";
    println!("bytes: {}", word.len());              // 9
    println!("chars: {}", word.chars().count());    // 3

    for c in word.chars() {
        println!("{c}");
    }
}
```

So Rust makes you choose what you mean: `.bytes()` for bytes, `.chars()` for Unicode scalar values. Python hides this from you. Rust makes you decide. Annoying at first, but correct.

# Vec: The Workhorse

`Vec<T>` is a growable array, and I use it for everything.

```rust
fn main() {
    let mut scores: Vec<i32> = Vec::new();
    scores.push(90);
    scores.push(75);

    let more = vec![60, 85];
    scores.extend(more);

    // Indexing panics if out of bounds...
    println!("first: {}", scores[0]);

    // ...while .get() returns an Option
    match scores.get(10) {
        Some(s) => println!("score: {s}"),
        None => println!("no score at index 10"),
    }
}
```

Look at `.get()`: it returns an `Option`, the type from Part 3. The pieces I've learned keep coming back.

# The Borrow Checker Strikes Again

This one cost me an evening:

```rust
fn main() {
    let mut v = vec![1, 2, 3];
    let first = &v[0];
    // v.push(4); // ERROR: cannot borrow `v` as mutable
    println!("first: {first}");
    v.push(4); // fine here: `first` is no longer used
}
```

Why? `push` might need more space, so the `Vec` moves its data to a new place in memory. `first` would then point at freed memory. In C++, this exact bug (iterator invalidation) is a classic crash. In Rust it doesn't compile.

# HashMap

For key-value data, there's `HashMap`. Its `entry` API was the thing that impressed me most:

```rust
use std::collections::HashMap;

fn main() {
    let text = "the quick brown fox jumps over the lazy dog the end";
    let mut counts: HashMap<&str, u32> = HashMap::new();

    for word in text.split_whitespace() {
        *counts.entry(word).or_insert(0) += 1;
    }

    println!("'the' appears {} times", counts["the"]);
}
```

`entry(word).or_insert(0)` means "give me a mutable reference to this key's value, inserting 0 if it's missing". That's one line, with one hash lookup. As someone who does competitive programming, I appreciate that.

# What I Took Away

- **String** owns its text. **&str** borrows it. Functions should usually take `&str`.
- Strings are UTF-8, so there's no `s[0]`. Pick `.chars()` or `.bytes()`.
- **Vec** and **HashMap** cover most of what you need, and `.get()` gives you an `Option` instead of a crash.
- The borrow checker catches iterator invalidation before your program even runs.

In **Part 6**, my code finally outgrows one file, so I learn how Rust organises it: **modules, crates and Cargo**.
