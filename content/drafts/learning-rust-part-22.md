---
title: Learning Rust: Part 22 - Building AxumPress (2): Modules and an Interactive CLI
summary: My main.rs was turning into a mess, so I split AxumPress into modules. Then I gave it a voice: a clap CLI with an init wizard that roasts you a little.
tags: Rust, AxumPress, CLI
---

Last week AxumPress learned to turn a folder of markdown into a `Vec<Post>`. By the end of that first day, everything lived in one file: config loading, markdown parsing, HTML generation, a local server. It worked, but every change meant scrolling through hundreds of lines to find the right spot.

So the first real job of week two was a cleanup. And the second was making AxumPress something other people could use, not just a script I run.

# Splitting main.rs Into Modules

On July 11 I made the commit I'd been putting off: "modularize blog builder into config, generator, markdown, and server modules". Part 6 finally paid off. Each file in `src/` becomes a module, and `main.rs` just declares them:

```rust
// src/main.rs
mod config;
mod generator;
mod markdown;
mod server;
mod cli;
mod models; // <-- This line is critical

use clap::Parser;
use cli::{Cli, Commands, init_site, build_and_serve};

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let cli = Cli::parse();

    match cli.command {
        Commands::Init => init_site()?,
        Commands::Serve => build_and_serve().await?,
    }

    Ok(())
}
```

Each module got one job:

- **models**: the `FrontMatter` and `Post` structs from last week.
- **config**: reading and writing `config.toml`.
- **markdown**: the content pipeline.
- **generator**: turning posts into HTML files.
- **server**: the local preview server.
- **cli**: talking to the user.

The thing that surprised me is how little had to change. Mostly I moved functions, added `pub`, and fixed the `use crate::...` paths the compiler complained about. If I forgot a `pub`, the error told me exactly which item was private. In Python, a bad split like this shows up as an `ImportError` at runtime. Here it doesn't build until it's right.

That comment on `mod models;` is a scar. Creating `models.rs` is not enough: a file isn't part of the crate until a parent declares it with `mod`, and until then every `use crate::models::...` fails.

# Giving AxumPress a Voice With clap

Once the code was organised, I realised the backend wasn't enough for me. If this tool was going to be useful to anyone else, or even to my future self, it needed a proper user experience. So I built a CLI for other users.

I wanted two commands:

1. `init`: set up a new site for a first-time user.
2. `serve`: build the site and preview it locally.

`clap` with its derive feature lets you describe the whole CLI as Rust types:

```rust
use clap::{Parser, Subcommand};

/// CLI definition
#[derive(Parser, Debug)]
#[command(author, version, about, long_about = None)]
pub struct Cli {
    #[command(subcommand)]
    pub command: Commands,
}

/// Available CLI commands
#[derive(Subcommand, Debug)]
pub enum Commands {
    /// Start a new site with some simple questions
    Init,
    /// Build the site and open it locally
    Serve,
}
```

This is my favourite kind of Rust. The doc comments (`///`) become the help text. The enum **is** the list of commands, so in `main` the `match` has to handle every one of them. If I add a `Build` variant later and forget to handle it, it won't compile. That's the Part 3 enum lesson again, now in a real tool. Running with `--help` prints a usage screen I didn't write a single line for.

# The init Wizard

Instead of making people edit `config.toml` by hand, `init` asks questions. Everything goes through one small helper:

```rust
use std::io::{self, Write};

/// Ask user something and get their answer
fn prompt_for_input(prompt_text: &str) -> io::Result<String> {
    print!("{}", prompt_text);
    io::stdout().flush()?;
    let mut input = String::new();
    io::stdin().read_line(&mut input)?;
    println!();
    Ok(input.trim().to_string())
}
```

The `flush()` cost me some confusion. Without it, the question didn't appear before the program waited for input, because `print!` (no newline) sits in a buffer. Stdout is line-buffered, so you have to push it out yourself.

Then I had some fun. The wizard asks what you do, and reacts to it:

```rust
use std::{thread, time};

fn react_to_role(tagline: &str) {
    let tag = tagline.to_lowercase();
    let (reaction, roast) = if tag.contains("developer") || tag.contains("dev") {
        (
            "💻 Okay coder. Stack Overflow warrior, huh?",
            "Good thing this builder’s gonna make you look clean — even if your CSS is still fighting you."
        )
    } else if tag.contains("student") {
        (
            "📚 Student grind detected. GPA? Optional. Portfolio? Required.",
            "You’re still figuring it out — good thing this site makes you look like you already did."
        )
    } else {
        (
            "🌟 You’re unique. I respect it.",
            "Whatever you’re on, this builder gon’ make it look better than it actually is 😎"
        )
    };

    println!("\n{}\n{}\n", reaction, roast);
    thread::sleep(time::Duration::from_millis(800));
}
```

The real version also has branches for engineers (it even catches the typos "enginer" and "engeneer"), designers, writers, freelancers and artists. If you skip the profile picture, it tells you that you get the chimp now, and `/static/chimp.jpg` becomes your face "until you get serious". A tool you set up once might as well make you laugh.

# Writing config.toml

The answers go into the same structs that `config.rs` reads, and serde plus the `toml` crate write them out. This is Part 16 in the other direction:

```rust
let toml_string = toml::to_string(&full_config)
    .map_err(|e| io::Error::new(io::ErrorKind::Other, e))?;
fs::write("config.toml", toml_string)?;
```

`toml::to_string` returns its own error type, but my function returns `io::Result`, so `?` couldn't convert it automatically. `map_err` wraps it into an `io::Error`. I did this in a lot of places. It works, but it's a pattern I want to revisit.

For the theme, the wizard offers two choices, and if you just press Enter, it picks for you:

```rust
"" => {
    let themes = ["porcif", "dracula"];
    let idx = rand::thread_rng().gen_range(0..themes.len());
    println!("🎲 You ain’t pickin’? Alright — we rollin’ with '{}'.", themes[idx]);
    themes[idx].to_string()
}
```

That's one arm of a `match choice.trim()`. Anything that isn't a valid option falls into a `_` arm that uses `porcif`, so there's no input that crashes the wizard. (I later noticed that `rand` 0.9 renamed these to `rand::rng()` and `random_range`, so the old names are deprecated. Another note for later.)

After that it prints "Portfolio is getting cooked...", waits, and tells you "You cooked." Running `axumpress init` and answering a handful of questions gives you a configured site. That's when the project started to feel like a real product to me.

# What I Took Away

- Splitting into modules was mostly moving code and adding `pub`. The compiler checked every path.
- With clap's derive, the CLI is an enum, so every command must be handled.
- `print!` needs a `flush()` before reading input.
- serde works both ways: the same `Config` struct is read from and written to TOML.
- I map every error into `io::Error`. It works, but I want a better way.

In **Part 23**, the data finally reaches the screen: type-safe HTML templates with Askama, and the lifetimes from Part 9 showing up in real code.
