---
title: Learning Rust: Part 18 - Implementing Iterator and Friends
summary: Writing my own iterator taught me what type Item really means. Then I implemented IntoIterator, Default, From, Display and Add for my own types.
tags: Rust, Traits, Iterators
---

In Part 10, I fell in love with iterator chains. `map`, `filter`, `sum`, all lazy, all compiling down to a plain loop. But I was only ever **using** iterators that someone else wrote.

This week I wanted to make my own type work in a `for` loop and in those chains. It turned out to need just one method, and it finally explained a piece of syntax I'd been skipping over: `type Item`.

# One Method Is Enough

Here's the whole `Iterator` trait, as far as you need to care:

```text
trait Iterator {
    type Item;
    fn next(&mut self) -> Option<Self::Item>;
    // ...plus about 70 methods with default implementations
}
```

Implement `next`, and you get `map`, `filter`, `take`, `zip`, `sum` and all the rest for free. That's the default-method idea from Part 7 at its best.

Fibonacci is the classic first example in every DSA class, including the ones I taught at A2SV, so it was my first iterator:

```rust
struct Fibonacci {
    current: u64,
    next: u64,
}

impl Fibonacci {
    fn new() -> Self {
        Fibonacci { current: 0, next: 1 }
    }
}

impl Iterator for Fibonacci {
    type Item = u64;

    fn next(&mut self) -> Option<Self::Item> {
        let value = self.current;
        let new_next = self.current.checked_add(self.next)?;
        self.current = self.next;
        self.next = new_next;
        Some(value)
    }
}

fn main() {
    let first: Vec<u64> = Fibonacci::new().take(10).collect();
    println!("{first:?}");

    let even_sum: u64 = Fibonacci::new()
        .take_while(|&n| n < 4_000_000)
        .filter(|n| n % 2 == 0)
        .sum();
    println!("{even_sum}");

    println!("{} numbers before u64 overflows", Fibonacci::new().count());
}
```

That second chain is Project Euler problem 2, and it reads almost like the problem statement. The `checked_add(...)?` is my favourite part: when computing the next number would overflow `u64`, `next` returns `None` and the iterator simply ends. No crash, no wraparound, and `count()` terminates.

# Associated Types vs Generics

My first question was: why `type Item` and not `Iterator<T>`, like a generic?

The answer: with a generic parameter, one type could implement `Iterator<u64>` **and** `Iterator<String>`, and then every call to `next()` would be ambiguous. An **associated type** says "for this type, there is exactly one `Item`". `Fibonacci` produces `u64`, full stop. The compiler always knows, so you never have to annotate it.

My rule of thumb now: generics when a type can implement the trait many times (like `From<T>` below), associated types when there's one natural answer.

# IntoIterator: Making for Loops Work

A `for` loop doesn't actually call `Iterator`. It calls `IntoIterator::into_iter` on whatever you give it. That's why `for x in vec` works even though `Vec` isn't an iterator itself.

So for my own collection type, I implemented it for a reference, which is what lets `for` loop over it without consuming it:

```rust
struct Playlist {
    songs: Vec<String>,
}

impl<'a> IntoIterator for &'a Playlist {
    type Item = &'a String;
    type IntoIter = std::slice::Iter<'a, String>;

    fn into_iter(self) -> Self::IntoIter {
        self.songs.iter()
    }
}

fn main() {
    let playlist = Playlist {
        songs: vec!["Tizita".to_string(), "Ambassel".to_string()],
    };
    for song in &playlist {
        println!("{song}");
    }
    println!("still mine: {} songs", playlist.songs.len());
}
```

I didn't write a new iterator here, I just handed out the `Vec`'s one. And there's that `'a` from Part 9: the items borrow from the playlist, so they can't outlive it.

# The Everyday Traits: Default, From, Display

Once I was implementing traits for my own types, I noticed how many small ones the standard library expects. Three I now implement almost by reflex:

```rust
use std::fmt;

#[derive(Debug, Default)]
struct Settings {
    port: u16,
    verbose: bool,
    name: String,
}

struct Celsius(f64);
struct Fahrenheit(f64);

impl From<Celsius> for Fahrenheit {
    fn from(c: Celsius) -> Self {
        Fahrenheit(c.0 * 9.0 / 5.0 + 32.0)
    }
}

impl fmt::Display for Fahrenheit {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{:.1}°F", self.0)
    }
}

fn main() {
    let s = Settings { port: 8080, ..Default::default() };
    println!("{s:?}");

    let hot: Fahrenheit = Celsius(30.0).into();
    println!("Addis in the afternoon: {hot}");
}
```

- **Default** gives a "zero" value. With `..Default::default()` I only write the fields I care about, which is the closest thing to Python's keyword arguments with defaults.
- **From** is the conversion trait. Implement `From`, and you get `.into()` for free in the other direction.
- **Display** is what `{}` uses. `Debug` (`{:?}`) is for me, `Display` is for users.

# Operator Overloading Is Just Traits

In C++, operator overloading always felt a bit magical. In Rust, `a + b` is just sugar for `Add::add(a, b)`:

```rust
use std::ops::Add;

#[derive(Debug, Clone, Copy, PartialEq)]
struct Vec2 {
    x: f64,
    y: f64,
}

impl Add for Vec2 {
    type Output = Vec2;

    fn add(self, other: Vec2) -> Vec2 {
        Vec2 { x: self.x + other.x, y: self.y + other.y }
    }
}

fn main() {
    let a = Vec2 { x: 1.0, y: 2.0 };
    let b = Vec2 { x: 0.5, y: -1.0 };
    let c = a + b;
    println!("{c:?}");
    assert_eq!(c, Vec2 { x: 1.5, y: 1.0 });
}
```

And there's another associated type: `Output`. Same idea as `Item`, the trait decides what type comes out, once, per implementation.

You can only overload the operators that have traits in `std::ops`. No inventing new operators like in some languages. I think that's a good limit.

# What I Took Away

- Implementing `Iterator` takes one method, `next`, and you get every adapter for free.
- An **associated type** means "one answer per implementation". Generics mean "many".
- `for` loops call `IntoIterator`, so implementing it for `&MyType` makes loops just work.
- `Default`, `From` and `Display` are small traits that make a type feel native.
- Operators are traits in `std::ops`, with `Output` as an associated type.

In **Part 19**, I start the part of Rust I've been putting off: **async**, and why a Rust future does nothing until you await it.
