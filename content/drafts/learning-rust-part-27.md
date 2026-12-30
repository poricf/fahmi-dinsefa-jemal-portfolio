---
title: Learning Rust: Part 27 - Reviewing My Own AxumPress Code
summary: I read my own AxumPress source like a stranger's pull request. Panicking unwraps, unused crates, &Vec parameters, hard-coded paths, and how I'd fix each one.
tags: Rust, Code Review, AxumPress
---

At A2SV, I reviewed a lot of student code. The rule I gave them was simple: be kind to the person, be honest about the code.

This week I turned that on myself. AxumPress works, and I'm proud of it. But it was written by someone learning Rust while building, and it shows. So I opened every file and wrote down what I would comment if a student sent it to me.

# 1. unwrap() in the Middle of the Build

Every page in `generator.rs` is rendered like this:

```rust
fn generate_home_page(hero_config: &HeroConfig) -> io::Result<()> {
    let template = HomeTemplate { hero: hero_config };
    let html_content = template.render().unwrap();
    fs::write("output/index.html", html_content)
}
```

The function already returns `io::Result`, and then it panics anyway. In Part 4 I wrote "every unwrap() is a promise". Here I broke that promise four times. Askama catches most template mistakes at compile time, but rendering can still fail at run time, for example when a value's `Display` implementation returns an error.

The fix costs one line, because Rust 1.74 added `io::Error::other`:

```rust
let html_content = template.render().map_err(io::Error::other)?;
```

Now a failed render becomes an error the caller can see, instead of a panic in the middle of writing files.

# 2. anyhow in Cargo.toml, io::Error Everywhere

My `Cargo.toml` lists `anyhow = "1.0"`. Nothing uses it. Instead, every module converts every foreign error into `io::Error` by hand:

```rust
let config: Config = from_str(&raw)
    .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e.to_string()))?;
```

and in `server.rs`:

```rust
let tcp_listener = tokio::net::TcpListener::bind(server_address).await.map_err(|error| {
    io::Error::new(
        io::ErrorKind::Other,
        format!("Failed to bind to address: {}", error),
    )
})?;
```

The second one is worse than it looks. Binding already returns an `io::Error`, with a useful kind like `AddrInUse`. I wrap it in a new error with kind `Other`, so the caller can no longer tell "port taken" from anything else. I added context and threw away information in the same move.

This one deserves a whole post, so it gets one next week.

# 3. &Vec<Post> Instead of &[Post]

```rust
fn generate_blog_pages(posts: &Vec<Post>, hero_config: &HeroConfig) -> io::Result<()> {
```

`&Vec<Post>` is a reference to a vector, which can only be made from a `Vec`. `&[Post]` is a slice, which accepts a `Vec`, an array, or part of either, and gives the function exactly the same abilities. Clippy flags this as `ptr_arg`. It's the same lesson as `&String` versus `&str` in Part 5:

```rust
struct Post {
    slug: String,
}

fn count_slugs(posts: &[Post]) -> usize {
    posts.iter().filter(|p| !p.slug.is_empty()).count()
}

fn main() {
    let all = vec![Post { slug: "a".into() }, Post { slug: "b".into() }, Post { slug: "c".into() }];
    println!("{}", count_slugs(&all));       // a whole Vec
    println!("{}", count_slugs(&all[..2]));  // just part of it
}
```

This prints `3` and then `2`. The same change works for the Askama structs: `posts: &'a [Post]` loops in the template exactly like before.

# 4. Two Markdown Parsers and Other Passengers

`Cargo.toml` has both `comrak` and `pulldown-cmark`. Only comrak is used. `walkdir` is there too, but `markdown.rs` uses `fs::read_dir`, which also means posts in subfolders are silently ignored. `serde_yaml` is unused because `gray_matter` handles the YAML itself. And `markdown.rs` starts with an unused `use serde::Deserialize;`, while `generator.rs` has `use std::vec;`.

None of this breaks anything. It just makes builds slower and makes the next reader (me in six months) wonder which parser is the real one. The compiler already warns about the unused imports. I was ignoring the warnings.

# 5. Settings That Can't Do Anything

`config.toml` has `template`, `home_template` and `code_theme`. `build_paths()` even turns the first two into paths. But Askama picks a template at **compile time**, through `#[template(path = "home.html")]`. A string read from a file at run time can't choose a different one. Those fields look like features and do nothing. A config option that silently does nothing is worse than no option.

The `init` wizard has a similar ghost. It offers "1) Clean & Light" and "2) Dark & Bold", but the `match` also accepts `"3"` to `"8"` for themes the prompt never mentions.

# 6. Debug Prints and One Lying Message

`markdown.rs` prints `[DEBUG]`, `[SUCCESS]`, `[WARN]` and `[ERROR]` lines with `println!`, every run, with no way to turn them off. Errors go to stdout like everything else. And in `copy_markdown_images`:

```rust
let src = Path::new("content/image");
// ...
println!("⚠️  No markdown images folder found at 'content/images'. Skipping.");
```

The code checks `content/image`, but the message says `content/images`. If you put your pictures in `content/images` because the warning told you to, they will never be copied. That's a real bug hiding in a log line. Proper logging comes in Part 31.

# 7. Hard-Coded Paths and a Hidden Panic

`"output"`, `"content"`, `"templates/blog.js"` and port `3000` are written straight into the code. If port 3000 is busy, there's nothing you can do except edit the source. With clap from Part 22, this is a small change:

```rust
#[derive(Subcommand, Debug)]
pub enum Commands {
    /// Start a new site with some simple questions
    Init,
    /// Build the site and open it locally
    Serve {
        /// Port for the preview server
        #[arg(short, long, default_value_t = 3000)]
        port: u16,
    },
}
```

Then `main` matches `Commands::Serve { port }` and passes it along.

Finally, the slug is computed with `path.file_stem().unwrap().to_str().unwrap()`. A file name that isn't valid UTF-8 crashes the whole build. With `let-else` it's just skipped:

```rust
use std::path::Path;

fn slug_for(path: &Path) -> Option<String> {
    let Some(stem) = path.file_stem() else {
        return None;
    };
    let Some(stem) = stem.to_str() else {
        eprintln!("skipping non UTF-8 file name: {:?}", path);
        return None;
    };
    Some(stem.to_string())
}

fn main() {
    println!("{:?}", slug_for(Path::new("content/hello-rust.md")));
    println!("{:?}", slug_for(Path::new("/")));
}
```

This prints `Some("hello-rust")` and then `None`.

# What I'd Keep

To be fair to past me: the module split is clean, `Post` and `FrontMatter` are good types, `Option` handles the optional front-matter fields properly, sorting by `YYYY-MM-DD` strings works, and the "Parse, Generate, Display" rule from last week holds everywhere. The problems are almost all at the edges: errors, logging, configuration. That's exactly the stuff tutorials skip.

# What I Took Away

- Every **unwrap()** in a function that returns `Result` is a missed `?`.
- Wrapping an error can **lose** information; keep the original kind or source.
- Take **&[T]** and **&str**, not `&Vec<T>` and `&String`.
- Unused dependencies and imports cost time and clarity. Read the warnings.
- A config option the code can't honour is a bug, not a feature.

In **Part 28**, I fix the biggest item on this list properly: error handling with **thiserror** and **anyhow**, applied to AxumPress's `build_site`.
