---
title: Learning Rust: Part 33 - How #[derive] Works: Procedural Macros
summary: I wrote a tiny derive macro with syn and quote. Now #[derive(Serialize)] and Askama's #[derive(Template)] finally make sense to me.
tags: Rust, Macros, Proc Macros
---

Last week I wrote `macro_rules!` macros and ended with a getter generator. But I couldn't write `#[derive(Getters)]` with `macro_rules!`. For that, Rust has a second kind of macro: **procedural macros**.

I've been using them since Part 7 without knowing it. `#[derive(Debug)]`, serde's `#[derive(Serialize, Deserialize)]` in Part 16, Askama's `#[derive(Template)]` in AxumPress, `#[tokio::main]`. This week I wanted to stop treating them as magic.

# Three Kinds of Procedural Macros

A procedural macro is a Rust function that runs **at compile time**. It receives code as tokens and returns new tokens.

- **Derive macros**: `#[derive(Serialize)]`. They add new code (usually an `impl`) next to a struct or enum.
- **Attribute macros**: `#[tokio::main]`, `#[instrument]`. They can rewrite the item they're attached to.
- **Function-like macros**: `sqlx::query!(...)`. They look like `macro_rules!` calls, but run real Rust code.

That last one explained something from Part 30. `query!` checks my SQL against the database **during compilation**. That only works because a proc macro is a normal Rust function that can do anything, including connecting to Postgres.

This reminded me of my compilers course. A proc macro is a small compiler pass: it gets a token stream, parses it into a syntax tree, and generates new code.

# The Setup: A Separate Crate

Proc macros must live in their own crate with a special flag. I made a workspace with two crates:

```toml
# describe-derive/Cargo.toml
[package]
name = "describe-derive"
version = "0.1.0"
edition = "2021"

[lib]
proc-macro = true

[dependencies]
syn = "2"
quote = "1"
proc-macro2 = "1"
```

The two helpers everyone uses:

- **syn** parses the tokens into a syntax tree (`DeriveInput`, `Fields`, and so on).
- **quote** turns Rust-looking code back into tokens, with `#variable` to insert values.

# My First Derive: Describe

The goal: `#[derive(Describe)]` on a struct should add a `describe()` function that returns the struct's name and field names.

```rust
use proc_macro::TokenStream;
use quote::quote;
use syn::{parse_macro_input, Data, DeriveInput, Fields};

#[proc_macro_derive(Describe)]
pub fn derive_describe(input: TokenStream) -> TokenStream {
    let input = parse_macro_input!(input as DeriveInput);
    let name = &input.ident;

    let fields = match &input.data {
        Data::Struct(s) => match &s.fields {
            Fields::Named(named) => named
                .named
                .iter()
                .map(|f| f.ident.as_ref().unwrap().to_string())
                .collect::<Vec<_>>(),
            _ => Vec::new(),
        },
        _ => {
            return syn::Error::new_spanned(name, "Describe only works on structs")
                .to_compile_error()
                .into();
        }
    };

    let expanded = quote! {
        impl #name {
            pub fn describe() -> String {
                let fields: &[&str] = &[#(#fields),*];
                format!("{} {{ {} }}", stringify!(#name), fields.join(", "))
            }
        }
    };

    expanded.into()
}
```

A few things clicked while writing this:

- `parse_macro_input!` turns raw tokens into a `DeriveInput`, a struct describing the item: its name, generics and data.
- Matching on `Data::Struct` and `Fields::Named` is just the enum matching from Part 3, applied to Rust's own syntax.
- `#(#fields),*` inside `quote!` is the same repetition idea as `$(...),*` from last week. Each string in the `Vec` becomes a string literal.

Using it from the other crate:

```rust
use describe_derive::Describe;

#[derive(Describe)]
struct Post {
    title: String,
    slug: String,
    reading_time: u32,
}

fn main() {
    println!("{}", Post::describe());
}
```

It prints `Post { title, slug, reading_time }`. I wrote code that writes code, and it ran on the first try. (The second try is where it broke, of course.)

# Good Errors Are Part of the Job

What happens if someone puts it on an enum? Because I returned a `syn::Error` with a span, the compiler points at the exact spot:

```text
error: Describe only works on structs
  --> app/src/main.rs:11:6
   |
11 | enum Theme { Light, Dark }
   |      ^^^^^
```

My first version used `panic!` instead. That also stops compilation, but the message is much uglier and doesn't point at the user's code. Now I understand why serde's error messages are so precise: someone put real effort into those spans.

# Seeing the Generated Code

The best debugging tool this week was `cargo expand` (installed with `cargo install cargo-expand`). It shows your code after all macros run:

```bash
cargo install cargo-expand
cargo expand -p app
```

I ran it on a struct with `#[derive(Serialize)]` and scrolled through a big `impl Serialize` block. Then I ran it on an AxumPress template struct and saw the `impl Template` that Askama generated from my HTML file. That's why a typo in a template was a **compile** error back in Part 23: the template was turned into Rust code, and the compiler checked it like any other code.

# What I Took Away

- **Procedural macros** are Rust functions that run at compile time: tokens in, tokens out.
- Three kinds: **derive**, **attribute** and **function-like**.
- They live in their own crate with `proc-macro = true`.
- **syn** parses, **quote** generates, and `#(...),*` repeats.
- Return `syn::Error` with a span for helpful errors, not `panic!`.
- `cargo expand` shows what serde, Askama and tokio generate for you.

In **Part 34**, I open the door I was told to avoid: **unsafe Rust**, and what it actually allows.
