---
title: Learning Rust: Part 11 - My First Real Program: A Tiny grep
summary: Ten weeks of small exercises, then one real tool. I built a tiny grep with args, files, a Config struct, errors from main, a lib.rs split and tests.
tags: Rust, CLI, Project
---

Ten weeks of exercises is a lot of `fn main` that prints three lines. This week I wanted a program I could actually run on a file. The Rust Book has a chapter where you build a small grep clone, so I followed its shape, then wrote it my own way and added line numbers because I wanted them.

The goal: `minigrep <query> <file>` prints every line of the file that contains the query.

# Version One: Everything in main

My first attempt was the Python-script version. Read the arguments, read the file, loop, print.

```rust
use std::env;
use std::error::Error;
use std::fs;

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = env::args().collect();
    let query = &args[1];
    let file_path = &args[2];

    let contents = fs::read_to_string(file_path)?;

    for line in contents.lines() {
        if line.contains(query.as_str()) {
            println!("{line}");
        }
    }
    Ok(())
}
```

Two new things: `env::args()` gives the command-line arguments (the first one is the program's own name, like `sys.argv[0]` in Python), and `main` can return a `Result`. That means `?` works in `main`, which felt great after Part 4.

It worked on my test file:

```bash
$ minigrep Rust notes.txt
Rust is fast.
Rust is safe.
```

Then I tried to break it. A file that doesn't exist:

```text
Error: Os { code: 2, kind: NotFound, message: "No such file or directory" }
```

Correct, but that's the `Debug` format of the error, not something I'd show a user. And forgetting the file argument:

```text
thread 'main' panicked at src/main.rs:8:26:
index out of bounds: the len is 2 but the index is 2
```

A panic for a typo. Not acceptable for a tool.

# A Config Struct That Can Say No

The fix was to give the arguments a home, and make building it return a `Result`:

```rust
use std::env;

pub struct Config {
    pub query: String,
    pub file_path: String,
    pub ignore_case: bool,
}

impl Config {
    pub fn build(args: &[String]) -> Result<Config, &'static str> {
        if args.len() < 3 {
            return Err("usage: minigrep <query> <file>");
        }
        let query = args[1].clone();
        let file_path = args[2].clone();
        let ignore_case = env::var("IGNORE_CASE").is_ok();

        Ok(Config { query, file_path, ignore_case })
    }
}
```

The `.clone()` bothered me at first. Isn't cloning slow? For two short strings, once, it doesn't matter, and owning the data means `Config` doesn't need a lifetime (Part 9 taught me that owning is often simpler). I picked clarity here.

`ignore_case` comes from an environment variable, `IGNORE_CASE`. I only check whether it's set, not its value. That's the Book's approach, and it was my first time reading env vars in Rust.

# Splitting lib.rs and main.rs

Part 8 ended with a hint: you can't integration-test a binary that only has `main.rs`. So the logic moves to `src/lib.rs`, and `main.rs` becomes a thin shell that parses arguments and reports errors.

```rust
// src/lib.rs (continued)
use std::error::Error;
use std::fs;

pub fn run(config: Config) -> Result<(), Box<dyn Error>> {
    let contents = fs::read_to_string(&config.file_path)?;

    let results = if config.ignore_case {
        search_case_insensitive(&config.query, &contents)
    } else {
        search(&config.query, &contents)
    };

    for (number, line) in results {
        println!("{number}: {line}");
    }
    Ok(())
}

pub fn search<'a>(query: &str, contents: &'a str) -> Vec<(usize, &'a str)> {
    contents
        .lines()
        .enumerate()
        .filter(|(_, line)| line.contains(query))
        .map(|(i, line)| (i + 1, line))
        .collect()
}

pub fn search_case_insensitive<'a>(query: &str, contents: &'a str) -> Vec<(usize, &'a str)> {
    let query = query.to_lowercase();
    contents
        .lines()
        .enumerate()
        .filter(|(_, line)| line.to_lowercase().contains(&query))
        .map(|(i, line)| (i + 1, line))
        .collect()
}
```

This is where the earlier weeks paid off all at once:

- `Box<dyn Error>` means "any kind of error", so `?` works on the `io::Error` from reading the file.
- `search` returns references into `contents`, so it needs `'a` from Part 9. The signature says: the lines I return borrow from `contents`, not from `query`. I wrote it without the lifetime first, and the compiler asked exactly that question.
- The body is an iterator chain from Part 10. `enumerate` gives me line numbers for free.

```rust
// src/main.rs
use std::env;
use std::process;

use minigrep::Config;

fn main() {
    let args: Vec<String> = env::args().collect();

    let config = Config::build(&args).unwrap_or_else(|err| {
        eprintln!("Problem parsing arguments: {err}");
        process::exit(1);
    });

    if let Err(e) = minigrep::run(config) {
        eprintln!("Application error: {e}");
        process::exit(1);
    }
}
```

`eprintln!` writes to stderr instead of stdout. That matters for a grep: if you redirect the results to a file, error messages should still show up on the screen instead of hiding in the output.

# Tests First, Then Trust

Because `search` is a plain function that takes strings, testing it needs no files at all:

```rust
#[cfg(test)]
mod tests {
    use super::*;

    const TEXT: &str = "\
Rust is fast.
Rust is safe.
Python is friendly.
I trust the compiler, mostly.";

    #[test]
    fn case_sensitive() {
        assert_eq!(
            search("Rust", TEXT),
            vec![(1, "Rust is fast."), (2, "Rust is safe.")]
        );
    }

    #[test]
    fn case_insensitive() {
        assert_eq!(
            search_case_insensitive("rUsT", TEXT),
            vec![
                (1, "Rust is fast."),
                (2, "Rust is safe."),
                (4, "I trust the compiler, mostly."),
            ]
        );
    }

    #[test]
    fn needs_two_arguments() {
        let args = vec![String::from("minigrep")];
        assert!(Config::build(&args).is_err());
    }
}
```

The `"\` at the start of the string tells Rust to skip the newline right after the opening quote, so the text starts cleanly at "Rust is fast."

My favourite accidental test: "I trust the compiler" matches "rust" when case is ignored, because "trust" contains it. That's not a bug. That's grep.

# Running It

```bash
$ cargo run -- Rust notes.txt
1: Rust is fast.
2: Rust is safe.

$ IGNORE_CASE=1 cargo run -- rust notes.txt
1: Rust is fast.
2: Rust is safe.
4: I trust the compiler, mostly.

$ cargo run -- rust
Problem parsing arguments: usage: minigrep <query> <file>

$ cargo run -- rust nope.txt
Application error: No such file or directory (os error 2)
```

The `--` separates Cargo's own flags from the arguments passed to my program. Both errors now exit with code 1 and a readable message instead of a panic or a debug dump.

It's about 110 lines including tests. Not impressive on its own, but it was the first time Rust felt like a tool I could build things with, not a puzzle I was solving.

# What I Took Away

- `env::args()` and `fs::read_to_string` cover most of what a small CLI needs.
- Parse input into a struct whose constructor returns `Result`. Bad input becomes a message, not a panic.
- Keep `main.rs` thin and put the logic in `lib.rs`, so it can be tested.
- `Box<dyn Error>` plus `?` handles mixed errors in a small program.
- `eprintln!` for errors, `println!` for results.

In **Part 12**, I look at how Rust puts things on the heap on purpose: **Box and recursive types**.
