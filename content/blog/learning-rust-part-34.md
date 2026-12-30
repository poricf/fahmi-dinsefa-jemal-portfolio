---
title: Learning Rust: Part 34 - Unsafe Rust: Looking Under the Hood
summary: unsafe doesn't turn off the borrow checker. It unlocks five specific things. This week I used raw pointers, wrote a tiny Vec-like stack, and learned why Miri exists.
tags: Rust, Unsafe, Memory
---

For seven months, `unsafe` was the word I avoided. Every tutorial said "you won't need it". But last week's proc macros made me curious about what's under everything else. `Vec`, `String`, `Arc`: somebody wrote those, and they can't all be written in safe Rust.

Coming from C, I expected `unsafe` to mean "now you're writing C". It doesn't.

# What unsafe Actually Unlocks

The biggest surprise: `unsafe` does **not** turn off the borrow checker. Types are still checked, ownership still applies, references still follow the rules. An `unsafe` block gives you exactly five extra abilities:

1. Dereference a raw pointer.
2. Call an `unsafe` function (including C functions).
3. Read or write a mutable `static`.
4. Implement an `unsafe` trait, like `Send` or `Sync`.
5. Access fields of a `union`.

That's it. The keyword doesn't mean "this code is dangerous". It means "**I** am promising something the compiler can't check".

# Raw Pointers

Raw pointers are `*const T` and `*mut T`. Making one is safe. Using one isn't.

```rust
fn main() {
    let mut num = 5;

    let r1 = &num as *const i32;
    let r2 = &mut num as *mut i32;

    unsafe {
        *r2 += 1;
        println!("r1 = {}", *r1);
    }
}
```

It prints `r1 = 6`. With references, having `&num` and `&mut num` alive at the same time would be a compile error. With raw pointers the compiler steps back. They can be null, they can dangle, they can alias. Welcome back to C.

Here's what dangling looks like:

```rust
fn main() {
    let ptr: *const i32;
    {
        let x = 42;
        ptr = &x as *const i32;
    }
    // x is gone, but nothing stops us from reading through ptr
    let value = unsafe { *ptr };
    println!("{value}");
}
```

On my machine this printed `42`. That's the scary part. It's **undefined behaviour**, and it looked fine. In my OS course, this exact kind of bug passed tests and then crashed later somewhere else. Keep this example in mind for the Miri section.

# Safe Abstractions Over Unsafe Code

This is the main idea of the week. You don't spread `unsafe` everywhere. You write a small unsafe core, check it carefully, and wrap it in a safe API.

The classic example is `split_at_mut`. You can't take two `&mut` slices of the same vector in safe code:

```rust
fn main() {
    let mut v = vec![1, 2, 3, 4, 5, 6];
    let (a, b) = v.split_at_mut(3);
    // let a = &mut v[..3];
    // let b = &mut v[3..]; // ERROR: cannot borrow `v` as mutable more than once at a time
    a[0] = 100;
    b[0] = 400;
    println!("{:?}", v);
}
```

The borrow checker doesn't know the two halves don't overlap. **I** know. So the standard library writes it with unsafe code, roughly like this:

```rust
fn split_at_mut(values: &mut [i32], mid: usize) -> (&mut [i32], &mut [i32]) {
    let len = values.len();
    let ptr = values.as_mut_ptr();

    assert!(mid <= len);

    // SAFETY: mid <= len, so both halves are inside the original slice,
    // and they don't overlap, so handing out two &mut is fine.
    unsafe {
        (
            std::slice::from_raw_parts_mut(ptr, mid),
            std::slice::from_raw_parts_mut(ptr.add(mid), len - mid),
        )
    }
}

fn main() {
    let mut v = vec![1, 2, 3, 4, 5, 6];
    let (a, b) = split_at_mut(&mut v, 3);
    a[0] = 100;
    b[0] = 400;
    println!("{:?}", v);
}
```

Both print `[100, 2, 3, 400, 5, 6]`. The `assert!` is what makes the function safe to call: no input from the caller can break it. The `// SAFETY:` comment is a convention I now follow, saying **why** the unsafe block is correct.

When a function's safety depends on the caller, you mark the function itself `unsafe` and document the rule:

```rust
/// Returns the first element without a bounds check.
///
/// # Safety
/// The caller must make sure `v` is not empty.
unsafe fn first_unchecked(v: &[i32]) -> i32 {
    *v.get_unchecked(0)
}

fn main() {
    let v = vec![7, 8, 9];
    let x = unsafe { first_unchecked(&v) };
    println!("{x}");
}
```

# What Vec Does, Roughly

A `Vec<T>` is three things: a pointer to heap memory, a capacity and a length. When you push, it writes into the next slot. When it's full, it allocates a bigger buffer and moves everything over.

I wanted to feel that, so I wrote a fixed-capacity stack with the raw allocator:

```rust
use std::alloc::{alloc, dealloc, Layout};
use std::ptr;

/// A fixed-capacity stack of i32: a tiny cousin of Vec.
struct TinyStack {
    ptr: *mut i32,
    cap: usize,
    len: usize,
}

impl TinyStack {
    fn with_capacity(cap: usize) -> Self {
        assert!(cap > 0);
        let layout = Layout::array::<i32>(cap).unwrap();
        // SAFETY: layout has non-zero size because cap > 0.
        let ptr = unsafe { alloc(layout) as *mut i32 };
        assert!(!ptr.is_null(), "allocation failed");
        TinyStack { ptr, cap, len: 0 }
    }

    fn push(&mut self, value: i32) {
        assert!(self.len < self.cap, "stack is full");
        // SAFETY: len < cap, so this slot is inside our allocation.
        unsafe { ptr::write(self.ptr.add(self.len), value) };
        self.len += 1;
    }

    fn pop(&mut self) -> Option<i32> {
        if self.len == 0 {
            return None;
        }
        self.len -= 1;
        // SAFETY: the slot at len was written by push and not read since.
        Some(unsafe { ptr::read(self.ptr.add(self.len)) })
    }
}

impl Drop for TinyStack {
    fn drop(&mut self) {
        let layout = Layout::array::<i32>(self.cap).unwrap();
        // SAFETY: ptr came from alloc with this exact layout.
        unsafe { dealloc(self.ptr as *mut u8, layout) };
    }
}

fn main() {
    let mut s = TinyStack::with_capacity(4);
    s.push(1);
    s.push(2);
    s.push(3);
    println!("{:?} {:?}", s.pop(), s.pop());
    println!("{:?} {:?}", s.pop(), s.pop());
}
```

It prints `Some(3) Some(2)` then `Some(1) None`. This is basically `malloc` and `free` from C, but with `Drop` from Part 12 making sure the memory is freed. It only stores `i32`. A real `Vec<T>` has to handle any `T`, growing, zero-sized types and panics in the middle of a push. Reading about all that gave me a lot of respect for the people who wrote std.

# Mutable Statics: Just Use an Atomic

`static mut` is allowed, but every access is unsafe because any thread could touch it. In almost every case an atomic is the better answer, and it needs no `unsafe` at all:

```rust
use std::sync::atomic::{AtomicUsize, Ordering};

static COUNTER: AtomicUsize = AtomicUsize::new(0);

fn main() {
    COUNTER.fetch_add(1, Ordering::Relaxed);
    println!("{}", COUNTER.load(Ordering::Relaxed));
}
```

# Miri: A Checker for Unsafe Code

So how do you know your unsafe code is right, when the dangling pointer example printed the correct answer? **Miri** is an interpreter that runs your program (or tests) and checks every memory access against Rust's rules.

```bash
rustup +nightly component add miri
cargo +nightly miri run
cargo +nightly miri test
```

On the dangling pointer program, Miri stops with an "Undefined Behavior" error at the line that reads through `ptr`, saying the memory was already freed. A normal run gave me `42`. That difference is the whole reason Miri exists. It's slow, so I run it on the tests for the unsafe parts, not on everything.

# What I Took Away

- `unsafe` unlocks **five** specific abilities. The borrow checker still runs.
- Raw pointers can be null, dangle and alias. Making them is safe, dereferencing is not.
- The goal is a **safe abstraction**: a small, checked unsafe core behind a safe API.
- Write `// SAFETY:` comments, and a `# Safety` doc section on `unsafe fn`.
- Undefined behaviour can look like it works. **Miri** catches it.

In **Part 35**, I use `unsafe` for what it's most often needed for: calling C code from Rust.
