---
title: Learning Rust: Part 15 - Trait Objects and OOP Without Inheritance
summary: How I do Java-style polymorphism in Rust with dyn Trait, what object safety means, and why I often end up using an enum instead.
tags: Rust, Traits, OOP
---

In Part 7, traits replaced interfaces for me, and generics let one function work with many types. But generics have a limit I didn't notice until this week. A `Vec<T>` holds one `T`. What if I want a list of different shapes, the way Java gives me `List<Shape>` holding circles and squares together?

After last week's threads, this felt like a calmer topic. It turned out to be the week where my Java habits and Rust finally met.

# The Problem With Generics Here

```rust
trait Shape {
    fn area(&self) -> f64;
    fn name(&self) -> String;
}

struct Circle { r: f64 }
struct Square { side: f64 }

impl Shape for Circle {
    fn area(&self) -> f64 { 3.14159 * self.r * self.r }
    fn name(&self) -> String { format!("circle r={}", self.r) }
}

impl Shape for Square {
    fn area(&self) -> f64 { self.side * self.side }
    fn name(&self) -> String { format!("square side={}", self.side) }
}

fn main() {
    // let shapes = vec![Circle { r: 1.0 }, Square { side: 2.0 }]; // ERROR: mismatched types
}
```

A `Vec` needs every element to be the same type, and the same size. `Circle` and `Square` are different types. A generic `Vec<T: Shape>` doesn't help either, because `T` is still one concrete type, picked at compile time.

# dyn Trait: Deciding at Runtime

The answer is a **trait object**: `dyn Shape`, meaning "some type that implements `Shape`, I don't know which". Since its size isn't known, it always lives behind a pointer, like `Box<dyn Shape>` or `&dyn Shape`.

```rust
fn main() {
    let shapes: Vec<Box<dyn Shape>> = vec![
        Box::new(Circle { r: 1.0 }),
        Box::new(Square { side: 2.0 }),
    ];

    let mut total = 0.0;
    for s in &shapes {
        println!("{} -> {:.2}", s.name(), s.area());
        total += s.area();
    }
    println!("total = {total:.2}");
}
```

```text
circle r=1 -> 3.14
square side=2 -> 4.00
total = 7.14
```

That's the Java version, almost line for line. `Box` from Part 12 shows up again: it gives the unknown-sized value a fixed-size home.

# What Actually Happens: Static vs Dynamic Dispatch

This is where my compilers course helped. A `Box<dyn Shape>` is a **fat pointer**: two pointers, one to the data and one to a **vtable**, a table of function pointers for that type's `area` and `name`. Calling `s.area()` looks up the function in the table at runtime. That's dynamic dispatch, and it's how Java and C++ virtual methods work too.

Generics do the opposite. With `fn print_area<T: Shape>(s: &T)`, the compiler makes a separate copy of the function for each type you call it with (monomorphization), so every call is direct and can be inlined.

```rust
// Static dispatch: one copy per type, decided at compile time
fn describe_static<T: Shape>(s: &T) -> String {
    format!("{} has area {:.2}", s.name(), s.area())
}

// Dynamic dispatch: one copy, looks up the method at runtime
fn describe_dyn(s: &dyn Shape) -> String {
    format!("{} has area {:.2}", s.name(), s.area())
}
```

My rule now: generics by default, `dyn` when I truly need different types mixed together, or want to keep the binary smaller. The vtable cost is small, but it's not zero, and it's nice that Rust makes me choose instead of choosing for me.

# Object Safety: Not Every Trait Can Be dyn

I tried to make a trait object out of a trait with a method that returns `Self`:

```rust
trait Cloner {
    fn duplicate(&self) -> Self;
}

// fn use_it(x: &dyn Cloner) {} // ERROR: the trait `Cloner` cannot be made into an object
```

It makes sense once you think about the vtable. If the caller doesn't know the concrete type, it can't know what `Self` is or how big the return value would be. Generic methods have the same problem: the vtable would need one entry for every possible type parameter, which is infinite.

The rules (newer compilers call it "dyn compatible" instead of "object safe") roughly say: methods can't return `Self` and can't have their own generic type parameters. If only one method is the problem, you can exclude it from the trait object with `where Self: Sized`:

```rust
trait Cloner {
    fn describe(&self) -> String;

    fn duplicate(&self) -> Self
    where
        Self: Sized;
}

struct Sheep;

impl Cloner for Sheep {
    fn describe(&self) -> String { "a sheep".to_string() }
    fn duplicate(&self) -> Self { Sheep }
}

fn use_it(x: &dyn Cloner) -> String {
    x.describe() // fine; duplicate() just isn't callable through dyn
}

fn main() {
    println!("{}", use_it(&Sheep));
    println!("{}", Sheep.duplicate().describe());
}
```

# The State Pattern, Two Ways

The Rust Book has a blog-post workflow example: a post goes from Draft, to PendingReview, to Published. In Java I would write the State pattern with an interface and three classes. Here's that version in Rust with trait objects:

```rust
trait State {
    fn request_review(self: Box<Self>) -> Box<dyn State>;
    fn approve(self: Box<Self>) -> Box<dyn State>;
    fn name(&self) -> &'static str;
}

struct Draft;
struct PendingReview;
struct Published;

impl State for Draft {
    fn request_review(self: Box<Self>) -> Box<dyn State> { Box::new(PendingReview) }
    fn approve(self: Box<Self>) -> Box<dyn State> { self }
    fn name(&self) -> &'static str { "draft" }
}

impl State for PendingReview {
    fn request_review(self: Box<Self>) -> Box<dyn State> { self }
    fn approve(self: Box<Self>) -> Box<dyn State> { Box::new(Published) }
    fn name(&self) -> &'static str { "pending review" }
}

impl State for Published {
    fn request_review(self: Box<Self>) -> Box<dyn State> { self }
    fn approve(self: Box<Self>) -> Box<dyn State> { self }
    fn name(&self) -> &'static str { "published" }
}

fn main() {
    let mut state: Box<dyn State> = Box::new(Draft);
    println!("{}", state.name());
    state = state.request_review();
    println!("{}", state.name());
    state = state.approve();
    println!("{}", state.name());
}
```

`self: Box<Self>` was new to me: the method takes ownership of the boxed state and returns a new one, so the old state can't be used afterwards.

It works, and it's very Java. But then I wrote the version that Part 3 me would have written:

```rust
#[derive(Debug, Clone, Copy, PartialEq)]
enum PostState {
    Draft,
    PendingReview,
    Published,
}

impl PostState {
    fn request_review(self) -> PostState {
        match self {
            PostState::Draft => PostState::PendingReview,
            other => other,
        }
    }

    fn approve(self) -> PostState {
        match self {
            PostState::PendingReview => PostState::Published,
            other => other,
        }
    }
}

fn main() {
    let s = PostState::Draft.request_review().approve();
    assert_eq!(s, PostState::Published);
    println!("{:?}", s);
}
```

Half the code, no heap allocation, and if I add a fourth state, every `match` that forgot it stops compiling.

So when do I pick which? I landed on this:

- **Enum** when I know all the variants up front, like states of a post. Adding an operation is easy, adding a variant touches every `match`.
- **Trait object** when other code needs to add new types later, like plugins or the shapes in a drawing app. Adding a type is easy, adding a method touches every impl.

Java pushed me to reach for the class hierarchy every time. Rust gives me both tools and makes me think about which way the code will grow.

# What I Took Away

- **dyn Trait** lets different types live together, always behind a pointer like `Box` or `&`.
- Trait objects use a **vtable** (dynamic dispatch). Generics are copied per type (static dispatch).
- A trait must be **object safe** (dyn compatible) to be used as `dyn`. `where Self: Sized` opts a method out.
- No inheritance needed: traits for shared behaviour, composition for shared data.
- A closed set of states is often better as an **enum** than as the State pattern.

In **Part 16**, I learn the crate almost every Rust project depends on: **serde**, for turning structs into JSON, TOML and YAML and back.
