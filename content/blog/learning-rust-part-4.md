---
title: Learning Rust: Part 4 - Errors Without Exceptions
summary: No try/catch. Rust puts failure in the return type with Result, and the ? operator keeps it readable.
tags: Rust, Error Handling, Result
---

I have written a lot of Python. In Python, errors are **exceptions**: anything can throw, anywhere, and you find out at runtime. A function's signature tells you nothing about how it can fail.

Rust has no exceptions. Coming from Python, that sounded insane to me. After this week, I think it's one of the best decisions in the language.

# Two Kinds of Failure

Rust splits errors into two buckets:

1. **Unrecoverable**: a bug. Something that should never happen. You call `panic!` and the thread stops.
2. **Recoverable**: a file isn't there, the network is down, the user typed letters into a number field. These are normal, and you return them as a value.

```rust
fn main() {
    let v = vec![1, 2, 3];
    // v[99]; // index out of bounds: this panics
    println!("{}", v[0]);
}
```

# Result: Errors Are Just Values

Remember `Option` from Part 3? `Result` is its sibling:

```rust
enum Result<T, E> {
    Ok(T),
    Err(E),
}
```

A function that can fail says so **in its return type**.

```rust
fn parse_age(input: &str) -> Result<u8, String> {
    match input.trim().parse::<u8>() {
        Ok(age) => Ok(age),
        Err(_) => Err(format!("'{input}' is not a valid age")),
    }
}

fn main() {
    match parse_age("22") {
        Ok(age) => println!("Age: {age}"),
        Err(e) => println!("Error: {e}"),
    }
}
```

You can't use the `u8` without first deciding what happens in the `Err` case. Failure is part of the type, the same way "nothing" was part of the type with `Option`.

# unwrap(): The Escape Hatch

At first I wrote `.unwrap()` everywhere. It gives you the value if it's `Ok`, and panics if it's `Err`.

```rust
fn main() {
    let n: i32 = "42".parse().unwrap(); // fine
    // let m: i32 = "abc".parse().unwrap(); // panics at runtime
    let m: i32 = "abc".parse().expect("config value must be a number");
    println!("{n} {m}");
}
```

`expect` is `unwrap` with a message. Both are fine in quick experiments and tests. In real code, each `unwrap` is a place where you've told the compiler "trust me", and I'm learning not to trust myself.

# The ? Operator

Matching on every `Result` gets noisy fast. Most of the time you just want to say: "if this failed, return the error to my caller". That is exactly what `?` does.

```rust
use std::fs;
use std::io;

fn read_username() -> Result<String, io::Error> {
    let contents = fs::read_to_string("username.txt")?;
    Ok(contents.trim().to_string())
}

fn main() {
    match read_username() {
        Ok(name) => println!("Hello, {name}"),
        Err(e) => println!("Could not read username: {e}"),
    }
}
```

That one `?` replaces a five-line match. And unlike a Python exception, it's **visible**: anyone reading the code can see exactly where it might bail out.

# Different Error Types

The tricky part is when one function can fail in different ways, for example an IO error **and** a parse error. The quick fix is `Box<dyn std::error::Error>`, which means "any error":

```rust
use std::error::Error;
use std::fs;

fn read_port() -> Result<u16, Box<dyn Error>> {
    let text = fs::read_to_string("port.txt")?;   // io::Error
    let port: u16 = text.trim().parse()?;          // ParseIntError
    Ok(port)
}

fn main() {
    match read_port() {
        Ok(p) => println!("Port {p}"),
        Err(e) => println!("Failed: {e}"),
    }
}
```

Libraries usually define their own error enum (crates like `thiserror` help), and applications often use `anyhow`. For learning, `Box<dyn Error>` is enough.

# What I Took Away

- **panic!** is for bugs. **Result** is for failures you expect.
- A function's signature tells you whether it can fail. No hidden exceptions.
- **?** passes errors up to the caller in one character, and you can still see it.
- Every **unwrap()** is a promise. Keep them out of code paths that real users hit.

In **Part 5**, I go back to something I thought I understood: strings. It turns out Rust has two kinds, and that was my next fight with the compiler.
