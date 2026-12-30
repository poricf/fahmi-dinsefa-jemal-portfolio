---
title: Learning Rust: Part 6 - Modules, Crates & Cargo
summary: My main.rs got too long, so I learned how Rust organises code: modules, pub and use, files as modules, crates.io dependencies, semver and Cargo.lock.
tags: Rust, Cargo, Modules
---

By the end of Part 5 my `main.rs` was about 300 lines of structs, enums, string helpers and a `HashMap` word counter, all in one file. In Python I would have split it into a few files and written `import`. This week I learned how Rust does that, and it is stricter than Python in a way I ended up liking.

# Modules: Namespaces With Privacy

A module is a named box for code. You can write one inline with `mod`:

```rust
mod geometry {
    pub struct Point {
        pub x: f64,
        pub y: f64,
    }

    pub fn distance(a: &Point, b: &Point) -> f64 {
        square(a.x - b.x) + square(a.y - b.y)
    }

    // No `pub`: only code inside `geometry` can call this
    fn square(v: f64) -> f64 {
        v * v
    }
}

fn main() {
    let a = geometry::Point { x: 0.0, y: 0.0 };
    let b = geometry::Point { x: 3.0, y: 4.0 };
    println!("{}", geometry::distance(&a, &b).sqrt()); // 5
    // geometry::square(2.0); // ERROR: function `square` is private
}
```

The big difference from Python: **everything is private by default**. In Python, a leading underscore is a polite request. In Rust, if you didn't write `pub`, the code outside the module can't touch it. The compiler enforces it.

It goes down to struct fields too. A `pub struct` with private fields can only be built inside its module, which is how you force people to go through a constructor:

```rust
mod bank {
    pub struct Account {
        pub owner: String,
        balance: u64, // private
    }

    impl Account {
        pub fn new(owner: &str) -> Account {
            Account { owner: owner.to_string(), balance: 0 }
        }

        pub fn deposit(&mut self, amount: u64) {
            self.balance += amount;
        }

        pub fn balance(&self) -> u64 {
            self.balance
        }
    }
}

fn main() {
    let mut acc = bank::Account::new("fahmi");
    acc.deposit(50);
    // acc.balance = 1_000_000; // ERROR: field `balance` is private
    println!("{} has {}", acc.owner, acc.balance());
}
```

This is the same idea as `private` fields in Java, but it works on the module, not the class.

# Files Are Modules

Inline modules are nice for examples, but the real point is splitting files. The rule: `mod geometry;` (with a semicolon, no body) tells the compiler "the contents are in `geometry.rs` next to me".

```text
src/
  main.rs
  geometry.rs
  text/
    mod.rs     (or src/text.rs, the newer style)
    counter.rs
```

```rust
// src/main.rs
mod geometry;
mod text;

use geometry::Point;
use text::counter::word_counts;

fn main() {
    let p = Point { x: 1.0, y: 2.0 };
    println!("{} {}", p.x, p.y);
    println!("{:?}", word_counts("a b a"));
}
```

```rust
// src/text/mod.rs
pub mod counter;
```

The thing that confused me for a whole evening: creating `counter.rs` does **nothing** on its own. Unlike Python, where any `.py` file is importable, a Rust file is only part of the program if some parent declares it with `mod`. I kept getting "unresolved import" and staring at a file that clearly existed.

# use, crate, super

`use` just creates a shortcut to a path. Paths can start from a few places:

- `crate::` is the root of your crate (like an absolute path).
- `super::` is the parent module (like `..`).
- `self::` is the current module.

```rust
mod shapes {
    pub mod circle {
        pub fn area(r: f64) -> f64 {
            super::PI_ISH * r * r
        }
    }

    const PI_ISH: f64 = 3.14;
}

use crate::shapes::circle;

fn main() {
    println!("{}", circle::area(2.0)); // 12.56
}
```

Notice that `circle` can read the private `PI_ISH` from its parent. Child modules can see their ancestors' private items, but parents can't see their children's private items. It took me a minute, but it makes sense: the inner module is part of the outer one's implementation.

# Crates and Cargo.toml

A **crate** is one compilation unit: either a binary (has `main.rs`) or a library (has `lib.rs`). A **package** is what `cargo new` gives you, with a `Cargo.toml` describing it.

Adding a dependency from crates.io is one line. This week's exercise was a number-guessing game, so I needed random numbers:

```toml
[package]
name = "guess"
version = "0.1.0"
edition = "2021"

[dependencies]
rand = "0.8"
```

```rust
use rand::Rng;

fn main() {
    let secret = rand::thread_rng().gen_range(1..=100);
    println!("I picked {secret}");
}
```

You can also run `cargo add rand` and it edits `Cargo.toml` for you. Coming from `pip install` plus a `requirements.txt` I always forgot to update, having one tool do both felt good. It's close to how Go modules work, which I'd used a little.

# The Commands I Actually Use

```bash
cargo check            # type-check only, fastest feedback
cargo build            # debug build into target/debug
cargo run              # build + run
cargo run --release    # optimised build, much faster binary
cargo add serde        # add a dependency
```

`cargo check` became my most-used command. It doesn't produce a binary, so it's quick, and most of my time in Rust is spent getting the compiler to agree with me anyway.

# Semver and Cargo.lock

`rand = "0.8"` does not mean exactly 0.8.0. Cargo reads it as "any version compatible with 0.8", which means `>=0.8.0, <0.9.0`. For crates at 1.0 or above, `"1.2"` means `>=1.2.0, <2.0.0`. The idea is semantic versioning: a new major version (or a new minor version while still at 0.x) is allowed to break you, anything else isn't.

So which exact version did I get? That's written in **Cargo.lock**, which Cargo generates on the first build. It pins every dependency, including the dependencies of dependencies, so the next build uses the same versions. `cargo update` is how you move them forward on purpose.

For a program (binary) you commit `Cargo.lock` so everyone builds the same thing. It's the reproducibility I wanted from `pip freeze` but never set up properly.

# What I Took Away

- **Modules** are namespaces, and everything is **private by default**.
- A file is only a module if a parent declares it with `mod name;`.
- `use` creates shortcuts. `crate::`, `super::` and `self::` say where a path starts.
- **Cargo.toml** lists dependencies with semver ranges. **Cargo.lock** pins the exact versions.
- `cargo check` is the fastest feedback loop in Rust.

In **Part 7**, I look at the feature that replaced inheritance for me: **traits and generics**.
