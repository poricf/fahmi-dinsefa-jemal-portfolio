---
title: Learning Rust: Part 35 - Calling C from Rust (FFI)
summary: I linked my own little C library into a Rust program: extern blocks, #[repr(C)] structs, CString and CStr, a build.rs with the cc crate, and calling Rust back from C.
tags: Rust, FFI, C
---

Last week I learned what `unsafe` unlocks. One of the five abilities was "call an unsafe function", and the most common unsafe functions in real projects are **C functions**.

C was one of my first languages, and my OS course was all C and pthreads. So this week felt like introducing two old friends to each other. The interface between them is called **FFI**, the Foreign Function Interface.

# The Smallest Possible Example

The C standard library is already linked into every Rust program on Linux, so I can call `abs` and `strlen` by just declaring them:

```rust
use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_int};

unsafe extern "C" {
    fn abs(x: c_int) -> c_int;
    fn strlen(s: *const c_char) -> usize;
}

fn main() {
    let n = unsafe { abs(-42) };
    println!("abs(-42) = {n}");

    let hello = CString::new("hello from Rust").unwrap();
    let len = unsafe { strlen(hello.as_ptr()) };
    println!("strlen = {len}");

    let back: &CStr = hello.as_c_str();
    println!("{:?}", back.to_str());
}
```

Output:

```text
abs(-42) = 42
strlen = 15
Ok("hello from Rust")
```

The `extern "C"` block says "these functions exist somewhere, and they use the C calling convention". The compiler can't check that my signatures match the real C ones. If I declare `strlen` with the wrong types, nothing stops me. That's why calling them is `unsafe`.

## unsafe extern

You'll see older code write plain `extern "C" { ... }`. In the 2024 edition you have to write `unsafe extern "C"`, which makes it clear that **declaring** the block is itself a promise. Since Rust 1.82 the `unsafe` form also works in the 2021 edition, so I just use it everywhere.

# Strings Are the Hard Part

Rust and C disagree about strings:

- A Rust `&str` is a pointer and a length, and it's **not** NUL-terminated.
- A C string is a pointer to bytes that ends at the first `\0`.

So std has two bridge types:

- **CString**: an owned, NUL-terminated string you can pass **to** C. `CString::new` fails if your string contains a `\0` in the middle.
- **CStr**: a borrowed view of a C string you got **from** C.

One mistake I nearly made: `CString::new("hi").unwrap().as_ptr()` in one expression. The `CString` is a temporary that gets dropped at the end of the statement, and the pointer dangles. Always bind the `CString` to a variable first, like `hello` above.

# Linking My Own C Library

Next I wrote a tiny C library with a struct in it:

```text
// mathlib.h
typedef struct {
    double x;
    double y;
} Point;

int add(int a, int b);
double distance(Point a, Point b);
size_t count_vowels(const char *s);
const char *greeting(void);
```

The implementations are ordinary C: `distance` uses `sqrt`, `count_vowels` loops until `\0`, and `greeting` returns a string literal.

On the Rust side, the struct needs `#[repr(C)]`. Without it, Rust is free to reorder fields (more on that next week), and C would read garbage.

```rust
use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_double, c_int};

#[repr(C)]
#[derive(Debug, Clone, Copy)]
struct Point {
    x: c_double,
    y: c_double,
}

#[link(name = "mathlib", kind = "static")]
unsafe extern "C" {
    fn add(a: c_int, b: c_int) -> c_int;
    fn distance(a: Point, b: Point) -> c_double;
    fn count_vowels(s: *const c_char) -> usize;
    fn greeting() -> *const c_char;
}

// Safe wrappers: the rest of the program never writes `unsafe`.
fn safe_add(a: i32, b: i32) -> i32 {
    unsafe { add(a, b) }
}

fn vowels(s: &str) -> usize {
    let c = CString::new(s).expect("string had a NUL byte inside");
    unsafe { count_vowels(c.as_ptr()) }
}

fn c_greeting() -> String {
    // SAFETY: greeting() returns a pointer to a static, NUL-terminated string.
    let s = unsafe { CStr::from_ptr(greeting()) };
    s.to_string_lossy().into_owned()
}

fn main() {
    println!("2 + 3 = {}", safe_add(2, 3));

    let a = Point { x: 0.0, y: 0.0 };
    let b = Point { x: 3.0, y: 4.0 };
    println!("distance = {}", unsafe { distance(a, b) });

    println!("vowels = {}", vowels("Learning Rust from Addis Ababa"));
    println!("{}", c_greeting());
}
```

Building it by hand, the old-school way:

```bash
cc -c mathlib.c -o mathlib.o
ar rcs libmathlib.a mathlib.o
rustc --edition 2021 main.rs -L . -l m
./main
```

```text
2 + 3 = 5
distance = 5
vowels = 10
hello from C
```

The `-l m` links the C math library for `sqrt`. Same pattern as last week: unsafe calls at the bottom, safe wrappers on top. `vowels` takes a normal `&str`, and the caller never sees a pointer.

# The Cargo Way: build.rs and the cc Crate

Running `ar` by hand gets old. Cargo runs a `build.rs` file before compiling your crate, and the `cc` crate compiles C code for you:

```toml
[build-dependencies]
cc = "1"
```

```rust
// build.rs
fn main() {
    cc::Build::new().file("c/mathlib.c").compile("mathlib");
    println!("cargo:rustc-link-lib=m");
    println!("cargo:rerun-if-changed=c/mathlib.c");
}
```

`compile("mathlib")` also tells Cargo to link the library, so I removed the `#[link]` attribute. Now `cargo run` builds the C and the Rust together.

For bigger C headers, writing the `extern` block by hand is error-prone. The `bindgen` tool reads a `.h` file and generates the Rust declarations. I read about it, but my library was small enough to do by hand.

# The Other Direction: Rust Called from C

FFI goes both ways. A Rust function can be exported with a C name and calling convention:

```rust
#[unsafe(no_mangle)]
pub extern "C" fn rust_fib(n: u32) -> u64 {
    let (mut a, mut b) = (0u64, 1u64);
    for _ in 0..n {
        let next = a + b;
        a = b;
        b = next;
    }
    a
}
```

`no_mangle` keeps the symbol name as `rust_fib` so the C linker can find it. (Like `extern`, it's written `#[unsafe(no_mangle)]` in newer code.) I compiled it as a static library and called it from a C `main`:

```bash
rustc --edition 2021 --crate-type staticlib lib.rs -o librustfib.a
cc use_rust.c -L . -lrustfib -o use_rust
./use_rust
```

It printed `fib(50) = 12586269025`. A C program running my Rust code. This is how teams add Rust to an existing C codebase one function at a time.

# What I Took Away

- `extern "C"` blocks declare C functions; calling them is `unsafe` because the compiler can't check the signatures.
- Use `#[repr(C)]` on any struct that crosses the boundary.
- **CString** goes to C, **CStr** comes from C. Keep the `CString` alive while C uses the pointer.
- Wrap the unsafe calls in safe Rust functions.
- `build.rs` with the `cc` crate compiles C as part of `cargo build`.
- `#[unsafe(no_mangle)] pub extern "C" fn` lets C call Rust.

In **Part 36**, I look at what `#[repr(C)]` was protecting me from: memory layout, `size_of`, and how Rust packs data.
