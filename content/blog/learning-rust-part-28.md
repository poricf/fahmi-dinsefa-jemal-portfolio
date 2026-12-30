---
title: Learning Rust: Part 28 - Error Handling, Grown Up: thiserror and anyhow
summary: Library errors vs application errors. Writing an error enum by hand, letting thiserror write it for me, and giving AxumPress real error messages with anyhow's Context.
tags: Rust, Error Handling, AxumPress
---

Last week's code review had one theme that kept coming back: errors. AxumPress turns every failure into `io::Error`, often with kind `Other`, and sometimes throws away the useful part. Meanwhile `anyhow` sat unused in `Cargo.toml`.

In Part 4 I said "libraries usually define their own error enum, and applications often use anyhow" and moved on. This week I finally learned what that sentence means.

# Two Audiences for an Error

The idea that made it click for me: an error has a **reader**, and there are two kinds of reader.

1. **Code.** A library's caller may want to react differently to "file missing" and "file is invalid". It needs an error it can `match` on. That means an enum.
2. **A human.** When the AxumPress CLI fails, I don't want to match on anything. I want one clear message with the full story: what failed, and why.

So libraries return typed errors (often written with `thiserror`). Applications collect them into one "something went wrong, here's the chain" error (often `anyhow`). Both are built on the standard `std::error::Error` trait, so they work together.

# Writing an Error Enum by Hand

Before using the crate, I wrote one myself with only std. Reading a config can fail in two ways:

```rust
use std::error::Error;
use std::fmt;
use std::num::ParseIntError;

#[derive(Debug)]
enum ConfigError {
    Missing(String),
    BadPort(ParseIntError),
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            ConfigError::Missing(key) => write!(f, "missing key '{key}'"),
            ConfigError::BadPort(_) => write!(f, "port is not a valid number"),
        }
    }
}

impl Error for ConfigError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            ConfigError::BadPort(e) => Some(e),
            ConfigError::Missing(_) => None,
        }
    }
}

impl From<ParseIntError> for ConfigError {
    fn from(e: ParseIntError) -> Self {
        ConfigError::BadPort(e)
    }
}

fn read_port(value: Option<&str>) -> Result<u16, ConfigError> {
    let raw = value.ok_or_else(|| ConfigError::Missing("port".to_string()))?;
    let port = raw.parse::<u16>()?; // From<ParseIntError> makes ? work
    Ok(port)
}

fn main() {
    match read_port(Some("abc")) {
        Ok(p) => println!("port {p}"),
        Err(e) => {
            println!("error: {e}");
            if let Some(cause) = e.source() {
                println!("caused by: {cause}");
            }
        }
    }
    if let Err(ConfigError::Missing(key)) = read_port(None) {
        println!("you forgot {key}");
    }
}
```

This prints:

```text
error: port is not a valid number
caused by: invalid digit found in string
you forgot port
```

Three trait implementations, and each one has a job. `Display` is the message for humans. `source()` links to the underlying cause, so errors form a chain. `From` is what lets `?` convert a `ParseIntError` into my enum automatically. That last one finally explained the magic of `?` to me: it calls `From::from` on the error.

It works. It's also 30 lines of boilerplate for two variants.

# thiserror Writes It For Me

`thiserror` is a derive macro that generates exactly those impls:

```toml
[dependencies]
thiserror = "2"
anyhow = "1"
```

The same idea for AxumPress's config:

```rust
use std::io;

#[derive(Debug, thiserror::Error)]
pub enum ConfigError {
    #[error("could not read {path}")]
    Read {
        path: String,
        #[source]
        source: io::Error,
    },

    #[error("config.toml is not valid")]
    Parse(#[from] toml::de::Error),
}

pub fn read_config(path: &str) -> Result<Config, ConfigError> {
    let raw = std::fs::read_to_string(path).map_err(|source| ConfigError::Read {
        path: path.to_string(),
        source,
    })?;
    let config: Config = toml::from_str(&raw)?; // #[from] generates the From impl
    Ok(config)
}
```

`#[error("...")]` becomes the `Display` impl. `#[source]` wires up `source()`. `#[from]` does both `source()` and the `From` impl. I couldn't use `#[from]` on `Read`, because a `From<io::Error>` can't know the path. That's the right trade-off: the extra `map_err` is exactly where the useful context gets added.

Compare that to the original, which turned the TOML error into a string inside an `io::Error`. Now a caller can match on `ConfigError::Parse` and still reach the original `toml` error.

# anyhow for the Application

AxumPress is mostly an application, not a library. Nobody matches on its errors; a person reads them. So for `build_site` I went for `anyhow`. Two things make it great:

- `anyhow::Result<T>` accepts any error type that implements `std::error::Error`, so `?` just works on `io::Error`, `toml` errors, `askama::Error` and my `ConfigError`, all in one function.
- The `Context` trait adds a human message on top, without losing the original error underneath.

Here's `build_site` rewritten (trimmed):

```rust
use anyhow::{Context, Result};
use askama::Template;
use std::fs;

pub fn build_site() -> Result<()> {
    let config = read_config("config.toml")?;
    let paths = config.build_paths();

    create_output_folders().context("could not create the output folders")?;
    config.copy_css_if_exists(&paths.css)?;

    let home = HomeTemplate { hero: &config.hero }
        .render()
        .context("failed to render the home page")?;
    fs::write("output/index.html", home).context("failed to write output/index.html")?;

    let posts = process_markdown_files()?;
    for post in &posts {
        let html = PostDetailTemplate { post, all_posts: &posts, hero: &config.hero }
            .render()
            .with_context(|| format!("failed to render post '{}'", post.slug))?;
        let file_path = format!("output/blog/{}.html", post.slug);
        fs::write(&file_path, html).with_context(|| format!("failed to write {file_path}"))?;
    }

    Ok(())
}
```

No `unwrap()`. No `io::ErrorKind::Other`. `context` takes a fixed message, and `with_context` takes a closure, so the `format!` only runs if something actually failed.

`build_and_serve` gets the same `anyhow::Result<()>` return type, and `main` changes too (with the `port` argument from last week's review):

```rust
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();

    match cli.command {
        Commands::Init => init_site()?,
        Commands::Serve { port } => build_and_serve(port).await?,
    }

    Ok(())
}
```

When `main` returns an `anyhow` error, it prints the whole chain. If `config.toml` is missing, it says `could not read config.toml`, then a `Caused by:` section with the operating system's "No such file or directory". Compare that to the old version, where a broken template meant a panic with `called Result::unwrap() on an Err value` and a line number.

# Choosing Between Them

My rule after this week:

- Writing a module or crate that **other code** will call and might react to? Return a typed error, and use `thiserror` to skip the boilerplate.
- Writing the **top** of a program, where errors are only shown to a person? Use `anyhow` and add `context` at every step that could confuse someone.
- Using both in one project is normal. AxumPress's config module returns `ConfigError`, and `build_site` happily `?`s it into `anyhow`.

Coming from Python, this feels like the best of both worlds: exceptions' convenience at the top, but every failure still visible in a function signature.

# What I Took Away

- An error's **reader** decides its shape: an enum for code, a message chain for humans.
- `?` works because of **From**. Implementing `From` is what makes custom errors smooth.
- **thiserror** generates `Display`, `Error`, `source()` and `From` from attributes.
- **anyhow** plus **Context** turns "something failed" into "what failed, and why".
- Never wrap an error into a string if someone might need the original.

In **Part 29**, I use Axum for more than serving files: a small JSON API with routes, extractors, shared state and proper error responses.
