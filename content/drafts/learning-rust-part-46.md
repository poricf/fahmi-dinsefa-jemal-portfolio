---
title: Learning Rust: Part 46 - Rust in the Browser with WebAssembly
summary: Compiling Rust to WebAssembly, calling it from JavaScript with wasm-bindgen and wasm-pack, and an honest look at when it's actually worth it.
tags: Rust, WebAssembly, JavaScript
---

Happy new year. The URL shortener from last week ran on a server. This week I wanted to try the opposite end: running Rust inside the browser.

I'd heard "Rust compiles to WebAssembly" many times and never tried it. My JavaScript is basic, so I expected pain. It turned out to be one of the smoothest weeks of the whole series.

# What WebAssembly Is (the Short Version)

WebAssembly (Wasm) is a compact binary format that browsers can run next to JavaScript. It isn't a replacement for JS. It can't touch the page directly. Think of it as a fast, sandboxed calculator that JavaScript can call.

Rust is a good fit because it has no garbage collector and no big runtime to ship. The output is mostly just your code.

The setup is two commands:

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-pack
```

# A Small Idea: Reading Time in the Browser

In AxumPress, reading time is calculated when the site is built. I wanted the same number to show up live while writing a draft in the browser, using the **exact same Rust code**, so the editor and the generated site can never disagree.

First, the plain Rust. No Wasm anywhere yet:

```rust
const WORDS_PER_MINUTE: f64 = 225.0;

pub fn word_count(text: &str) -> usize {
    text.split_whitespace().count()
}

pub fn reading_time(text: &str) -> u32 {
    (word_count(text) as f64 / WORDS_PER_MINUTE).ceil() as u32
}

fn main() {
    let draft = "word ".repeat(500);
    println!("{} words, {} min", word_count(&draft), reading_time(&draft));
}
```

That prints `500 words, 3 min`. The 225 words per minute and the `.ceil()` are the same as in AxumPress's `markdown.rs`.

# Making It a Wasm Library

The project becomes a library crate. The `cdylib` crate type is what Wasm needs; keeping `rlib` too means normal `cargo test` still works on my machine:

```toml
[package]
name = "md-stats"
version = "0.1.0"
edition = "2021"

[lib]
crate-type = ["cdylib", "rlib"]

[dependencies]
wasm-bindgen = "0.2"
```

Then `#[wasm_bindgen]` marks what JavaScript is allowed to see:

```rust
use wasm_bindgen::prelude::*;

const WORDS_PER_MINUTE: f64 = 225.0;

#[wasm_bindgen]
pub fn word_count(text: &str) -> usize {
    text.split_whitespace().count()
}

#[wasm_bindgen]
pub fn reading_time(text: &str) -> u32 {
    (word_count(text) as f64 / WORDS_PER_MINUTE).ceil() as u32
}
```

After Part 33, I'm no longer surprised that an attribute does this much. `#[wasm_bindgen]` is a procedural macro. It generates the glue that copies a JavaScript string into Wasm memory as UTF-8, calls my function, and hands the number back.

Building it:

```bash
wasm-pack build --target web
```

This creates a `pkg/` folder with `md_stats_bg.wasm`, a JavaScript wrapper `md_stats.js`, and even TypeScript type definitions. I didn't write any of the glue.

# Calling It from JavaScript

A tiny page with a textarea:

```html
<textarea id="draft" rows="10" cols="60"></textarea>
<p id="stats">0 words, 0 min</p>

<script type="module">
  import init, { word_count, reading_time } from "./pkg/md_stats.js";

  await init();

  const draft = document.getElementById("draft");
  const stats = document.getElementById("stats");

  draft.addEventListener("input", () => {
    const text = draft.value;
    stats.textContent = `${word_count(text)} words, ${reading_time(text)} min`;
  });
</script>
```

`init()` downloads and instantiates the `.wasm` file. After that, `reading_time` looks like any JavaScript function.

One thing that tripped me up: opening the HTML file directly from disk didn't work, because the browser won't fetch the `.wasm` file from a `file://` page. Serving the folder fixed it. My Python habits came in handy:

```bash
python3 -m http.server 8000
```

# The Boundary Is Where the Cost Is

My first instinct was "Rust is fast, so this will be faster than JavaScript". For this example, it almost certainly isn't, and that's the most useful thing I learned this week.

Every call crosses a boundary. A JavaScript string is copied and re-encoded into Wasm memory, then the result comes back. Counting words is so cheap that the copying is probably most of the work. JavaScript's own `split` would be just as good here.

Wasm starts to make sense when:

- the work is heavy and the data crossing the boundary is small (image processing, parsing, compression, simulations, games);
- you already have Rust code and want to reuse it exactly, which is my reading-time case;
- you need predictable performance without GC pauses (the Part 44 argument again).

For a button that toggles a class, it's overkill.

# Keep the Core Pure

The pattern I'll keep: write normal Rust functions with normal tests, and put `#[wasm_bindgen]` only on a thin layer at the edge. The logic shouldn't know it's running in a browser.

That's the same "Parse, Don't Pass" separation I used in AxumPress. Each layer has one job, and the boundary stays small.

# What I Took Away

- WebAssembly lets Rust run in the browser, next to JavaScript, not instead of it.
- `wasm-bindgen` and `wasm-pack` generate all the glue, including TypeScript types.
- Crossing the JS/Wasm boundary costs something, so send little data and do a lot of work.
- Sharing exact logic between a Rust backend and the browser is a strong reason on its own.
- Keep the core logic pure and testable, and keep the bindings thin.

In **Part 47**, I put on my teacher hat from A2SV and ask: if I had to teach Rust, how would I do it?
