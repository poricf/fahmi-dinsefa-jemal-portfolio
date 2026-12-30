---
title: Learning Rust: Part 36 - Memory Layout: Stack, Heap and size_of
summary: How big is a String? Why is Option<Box<T>> free? This week I measured Rust types with size_of and learned about alignment, padding and niche optimisation.
tags: Rust, Memory, Performance
---

Last week I put `#[repr(C)]` on a struct so C could read it, and wrote "Rust is free to reorder fields". I didn't really know what that meant. This week I found out, using one small function: `std::mem::size_of`.

All the numbers below come from running the code on my 64-bit Linux laptop. On a 32-bit target, pointers are 4 bytes and some numbers change.

# Stack and Heap, Quickly

The **stack** holds values whose size is known at compile time: integers, fixed arrays, structs of those. It's fast, and memory is freed when the function returns.

The **heap** holds data whose size can change or must outlive the function: the bytes of a `String`, the items of a `Vec`, whatever a `Box` points to. You can see the two areas in the addresses:

```rust
fn main() {
    let on_stack = 42;
    let on_heap = Box::new(42);
    let text = String::from("hello");

    println!("stack var at  {:p}", &on_stack);
    println!("box itself at {:p}", &on_heap);
    println!("box points to {:p}", on_heap);
    println!("string bytes at {:p}", text.as_ptr());
}
```

On my machine the first two addresses started with `0x7ffe...` and the last two with `0x59fd...`. The `Box` itself is on the stack, right next to `on_stack`. Only what it **points to** is on the heap. The exact numbers change every run.

# size_of and align_of

```rust
use std::mem::{align_of, size_of};

fn main() {
    println!("u8:    size {}, align {}", size_of::<u8>(), align_of::<u8>());
    println!("u32:   size {}, align {}", size_of::<u32>(), align_of::<u32>());
    println!("u64:   size {}, align {}", size_of::<u64>(), align_of::<u64>());
    println!("char:  size {}", size_of::<char>());
    println!("bool:  size {}", size_of::<bool>());
    println!("():    size {}", size_of::<()>());
    println!("[u32; 4]: size {}", size_of::<[u32; 4]>());
}
```

```text
u8:    size 1, align 1
u32:   size 4, align 4
u64:   size 8, align 8
char:  size 4
bool:  size 1
():    size 0
[u32; 4]: size 16
```

Two things surprised me. A `char` is 4 bytes, because it holds any Unicode scalar value, not one byte like C. And `()` is **zero** bytes. It exists in the type system and takes no memory at all.

**Alignment** means a `u32` must start at an address that's a multiple of 4. The CPU reads aligned data faster (and on some CPUs, unaligned reads don't work at all).

# Padding, and Why Rust Reorders Fields

Same three fields, two layouts:

```rust
use std::mem::size_of;

struct Rusty {
    a: u8,
    b: u32,
    c: u8,
}

#[repr(C)]
struct LikeC {
    a: u8,
    b: u32,
    c: u8,
}

fn main() {
    println!("Rusty: {}", size_of::<Rusty>());
    println!("LikeC: {}", size_of::<LikeC>());
}
```

```text
Rusty: 8
LikeC: 12
```

With `#[repr(C)]`, fields stay in the order I wrote them. `a` takes 1 byte, then 3 bytes of padding so `b` is aligned, then `c`, then 3 more bytes so the whole struct is a multiple of 4. That's 12 bytes, 6 of them wasted.

The default Rust layout is allowed to reorder fields, so it puts `b` first and the two `u8`s after it: 8 bytes. In C I had to order fields by hand to avoid this. In Rust, the compiler does it for me, and I only use `#[repr(C)]` when another language needs a fixed layout, like last week.

# String and Vec: Three Words on the Stack

```rust
use std::mem::size_of;

fn main() {
    println!("String:   {}", size_of::<String>());
    println!("Vec<u8>:  {}", size_of::<Vec<u8>>());
    println!("Vec<u64>: {}", size_of::<Vec<u64>>());
    println!("&str:     {}", size_of::<&str>());
    println!("&[u8]:    {}", size_of::<&[u8]>());
    println!("&u8:      {}", size_of::<&u8>());
    println!("Box<u64>: {}", size_of::<Box<u64>>());
    println!("&dyn std::fmt::Display: {}", size_of::<&dyn std::fmt::Display>());

    let mut s = String::with_capacity(10);
    s.push_str("rust");
    println!("len {}, capacity {}", s.len(), s.capacity());
}
```

```text
String:   24
Vec<u8>:  24
Vec<u64>: 24
&str:     16
&[u8]:    16
&u8:      8
Box<u64>: 8
&dyn std::fmt::Display: 16
len 4, capacity 10
```

A `String` is always 24 bytes, whether it holds "hi" or a whole book: a **pointer**, a **length** and a **capacity**, 8 bytes each. That's my `TinyStack` from Part 34. A `String` is basically a `Vec<u8>` that promises its bytes are valid UTF-8.

`&str` and `&[u8]` are 16 bytes because they are **fat pointers**: a pointer plus a length. They don't need a capacity because they can't grow. `&dyn Display` is also 16: a pointer to the data plus a pointer to the vtable. That's how the trait objects from Part 15 find the right method at runtime.

# The Niche Optimisation

This was my favourite part:

```rust
use std::mem::size_of;
use std::num::NonZeroU32;

fn main() {
    println!("u32:                {}", size_of::<u32>());
    println!("Option<u32>:        {}", size_of::<Option<u32>>());
    println!("NonZeroU32:         {}", size_of::<NonZeroU32>());
    println!("Option<NonZeroU32>: {}", size_of::<Option<NonZeroU32>>());
    println!("Box<u64>:           {}", size_of::<Box<u64>>());
    println!("Option<Box<u64>>:   {}", size_of::<Option<Box<u64>>>());
    println!("&String:            {}", size_of::<&String>());
    println!("Option<&String>:    {}", size_of::<Option<&String>>());
    println!("String:             {}", size_of::<String>());
    println!("Option<String>:     {}", size_of::<Option<String>>());
    println!("bool:               {}", size_of::<bool>());
    println!("Option<bool>:       {}", size_of::<Option<bool>>());
}
```

```text
u32:                4
Option<u32>:        8
NonZeroU32:         4
Option<NonZeroU32>: 4
Box<u64>:           8
Option<Box<u64>>:   8
&String:            8
Option<&String>:    8
String:             24
Option<String>:     24
bool:               1
Option<bool>:       1
```

`Option<u32>` needs an extra tag to say `Some` or `None`, and with padding that costs 4 bytes. But a `Box` or a reference can **never** be null. So Rust uses the null value to mean `None`. These unused values are called a **niche**. `Option<Box<T>>` is exactly a nullable pointer, the same thing I'd write in C, but I can't forget to check it.

Same trick for `bool` (only 0 and 1 are used, so `None` can be 2) and `String` (its pointer is never null).

# Big Enum Variants: Box Them

An enum is as big as its **largest** variant, plus the tag:

```rust
use std::mem::size_of;

enum Small {
    Ping,
    Move(u8, u8),
}

enum Lopsided {
    Tiny(u8),
    Huge([u8; 1024]),
}

enum Boxed {
    Tiny(u8),
    Huge(Box<[u8; 1024]>),
}

fn main() {
    println!("Small:    {}", size_of::<Small>());
    println!("Lopsided: {}", size_of::<Lopsided>());
    println!("Boxed:    {}", size_of::<Boxed>());
}
```

```text
Small:    3
Lopsided: 1025
Boxed:    16
```

Every `Lopsided::Tiny` costs 1025 bytes, even though it only holds one byte. Putting the big variant in a `Box` brings the enum down to 16. Clippy has a lint for exactly this (`large_enum_variant`), which I'll get to in a later post. It's a trade-off: boxing adds a heap allocation when you create a `Huge`.

# What I Took Away

- `size_of` and `align_of` let you measure, instead of guessing.
- Default Rust layout can **reorder fields** to reduce padding; `#[repr(C)]` keeps C's order.
- `String` and `Vec` are 24 bytes on the stack: pointer, length, capacity.
- `&str`, slices and `&dyn Trait` are **fat pointers** (16 bytes).
- **Niche optimisation** makes `Option<Box<T>>` and `Option<&T>` the same size as a pointer.
- An enum is as big as its largest variant, so box the huge ones.

In **Part 37**, I stop guessing about speed too: benchmarks, profiling and counting allocations.
