Almost a year and nine parts of reading, exercises and compiler errors. At some point you have to stop doing exercises and **build something**. For me, that something became **AxumPress**: a command-line static site generator for portfolios and blogs.

This last part isn't a deep dive into one feature. It's about what it was like to put all the pieces together.

# Cargo: The Tool I Took for Granted

I barely mentioned Cargo in this series because it **just works**. Coming from C++ (CMake, linker errors, "which compiler flags?"), that's a big deal.

```rust
// Cargo.toml lists dependencies; Cargo downloads and builds them.
//
// cargo new axumpress    -> creates the project
// cargo run              -> builds and runs
// cargo test             -> runs every test
// cargo clippy           -> a linter that teaches you idiomatic Rust
// cargo fmt              -> formats everything, no arguments about style
fn main() {
    println!("cargo makes this painless");
}
```

`cargo clippy` deserves a special mention. It's like a mentor reading over your shoulder: "this `match` could be an `if let`", "this `clone()` isn't needed". I learned a lot of idiomatic Rust just by fixing its suggestions.

# Modules: Organising Real Code

A real project needs structure. Rust's module system was confusing for about a day, then it made sense: one file is one module, and everything is **private by default**.

```rust
mod config {
    pub struct SiteConfig {
        pub title: String,
        pub base_url: String,
        drafts_dir: String, // private: only this module can see it
    }

    impl SiteConfig {
        pub fn new(title: &str, base_url: &str) -> Self {
            SiteConfig {
                title: title.to_string(),
                base_url: base_url.to_string(),
                drafts_dir: String::from("drafts"),
            }
        }

        pub fn drafts_dir(&self) -> &str {
            &self.drafts_dir
        }
    }
}

fn main() {
    let cfg = config::SiteConfig::new("My Blog", "https://example.com");
    println!("{} at {} (drafts in {})", cfg.title, cfg.base_url, cfg.drafts_dir());
}
```

Private by default means you're forced to think about your API. In Python, everything is public and `_underscore` is just a polite request.

# How the Earlier Parts Showed Up

Building AxumPress, I kept running into the things from this series:

- **Enums + match (Part 3)**: the CLI commands, `init` (an interactive setup wizard that writes `config.toml`) and `serve` (build the site and preview it), are one enum, and `match` makes sure every command is handled.
- **Result + ? (Part 4)**: reading `config.toml`, creating the `output/` directory, writing HTML. Almost every function returns `Result`, and `?` keeps it readable.
- **String vs &str (Part 5)**: page content is owned by the page struct, and helper functions take `&str`.
- **Traits (Part 6)**: Askama turns HTML templates into Rust structs that implement a `Template` trait. If a template uses a field the struct doesn't have, **it's a compile error**, not a broken page in production.
- **Iterators (Part 8)**: turning config data into the lists a page renders, in one chain instead of nested loops.
- **Concurrency (Part 9)**: the live preview runs on **Axum**, which runs on the Tokio async runtime. Its types have to be `Send`, and the compiler checks that.

Full blog support (adding posts from the CLI) is still on the AxumPress roadmap, but this is the kind of code it needs, and it uses most of the series at once:

```rust
#[derive(Debug, Clone)]
struct Post {
    title: String,
    date: String, // "2026-01-22" sorts correctly as a string
    draft: bool,
}

fn published(posts: &[Post]) -> Vec<&Post> {
    let mut list: Vec<&Post> = posts.iter().filter(|p| !p.draft).collect();
    list.sort_by(|a, b| b.date.cmp(&a.date)); // newest first
    list
}

fn main() {
    let posts = vec![
        Post { title: String::from("Part 9"), date: String::from("2025-12-11"), draft: false },
        Post { title: String::from("Part 10"), date: String::from("2026-01-22"), draft: false },
        Post { title: String::from("Secret"), date: String::from("2026-02-01"), draft: true },
    ];

    for p in published(&posts) {
        println!("{} ({})", p.title, p.date);
    }
}
```

Look at the return type, `Vec<&Post>`: it **borrows** the posts instead of copying them. Ten parts ago that line would have scared me. Now it's just the obvious choice.

# Tests Live Next to the Code

Rust has testing built in. You put tests in the same file, and `cargo test` finds them:

```rust
fn slugify(title: &str) -> String {
    title
        .to_lowercase()
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { '-' })
        .collect::<String>()
        .split('-')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugify_basic() {
        assert_eq!(slugify("Learning Rust: Part 10"), "learning-rust-part-10");
    }

    #[test]
    fn slugify_collapses_symbols() {
        assert_eq!(slugify("  Hello -- World!! "), "hello-world");
    }
}

fn main() {
    println!("{}", slugify("Learning Rust: Part 10"));
}
```

# Looking Back at Part 0

In Part 0 I wrote: "I've heard about weird concepts like the **Borrow Checker** and how many programmers complain about the compiler yelling at them. But that's exactly why I'm here."

Ten parts later, here's what I'd tell myself back then:

1. **The compiler isn't yelling at you. It's reviewing your code.** Every error it showed me was a bug I would otherwise have shipped.
2. **Ownership isn't one chapter.** It shows up in every topic: methods, strings, iterators, threads.
3. **Read the error messages.** Rust's errors are the best I've seen. They often contain the fix.
4. **Clone your way out at first.** Using `.clone()` to make it compile is fine while learning. Optimise once you understand why.
5. **Build something.** I understood more in a week of AxumPress than in a month of exercises.

# What's Next

This is the end of the *Learning Rust* series, but not the end of my Rust journey. Next I want to go deeper into **async Rust** (how Tokio actually works), **unsafe** (what's really underneath `Vec` and `String`), and finally finish my full write-up of the Discord case study with what I know now.

Thanks for following along. If you're starting Rust yourself: it's hard, it's worth it, and the compiler is on your side.
