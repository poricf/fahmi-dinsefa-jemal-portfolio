---
title: Learning Rust: Part 9 - Lifetimes, Demystified
summary: The 'a that made me close my laptop. Lifetimes don't make anything live longer: they describe how long a borrow is valid.
tags: Rust, Lifetimes, Borrowing
---

Every Rust learner has a moment of dread when they see their first `'a`. For me it was a compiler error that said `missing lifetime specifier`, and I closed the laptop.

This week I opened it again. Lifetimes turned out to be less scary than their reputation, once I understood what question they're answering.

# The Question: How Long Is This Reference Valid?

Part 2 was about **who owns** a value. Lifetimes are about **how long a borrow is allowed to live**. The goal is to make one bug impossible: the dangling reference.

```rust
fn main() {
    let r;
    {
        let x = 5;
        r = &x;
        // x is dropped at the end of this block...
    }
    // println!("{r}"); // ERROR: `x` does not live long enough
}
```

In C this compiles, and `r` points at stack memory that's already gone. Rust's borrow checker compares how long `r` is used with how long `x` exists, and refuses.

# When the Compiler Needs Your Help

Most of the time, the compiler works out lifetimes on its own. It gets stuck when a function takes **several** references and returns one:

```rust
// fn longest(a: &str, b: &str) -> &str { ... }
// ERROR: missing lifetime specifier
```

The compiler doesn't know if the returned reference comes from `a` or `b`, so it can't check the caller. You have to tell it:

```rust
fn longest<'a>(a: &'a str, b: &'a str) -> &'a str {
    if a.len() > b.len() { a } else { b }
}

fn main() {
    let s1 = String::from("borrow checker");
    let result;
    {
        let s2 = String::from("lifetimes");
        result = longest(&s1, &s2);
        println!("Longest: {result}");
    }
    // println!("{result}"); // ERROR: s2 might be what result points to
}
```

Here's the key insight that unlocked it for me: **`'a` doesn't make anything live longer.** It's not an instruction. It's a **description**: "the returned reference is valid for as long as both inputs are valid." The compiler uses that description to check every caller.

# Elision: Why You Rarely Write Them

I'd written dozens of functions that returned references without any `'a`. Why did those work? **Lifetime elision rules**. The compiler fills in the obvious cases:

1. Every reference parameter gets its own lifetime.
2. If there's exactly one input lifetime, the output gets it.
3. If one of the inputs is `&self` or `&mut self`, the output gets `self`'s lifetime.

```rust
// You write this:
fn first_word(s: &str) -> &str {
    s.split_whitespace().next().unwrap_or("")
}

// The compiler reads it as this:
// fn first_word<'a>(s: &'a str) -> &'a str
```

So you only write lifetimes when there's real ambiguity. That's much rarer than the memes suggest.

# Structs That Borrow

Back in Part 3, I made all my struct fields `String` to avoid this. Here's what it looks like when a struct holds a reference:

```rust
struct Excerpt<'a> {
    text: &'a str,
}

impl<'a> Excerpt<'a> {
    fn text(&self) -> &str {
        self.text
    }
}

fn main() {
    let novel = String::from("Call me Ishmael. Some years ago...");
    let first = novel.split('.').next().unwrap();
    let excerpt = Excerpt { text: first };
    println!("{}", excerpt.text());
}
```

`Excerpt<'a>` says: "an `Excerpt` can't outlive the text it borrows." If `novel` were dropped while `excerpt` was still in use, the program wouldn't compile.

Owning (`String`) is simpler. Borrowing (`&'a str`) avoids copying. Now I understand the trade-off instead of avoiding it.

# 'static

One special lifetime: `'static` means "valid for the whole program". String literals are `&'static str` because they're stored in the binary itself.

```rust
fn main() {
    let greeting: &'static str = "I live forever";
    println!("{greeting}");
}
```

A warning I picked up from reading forums: when the compiler suggests adding `'static`, it's often the wrong fix. Usually the real fix is to own the data instead.

# What I Took Away

- Lifetimes describe **how long a borrow is valid**. They don't change how long anything lives.
- You only write them when the compiler can't infer which input a returned reference came from.
- Elision handles the common cases, so most code has no `'a` at all.
- A struct holding references needs a lifetime, and owning the data is often simpler.

After weeks on the "hard" side of Rust, **Part 10** is the fun side: **closures and iterators**, the point where Rust started feeling like Python.
