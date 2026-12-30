---
title: Learning Rust: Part 21 - Building AxumPress (1): A Mentor's Challenge
summary: My mentor told me to build my own blog. This week I started: turning a folder of markdown files into a Vec<Post> with gray_matter, comrak and serde.
tags: Rust, AxumPress, Projects
---

Twenty parts of exercises. Structs, traits, lifetimes, iterators, async. At some point you have to build something real, or it all stays theory.

For me, the "something real" was decided a while ago by my mentor, Matthew Harwood (Aurter). When I was starting out, he gave me a simple piece of advice:

> "Build your own blog site so that you can write blogs in it."

It wasn't just about learning to code. It was about building a home for my own thoughts, with a tool that was truly mine. I started on Wednesday, July 9, and the project got a name: **AxumPress**, a small static site generator in Rust. This post and the next few are its build log.

# The Ugly First Version

My first attempt, the same day, was primitive. I read a markdown file and crudely injected its content into an HTML template with `string.replace()`. One placeholder in the HTML, one `replace`, write the result to disk.

It worked. It was also ugly and inflexible. How would I get the title? The date? How could I show a **list** of posts on the homepage? A blog is not one page, it's a collection of documents with data attached.

So before touching HTML again, I had to answer a more basic question: how do you turn a folder of text files into structured, usable data in memory?

That gave me three pillars.

# Pillar 1: Front-Matter With gray_matter

A post is more than its content. It has a title, a date, a category, tags. That's metadata, and the standard way to store it in the static-site world is **front-matter**: a small block of YAML at the very top of the markdown file.

```text
---
title: "How I Built This Blog"
date: "2025-07-25"
category: "Projects"
tags: ["rust", "ssg", "learning"]
excerpt: "It all started with a challenge from my mentor."
---

It all started with a challenge...
```

The `gray_matter` crate takes a raw file and splits it into two parts: the parsed YAML data, and the rest of the file (the markdown body). And because the YAML side goes through serde, I could deserialize it straight into a struct, which is exactly what Part 16 was preparing me for.

# Pillar 2: The Post Struct

This is where the Rust philosophy shines. I didn't want to pass loose strings around. I wanted a blueprint for what a post **is**:

```rust
// src/models.rs
use serde::{Deserialize, Serialize};

// This struct MUST exactly match the fields in your markdown front-matter.
#[derive(Debug, Deserialize, Serialize)]
pub struct FrontMatter {
    pub title: String,
    pub date: String,
    pub category: String,
    pub tags: Vec<String>,
    pub excerpt: String,
    pub featured: Option<bool>,
    pub image: Option<String>,
}

// This is the final struct that our templates will use.
#[derive(Debug, Serialize)]
pub struct Post {
    pub front_matter: FrontMatter,
    pub slug: String, // e.g., "my-first-post"
    pub html_content: String,
    pub reading_time_minutes: u32,
}
```

The `Option` fields are the Part 3 lesson in practice. Not every post is featured or has a cover image, so instead of a magic empty string, the type says "this might not be there", and serde fills in `None` when the field is missing.

If a required field is missing, like `title`, deserialization fails with an error telling me which field. In Python I'd find that out when a template rendered "None" in the page. Here I find out at build time.

# Pillar 3: Markdown to HTML With comrak

Once I have the body, it has to become HTML. The `comrak` crate is a CommonMark parser: markdown in, HTML out, with headings, lists and code blocks handled. I configured it to add `id` attributes to headings, which I needed for an "On this page" table of contents:

```rust
let mut options = ComrakOptions::default();
options.render.unsafe_ = true;
options.extension.header_ids = Some("".to_string());
let html_content = markdown_to_html(&parsed_content.content, &options);
```

`unsafe_` here has nothing to do with `unsafe` Rust. It just lets raw HTML inside my markdown pass through instead of being stripped.

# The Pipeline

With those three pieces, `process_markdown_files` became a clean pipeline:

1. **Walk the directory**: look inside `content/` for any file ending in `.md`.
2. **Read and parse**: `gray_matter` splits each file into metadata and markdown.
3. **Deserialize and convert**: the metadata becomes a `FrontMatter`, and `comrak` turns the body into HTML.
4. **Assemble**: the front-matter, the HTML, and a slug taken from the filename go into a `Post`.
5. **Collect**: every `Post` is pushed into one `Vec<Post>`, sorted newest first.

Here's the heart of it, trimmed:

```rust
let matter = Matter::<YAML>::new();

for entry in fs::read_dir(content_dir)? {
    let entry = entry?;
    let path = entry.path();

    if path.is_file() && path.extension().and_then(|s| s.to_str()) == Some("md") {
        let slug = path.file_stem().unwrap().to_str().unwrap().to_string();
        let raw_content = fs::read_to_string(&path)?;

        let parsed_content = matter.parse(&raw_content);
        if let Some(data) = parsed_content.data {
            match data.deserialize::<FrontMatter>() {
                Ok(front_matter) => {
                    // ...reading time and comrak here...
                    posts.push(Post { front_matter, slug, html_content, reading_time_minutes });
                }
                Err(e) => {
                    println!("[ERROR] Failed to deserialize front-matter for file {:?}: {}", &path, e);
                }
            }
        }
    }
}

posts.sort_by(|a, b| b.front_matter.date.cmp(&a.front_matter.date));
```

Everything from the last few months shows up in these lines. `?` from Part 4 on every file operation. `and_then` on an `Option` from Part 10. `match` on a `Result` from Part 3. A closure in `sort_by`. Sorting by the date **string** works because the dates are written as `YYYY-MM-DD`, so text order is date order.

One choice I made on purpose: a post with broken front-matter is logged and skipped, not fatal. One typo shouldn't take the whole site down.

# Reading Time

The last small touch was an estimated reading time, like the ones on Medium. In the real code it's three lines inside the loop. Here it is as a function so it runs on its own:

```rust
fn reading_time_minutes(markdown_body: &str) -> u32 {
    let word_count = markdown_body.split_whitespace().count();
    const WORDS_PER_MINUTE: f64 = 225.0;
    (word_count as f64 / WORDS_PER_MINUTE).ceil() as u32
}

fn main() {
    let short = "word ".repeat(100);
    let long = "word ".repeat(1000);
    println!("{} min", reading_time_minutes(&short));
    println!("{} min", reading_time_minutes(&long));
}
```

`ceil()` so that a 100-word post says "1 min" and not "0 min". This prints `1 min` and `5 min`.

At the end of the pipeline I have one variable: a vector holding every post, ready to be displayed. No HTML yet, but the data is right, and that turned out to be the foundation for everything else.

# What I Took Away

- My first version used `string.replace()`. It worked, and it showed me what was missing: structure.
- Front-matter plus serde turns loose metadata into a typed `FrontMatter`, with `Option` for optional fields.
- A bad file gets logged and skipped, so one typo doesn't break the build.
- All the small exercises from earlier parts showed up together in one real function.

In **Part 22**, I split the growing `main.rs` into modules and give AxumPress a voice: an interactive CLI built with `clap`.
