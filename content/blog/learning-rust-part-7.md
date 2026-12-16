---
title: Learning Rust: Part 7 - Traits & Generics
summary: No classes, no inheritance. Traits and generics share behaviour between types, and the generic code costs nothing at runtime.
tags: Rust, Traits, Generics
---

I learned object-oriented programming in Java: classes, inheritance, `extends`, `abstract`. Rust has none of that. No classes. No inheritance.

What it has instead is **traits**. This week I learned that I hadn't been missing inheritance at all.

# Traits: Shared Behaviour

A trait describes what a type can **do**. It's close to a Java interface.

```rust
trait Summary {
    fn summarize(&self) -> String;

    // A default implementation that types can override
    fn preview(&self) -> String {
        format!("{} (read more...)", self.summarize())
    }
}

struct Post {
    title: String,
    author: String,
}

struct Tweet {
    username: String,
    text: String,
}

impl Summary for Post {
    fn summarize(&self) -> String {
        format!("{} by {}", self.title, self.author)
    }
}

impl Summary for Tweet {
    fn summarize(&self) -> String {
        format!("@{}: {}", self.username, self.text)
    }
}

fn main() {
    let p = Post { title: String::from("Learning Rust"), author: String::from("Fahmi") };
    let t = Tweet { username: String::from("fahmi"), text: String::from("Traits are great") };
    println!("{}", p.summarize());
    println!("{}", t.summarize());
    println!("{}", t.preview());
}
```

The difference from Java: you can implement **your** trait for **someone else's** type. I can write `impl Summary for Vec<String>` if I want. Behaviour isn't locked into a class hierarchy at the moment you define the type.

# Generics: Write It Once

Generics let a function work with many types. Here's the classic "largest element" function:

```rust
fn largest<T: PartialOrd + Copy>(list: &[T]) -> T {
    let mut largest = list[0];
    for &item in list {
        if item > largest {
            largest = item;
        }
    }
    largest
}

fn main() {
    println!("{}", largest(&[34, 50, 25, 100, 65]));
    println!("{}", largest(&[1.5, 0.2, 9.9]));
    println!("{}", largest(&['r', 'u', 's', 't']));
}
```

`T: PartialOrd + Copy` is a **trait bound**. It says: "T can be any type, **as long as** it can be compared and copied." Without the bound, `item > largest` wouldn't compile, because the compiler can't assume every type supports `>`.

C++ templates let you write this without saying what `T` needs, and you get a page of error messages when it goes wrong. Rust makes you state the contract up front.

# impl Trait and where Clauses

Two styles that make signatures easier to read:

```rust
use std::fmt::Display;

// "Some type that implements Summary"
fn notify(item: &impl Summary) {
    println!("Breaking news! {}", item.summarize());
}

// A where clause when the bounds get long
fn print_pair<T, U>(a: T, b: U)
where
    T: Display,
    U: Display + Clone,
{
    println!("{a} and {b}");
}
```

# Zero-Cost Abstractions

This is the part that blew my mind. When you call a generic function with an `i32`, the compiler generates an `i32`-only copy of it (this is called **monomorphization**). There's no runtime lookup and no boxing. The generic code is as fast as if you had written it by hand for each type.

If you **do** want runtime dispatch (for example, a list of different types that all implement one trait), you ask for it explicitly with `dyn`:

```rust
fn main() {
    let items: Vec<Box<dyn Summary>> = vec![
        Box::new(Post { title: String::from("Part 6"), author: String::from("Fahmi") }),
        Box::new(Tweet { username: String::from("rustlang"), text: String::from("1.85 is out") }),
    ];

    for item in &items {
        println!("{}", item.summarize());
    }
}
```

Rust doesn't choose static or dynamic dispatch for you. You choose, and you can see the choice in the code.

# Derive: Free Traits

Many common traits can be generated for you:

```rust
#[derive(Debug, Clone, PartialEq)]
struct Point {
    x: i32,
    y: i32,
}

fn main() {
    let a = Point { x: 1, y: 2 };
    let b = a.clone();
    println!("{:?} == {:?}: {}", a, b, a == b);
}
```

That `#[derive(...)]` line is a macro writing the trait implementations for you. Remember the `!` on `println!` from Part 0? Macros are everywhere.

# What I Took Away

- **Traits** define shared behaviour without inheritance, and you can add them to types you didn't write.
- **Generics** with **trait bounds** state what a type must support, up front.
- Generic code is **zero-cost** because of monomorphization. `dyn Trait` is opt-in runtime dispatch.
- **#[derive]** gives you `Debug`, `Clone`, `PartialEq` and more for free.

In **Part 8**, I learn how Rust tests code, before facing the thing I'd been avoiding since Part 3: **lifetimes**.
