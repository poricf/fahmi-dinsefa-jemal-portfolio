---
title: Learning Rust: Part 16 - Serde: Talking JSON, TOML and YAML
summary: One derive line and my structs can become JSON, TOML or YAML and come back again. Serde's attributes, Option fields, and the errors that tell you exactly what's wrong.
tags: Rust, Serde, JSON
---

Last week I compared trait objects with enums. This week I wanted my programs to talk to the outside world: read config files, parse JSON, write data out. In Python that's `json.loads` and you get a dict. In Rust, almost every project I looked at used the same crate for this: **serde** (short for SERialize/DEserialize).

It's the first crate that made me feel Rust's type system was saving me work, not adding it.

# Setup

Serde itself is the framework. Each format is a separate crate that plugs into it:

```toml
[dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = "1"
toml = "0.8"
serde_yaml = "0.9"
```

The `derive` feature is what gives you `#[derive(Serialize, Deserialize)]`. I forgot it the first time and got a confusing "cannot find derive macro" error.

# JSON in Both Directions

```rust
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
struct Post {
    title: String,
    tags: Vec<String>,
    draft: bool,
}

fn main() -> Result<(), serde_json::Error> {
    let post = Post {
        title: "Learning Rust: Part 16".to_string(),
        tags: vec!["Rust".to_string(), "Serde".to_string()],
        draft: false,
    };

    let json = serde_json::to_string_pretty(&post)?;
    println!("{json}");

    let back: Post = serde_json::from_str(&json)?;
    println!("{:?}", back);
    Ok(())
}
```

```text
{
  "title": "Learning Rust: Part 16",
  "tags": [
    "Rust",
    "Serde"
  ],
  "draft": false
}
Post { title: "Learning Rust: Part 16", tags: ["Rust", "Serde"], draft: false }
```

The `let back: Post` type annotation is doing the real work. `from_str` is generic over the output type, so I tell it what shape I expect, and serde generates the code at compile time to check and fill every field. No dict, no `data.get("title")`, no `KeyError` three functions later.

# Errors That Point at the Problem

The part that sold me was what happens with bad input. In Python, a wrong type in JSON goes straight into my dict and breaks something later. In Rust, parsing fails right away and says why:

```rust
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct Post {
    title: String,
    draft: bool,
}

fn main() {
    let bad = r#"{ "title": "Hi", "draft": "no" }"#;
    match serde_json::from_str::<Post>(bad) {
        Ok(p) => println!("{:?}", p),
        Err(e) => println!("error: {e}"),
    }

    let missing = r#"{ "title": "Hi" }"#;
    if let Err(e) = serde_json::from_str::<Post>(missing) {
        println!("error: {e}");
    }
}
```

```text
error: invalid type: string "no", expected a boolean at line 1 column 30
error: missing field `draft` at line 1 column 17
```

Line and column numbers, the field name, and what was expected. Once data gets past `from_str`, I know it has the right shape. (The `r#"..."#` syntax is a raw string, so I don't have to escape the quotes.)

# Attributes: When Names Don't Match

Real data rarely uses Rust's `snake_case`. Serde has attributes for that, and a handful of them covered everything I needed:

```rust
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Author {
    full_name: String,
    #[serde(rename = "handle")]
    github_user: String,
    #[serde(default)]
    post_count: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    website: Option<String>,
    #[serde(skip)]
    session_token: String,
}

fn main() -> Result<(), serde_json::Error> {
    let input = r#"{ "fullName": "Fahmi Dinsefa", "handle": "poricf" }"#;
    let author: Author = serde_json::from_str(input)?;
    println!("{:?}", author);
    println!("{}", serde_json::to_string(&author)?);
    Ok(())
}
```

```text
Author { full_name: "Fahmi Dinsefa", github_user: "poricf", post_count: 0, website: None, session_token: "" }
{"fullName":"Fahmi Dinsefa","handle":"poricf","postCount":0}
```

What each one did:

- `rename_all = "camelCase"` maps `full_name` to `fullName` for the whole struct.
- `rename = "handle"` renames one field.
- `default` fills a missing field with `Default::default()`, here `0`.
- `Option<String>` fields are allowed to be missing, and become `None`. That's Part 3's `Option` again.
- `skip_serializing_if = "Option::is_none"` leaves `website` out of the output instead of writing `null`.
- `skip` never reads or writes the field. Good for things that shouldn't leave the program, like a token.

# TOML for Config Files

Cargo.toml is TOML, so I already knew the format from Part 6. The `toml` crate uses the exact same derives. Here's a config for an imaginary blog generator, with a default theme and a nested table:

```rust
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
struct SiteConfig {
    title: String,
    author: String,
    #[serde(default = "default_theme")]
    theme: String,
    social: Social,
}

#[derive(Debug, Serialize, Deserialize)]
struct Social {
    github: Option<String>,
    linkedin: Option<String>,
}

fn default_theme() -> String {
    "dark".to_string()
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let text = r#"
title = "My Rust Notes"
author = "Fahmi"

[social]
github = "poricf"
"#;

    let config: SiteConfig = toml::from_str(text)?;
    println!("{:#?}", config);

    let out = toml::to_string(&config)?;
    println!("{out}");
    Ok(())
}
```

```text
title = "My Rust Notes"
author = "Fahmi"
theme = "dark"

[social]
github = "poricf"
```

`default = "default_theme"` calls my function when the key is missing, so the theme came back as `"dark"`. A nested struct maps to a `[social]` table. And `linkedin`, which was `None`, simply isn't written, because TOML has no null.

The `Box<dyn std::error::Error>` from Part 11 let me use `?` on both the parse error and the write error, even though they're different types.

# YAML, and Front Matter

The format I care about most is YAML, because of front matter: the block at the top of a Markdown file with the title, date and tags. My portfolio's posts have one, and so will any blog I build.

```rust
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct FrontMatter {
    title: String,
    date: String,
    #[serde(default)]
    tags: Vec<String>,
    summary: Option<String>,
}

fn main() -> Result<(), serde_yaml::Error> {
    let yaml = "
title: Learning Rust, Part 16
date: 2025-06-06
tags: [Rust, Serde]
";
    let fm: FrontMatter = serde_yaml::from_str(yaml)?;
    println!("{:#?}", fm);
    Ok(())
}
```

```text
FrontMatter {
    title: "Learning Rust, Part 16",
    date: "2025-06-06",
    tags: [
        "Rust",
        "Serde",
    ],
    summary: None,
}
```

One honest note: `serde_yaml` has been marked as no longer maintained by its author, so for a new long-lived project I'd check what the community has moved to. For learning, it works, and the derive code is identical no matter which format crate you use. That's the real lesson: I describe my data once, and the format is a detail.

# When You Don't Know the Shape

Sometimes you really do want Python's dict. `serde_json::Value` is that: an enum of null, bool, number, string, array and object.

```rust
use serde_json::{json, Value};

fn main() {
    let v: Value = json!({
        "name": "minigrep",
        "lines": 110,
        "tags": ["cli", "rust"]
    });

    println!("{}", v["name"]);
    println!("{:?}", v["lines"].as_u64());
    println!("{:?}", v["missing"]);
}
```

```text
"minigrep"
Some(110)
Null
```

Indexing a missing key gives `Null` instead of panicking. Useful for exploring an API response, but I go back to a typed struct as soon as I know the shape.

# What I Took Away

- `#[derive(Serialize, Deserialize)]` plus a format crate turns structs into JSON, TOML or YAML and back.
- Parsing into a typed struct catches wrong and missing fields right away, with line and column.
- `rename`, `rename_all`, `default`, `skip` and `skip_serializing_if` cover most mismatches.
- `Option<T>` fields can be missing, and become `None`.
- `serde_json::Value` is there for data whose shape you don't know yet.

In **Part 17**, I go back to a topic I thought I'd finished in Part 3: **pattern matching, level two**, with destructuring, guards, `@` bindings and `let else`.
