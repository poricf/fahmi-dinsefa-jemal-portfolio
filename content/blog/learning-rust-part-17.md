---
title: Learning Rust: Part 17 - Pattern Matching, Level Two
summary: Back in Part 3, match was just a nicer switch. This week I learned patterns go much deeper: destructuring, guards, @ bindings, let-else and matches!.
tags: Rust, Pattern Matching, Enums
---

Last week with serde, I kept writing code like `if let Some(x) = config.get("port")` and nesting it three levels deep. It worked, but it looked bad. So this week I went back to something I thought I already knew: pattern matching.

In Part 3, I used `match` as a better `switch`. It turns out that was the shallow end. Patterns show up everywhere in Rust: in `let`, in function parameters, in `for` loops. Once I saw that, a lot of my clumsy code got shorter.

# Destructuring Everything

A pattern can take a value apart in the same shape it was built. Structs, tuples, enums, nested together:

```rust
struct Point {
    x: i32,
    y: i32,
}

enum Shape {
    Circle { center: Point, radius: u32 },
    Line(Point, Point),
}

fn describe(shape: &Shape) -> String {
    match shape {
        Shape::Circle { center: Point { x: 0, y: 0 }, radius } => {
            format!("circle at the origin, radius {radius}")
        }
        Shape::Circle { center, radius } => {
            format!("circle at ({}, {}), radius {radius}", center.x, center.y)
        }
        Shape::Line(Point { x: x1, y: y1 }, Point { x: x2, y: y2 }) => {
            format!("line from ({x1}, {y1}) to ({x2}, {y2})")
        }
    }
}

fn main() {
    let c = Shape::Circle { center: Point { x: 0, y: 0 }, radius: 3 };
    let l = Shape::Line(Point { x: 1, y: 2 }, Point { x: 4, y: 6 });
    println!("{}", describe(&c));
    println!("{}", describe(&l));
}
```

The first arm only matches circles **at the origin**, because `x: 0, y: 0` is a pattern too, not just a name. Order matters: arms are tried top to bottom.

One thing that confused me: I matched on `&Shape`, but I didn't write `&Shape::Circle`. That's **match ergonomics**. When you match a reference against a non-reference pattern, Rust automatically binds the fields as references. So `radius` here is a `&u32`, not a `u32`.

Function parameters and `for` loops take patterns as well:

```rust
fn distance((x1, y1): (f64, f64), (x2, y2): (f64, f64)) -> f64 {
    ((x2 - x1).powi(2) + (y2 - y1).powi(2)).sqrt()
}

fn main() {
    println!("{}", distance((0.0, 0.0), (3.0, 4.0)));

    let scores = vec![("Abebe", 90), ("Sara", 75)];
    for (i, (name, score)) in scores.iter().enumerate() {
        println!("{i}: {name} got {score}");
    }
}
```

That `(i, (name, score))` is something I used to write as `item[1][0]` in Python.

# Guards, Ranges and @

Sometimes the shape isn't enough and you need a condition. That's a **match guard**:

```rust
fn classify(n: i32) -> &'static str {
    match n {
        i32::MIN..=-1 => "negative",
        0 => "zero",
        x if x % 2 == 0 => "positive and even",
        _ => "positive and odd",
    }
}

fn main() {
    for n in [-5, 0, 4, 7] {
        println!("{n} is {}", classify(n));
    }
}
```

`1..=9` style **ranges** work for integers and `char`. And `|` lets one arm cover several patterns.

The one I'd never seen before is `@`. It lets you test a value against a pattern **and** keep it in a variable at the same time:

```rust
fn grade(score: u32) -> String {
    match score {
        s @ 90..=100 => format!("A ({s})"),
        s @ 75..=89 => format!("B ({s})"),
        s @ (50..=74 | 101..) => format!("check this one: {s}"),
        s => format!("F ({s})"),
    }
}

fn main() {
    println!("{}", grade(95));
    println!("{}", grade(80));
    println!("{}", grade(120));
    println!("{}", grade(10));
}
```

Without `@`, I'd have to match the range and then use the original variable, which gets awkward once the value is nested inside a struct.

# let-else: My New Favourite

This is the one that fixed last week's nesting problem. In Python I write early returns all the time:

```text
if not line: return None
```

In Rust, I used to do this with `match` or `if let` and an extra level of indentation for the rest of the function. `let-else` flattens it:

```rust
fn parse_pair(line: &str) -> Option<(String, u16)> {
    let Some((key, value)) = line.split_once('=') else {
        return None;
    };
    let Ok(port) = value.trim().parse::<u16>() else {
        eprintln!("bad number in: {line}");
        return None;
    };
    Some((key.trim().to_string(), port))
}

fn main() {
    println!("{:?}", parse_pair("port = 8080"));
    println!("{:?}", parse_pair("port = lots"));
    println!("{:?}", parse_pair("nothing here"));
}
```

The rule is that the `else` block **must diverge**: `return`, `break`, `continue` or panic. The compiler enforces it, so after the `let`, the variables are guaranteed to exist. The happy path stays on the left edge of the screen.

(Of course, the `?` operator from Part 4 also works on `Option`. `let-else` shines when you want to do something in the failure case, like log, or when the pattern isn't just `Some`.)

# while let and matches!

`while let` keeps looping as long as a pattern matches. The classic example is draining a stack, which, coming from competitive programming, I do a lot:

```rust
fn main() {
    let mut stack = vec![1, 2, 3];
    while let Some(top) = stack.pop() {
        println!("popped {top}");
    }
}
```

And `matches!` is for when you just need a `bool`:

```rust
#[derive(Debug)]
enum Token {
    Number(i64),
    Plus,
    Minus,
    LParen,
    RParen,
}

fn main() {
    let tokens = vec![Token::Number(2), Token::Plus, Token::LParen, Token::Number(3), Token::RParen];
    let operators = tokens
        .iter()
        .filter(|t| matches!(t, Token::Plus | Token::Minus))
        .count();
    let big = tokens.iter().any(|t| matches!(t, Token::Number(n) if *n > 2));
    println!("{operators} operator(s), any number > 2: {big}");
}
```

This is a little tokenizer from my compilers course, rewritten in Rust. Notice that guards work inside `matches!` too.

# Refutable vs Irrefutable

The error that tied it all together for me was this:

```rust
fn main() {
    let maybe: Option<i32> = Some(5);
    // let Some(x) = maybe;
    // ERROR: refutable pattern in local binding
    let Some(x) = maybe else { return };
    println!("{x}");
}
```

A plain `let` needs an **irrefutable** pattern, one that can't fail, like `(a, b)` for a tuple. `Some(x)` can fail, because the value might be `None`. So you need `match`, `if let`, `while let` or `let-else`, which all give you somewhere to go when it doesn't match. Once I understood that split, the error messages stopped feeling random.

# What I Took Away

- Patterns aren't just for `match`. They work in `let`, function parameters and `for` loops.
- Match guards (`if ...`), ranges (`1..=9`) and `|` cover what the shape alone can't.
- `@` tests a value and keeps it at the same time.
- `let-else` keeps the happy path flat. The `else` must leave the scope.
- `matches!` turns a pattern into a `bool`, and `while let` loops until a pattern stops matching.

In **Part 18**, I write my own iterator by implementing the `Iterator` trait, and finally understand what `type Item` means.
