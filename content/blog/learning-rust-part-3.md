---
title: Learning Rust: Part 3 - Structs, Enums & Pattern Matching
summary: Structs felt familiar. Enums didn't: in Rust they carry data, match makes you handle every case, and null is gone entirely.
tags: Rust, Enums, Pattern Matching
---

After weeks of fighting the Borrow Checker, I needed a win. I wanted to build something that looked like real data. Rust's answer to that is **structs** and **enums**, and the enums turned out to be the first thing in Rust I fell in love with.

# Structs: Nothing Surprising (At First)

If you have written C or a Python dataclass, structs feel like home.

```rust
struct User {
    username: String,
    email: String,
    active: bool,
    login_count: u64,
}

fn main() {
    let user = User {
        username: String::from("fahmi"),
        email: String::from("fahmi@example.com"),
        active: true,
        login_count: 1,
    };
    println!("{} is active: {}", user.username, user.active);
}
```

Notice the fields are `String`, not `&str`. That was a deliberate choice I only understood after Part 2: the struct **owns** its data. If I used references, I'd have to prove to the compiler the data lives at least as long as the struct. That's lifetimes, and I was not ready for lifetimes yet.

# impl Blocks: Methods Live Elsewhere

Rust separates data from behaviour. The struct holds the fields, and an `impl` block holds the methods.

```rust
struct Rectangle {
    width: u32,
    height: u32,
}

impl Rectangle {
    // An "associated function": no self, called with Rectangle::square(5)
    fn square(size: u32) -> Rectangle {
        Rectangle { width: size, height: size }
    }

    // A method that only reads: &self
    fn area(&self) -> u32 {
        self.width * self.height
    }

    // A method that changes the struct: &mut self
    fn scale(&mut self, factor: u32) {
        self.width *= factor;
        self.height *= factor;
    }
}

fn main() {
    let mut r = Rectangle::square(3);
    r.scale(2);
    println!("Area: {}", r.area()); // 36
}
```

Look at `&self` versus `&mut self`. That is Part 2 again! The method signature tells you, and the compiler, whether it borrows immutably or mutably. Ownership isn't a separate topic. It shows up in every function you write.

# Enums: This Is Where It Clicked

In C or Java, an enum is basically a named integer. In Rust, each variant can **carry its own data**.

```rust
enum Message {
    Quit,
    Move { x: i32, y: i32 },
    Write(String),
    ChangeColor(u8, u8, u8),
}
```

One type, four completely different shapes. In Java I would have needed an interface and four classes.

# match: The Compiler Checks Your Homework

You take an enum apart with `match`.

```rust
fn handle(msg: Message) {
    match msg {
        Message::Quit => println!("Quitting"),
        Message::Move { x, y } => println!("Moving to ({x}, {y})"),
        Message::Write(text) => println!("Text: {text}"),
        Message::ChangeColor(r, g, b) => println!("Color: #{r:02x}{g:02x}{b:02x}"),
    }
}
```

Here is the part that got me: if I delete one of those arms, **the code doesn't compile**. `match` must be exhaustive. Add a new variant to `Message` next month, and the compiler will list every `match` in the codebase that forgot about it.

In competitive programming I have lost points for forgetting an edge case. Here the compiler won't let me forget.

# Option: Where Did null Go?

Rust has no `null`. Tony Hoare, who invented null references, called them his "billion-dollar mistake". Rust uses an enum instead:

```rust
enum Option<T> {
    None,
    Some(T),
}
```

(You don't write that yourself; it's in the standard library.) A value that might be missing has the type `Option<T>`, so you **cannot** forget to check it:

```rust
fn find_user(id: u32) -> Option<String> {
    if id == 1 {
        Some(String::from("fahmi"))
    } else {
        None
    }
}

fn main() {
    match find_user(2) {
        Some(name) => println!("Found {name}"),
        None => println!("No such user"),
    }

    // When you only care about one case:
    if let Some(name) = find_user(1) {
        println!("Hello, {name}");
    }
}
```

In Python, `None` can sneak into any variable and blow up three functions later with `AttributeError: 'NoneType' object has no attribute...`. In Rust, the possibility of "nothing" is written in the type. You deal with it where it appears.

# What I Took Away

- **Structs** own their data, and **impl** blocks give them behaviour.
- **Enums** can hold data, which makes them far more powerful than I expected.
- **match** is exhaustive, so the compiler keeps track of your edge cases.
- **Option** replaces null, and the type system makes you handle the missing case.

In **Part 4**, I look at Option's sibling, `Result`, and how Rust handles errors without exceptions.
