---
title: Learning Rust: Part 32 - Writing My First Macros with macro_rules!
summary: Since Part 0 I've typed println! without knowing what the ! meant. This week I wrote my own macros: patterns, repetition, hygiene, a vec! clone and a hashmap! macro.
tags: Rust, Macros, Metaprogramming
---

Since Part 0 I've been typing `println!` and `vec!`, and last week `info!` and `warn!`, without really knowing what the `!` means. I knew it meant "macro". I didn't know what a Rust macro actually **was**.

In C, a macro is text substitution, and I have the scars from my OS course to prove it. So I came in suspicious.

# Code That Writes Code

A `macro_rules!` macro is a set of rules. Each rule has a **pattern** on the left and the code to produce on the right. Rust matches your input against the patterns, in order, and expands the first one that fits.

```rust
macro_rules! say_hello {
    () => {
        println!("Hello from a macro!");
    };
}

macro_rules! square {
    ($x:expr) => {
        $x * $x
    };
}

fn main() {
    say_hello!();
    println!("{}", square!(7));
    println!("{}", square!(2 + 3));
}
```

This prints `Hello from a macro!`, `49` and `25`.

That last line is where Rust and C part ways. In C, `#define SQUARE(x) x * x` turns `SQUARE(2 + 3)` into `2 + 3 * 2 + 3`, which is 11. Rust doesn't paste text. `$x:expr` captures a whole **expression**, already parsed, so it behaves like it has brackets around it. The answer is 25, like you'd expect.

## Fragment Types

The `:expr` part is called a fragment specifier. The ones I used this week:

- `expr`: any expression, like `2 + 3` or `foo()`
- `ident`: a name, like `title` or `Config`
- `ty`: a type, like `String` or `Vec<u8>`
- `tt`: a single token tree, the "anything" option
- `literal`: a literal, like `42` or `"hi"`

# Repetition: Building My Own vec!

The real power is repetition. `$( ... ),*` means "this pattern, zero or more times, separated by commas". `+` means one or more. You use the same syntax on the right side to repeat the output.

Here's my own version of `vec!`:

```rust
macro_rules! my_vec {
    () => {
        Vec::new()
    };
    ($($x:expr),+ $(,)?) => {{
        let mut v = Vec::new();
        $(
            v.push($x);
        )+
        v
    }};
}

fn main() {
    let empty: Vec<i32> = my_vec![];
    let nums = my_vec![1, 2, 3,];
    let words = my_vec!["axum", "press"];
    println!("{:?} {:?} {:?}", empty, nums, words);
}
```

Output: `[] [1, 2, 3] ["axum", "press"]`.

Two small things I had to figure out:

- The `$(,)?` at the end allows an optional trailing comma. Without it, `my_vec![1, 2, 3,]` fails to match.
- The double braces `{{ ... }}`: the outer pair belongs to the macro rule, the inner pair makes a block **expression**, so the whole thing evaluates to `v`.

(The real `vec!` is smarter: it allocates the right capacity up front. Mine pushes one by one. It's an exercise, not a replacement.)

# A hashmap! Macro

Rust has `vec!` but no `hashmap!` in std. That felt like the perfect first useful macro. You can choose your own separator, so I used `=>`, which reads nicely:

```rust
use std::collections::HashMap;

macro_rules! hashmap {
    ($($key:expr => $value:expr),* $(,)?) => {{
        let mut map = HashMap::new();
        $(
            map.insert($key, $value);
        )*
        map
    }};
}

fn main() {
    let themes = hashmap! {
        "light" => "#ffffff",
        "dark" => "#0d1117",
        "ocean" => "#0b3d91",
    };
    println!("{}", themes["dark"]);
    println!("{}", themes.len());
}
```

This prints `#0d1117` and `3`. I wish I'd had this when I was writing theme maps for AxumPress.

# Hygiene: Macros Don't Steal Your Variables

In C, a macro that declares a temporary variable can clash with a variable of the same name at the call site. Rust macros are **hygienic**: names created inside the macro live in their own world.

```rust
macro_rules! double_it {
    ($e:expr) => {{
        let x = 2;
        x * $e
    }};
}

fn main() {
    let x = 10;
    println!("{}", double_it!(x + 1));
}
```

This prints `22`. The `x` inside the macro is 2, and the `x` I passed in is still **my** `x`, which is 10. So it's `2 * 11`. In C, this would have quietly used the wrong `x`.

# Recursion and Generating Items

Macros can call themselves. Here's a `max!` that takes any number of arguments:

```rust
macro_rules! max {
    ($x:expr) => { $x };
    ($x:expr, $($rest:expr),+) => {{
        let a = $x;
        let b = max!($($rest),+);
        if a > b { a } else { b }
    }};
}

fn main() {
    println!("{}", max!(3));
    println!("{}", max!(4, 9, 2, 7));
}
```

And macros don't only produce expressions. They can produce whole structs and `impl` blocks. This one writes getters for me:

```rust
macro_rules! make_getters {
    ($name:ident { $($field:ident : $ty:ty),* $(,)? }) => {
        struct $name {
            $($field: $ty),*
        }

        impl $name {
            $(
                pub fn $field(&self) -> &$ty {
                    &self.$field
                }
            )*
        }
    };
}

make_getters!(Config {
    title: String,
    port: u16,
});

fn main() {
    let c = Config { title: String::from("My Blog"), port: 3000 };
    println!("{} on {}", c.title(), c.port());
}
```

It prints `My Blog on 3000`. This is roughly what `#[derive]` does too, but derive needs a different kind of macro, which is next week.

# When Not to Use Them

After a few hours I wanted to turn everything into a macro. Then I tried reading my own macro error messages, and calmed down. A function is easier to read, easier to debug and has real types. My rule now: write a function first, and reach for a macro only when a function **can't** do it, like taking a variable number of arguments or generating items.

# What I Took Away

- `macro_rules!` matches **parsed syntax**, not text, so `square!(2 + 3)` is 25, not 11.
- Fragment specifiers like `expr`, `ident` and `ty` say what each piece must be.
- `$( ... ),*` repeats patterns, and `$(,)?` allows a trailing comma.
- Macros are **hygienic**: their variables don't clash with yours.
- Macros can recurse and generate whole items, but a function is usually the better choice.

In **Part 33**, I find out how `#[derive]` really works by writing a procedural macro, and serde and Askama finally stop feeling like magic.
