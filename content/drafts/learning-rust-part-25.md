---
title: Learning Rust: Part 25 - Building AxumPress (5): Themes, CSS Variables and a Little JavaScript
summary: Rust prepares the data, the browser owns the experience. How AxumPress picks a theme from config, and how data-* attributes let plain JavaScript filter, sort and paginate.
tags: Rust, AxumPress, Frontend
---

After last week, `axumpress serve` worked. The pages loaded, the links worked, the server was running on port 3000.

But when you opened those pages, they were just... there. Static. Dead. A modern website needs to feel alive: the buttons should react, the filters should filter, and the layout should look good.

This week was mostly not Rust. But it taught me something about Rust anyway: where Rust's job should **stop**.

# One Stylesheet, Many Themes

At first I had different CSS files for different parts of the site, and it was a nightmare to manage. The fix was one master stylesheet that styles everything. The rules only apply when the matching HTML is on the page.

The key to making the design feel consistent was **CSS custom properties** (CSS variables). At the top of the stylesheet I define the palette once, inspired by Monokai Pro:

```html
<style>
  :root {
    --bg-primary: #2d2a2e;
    --bg-secondary: #403e41;
    --text-primary: #fcfcfa;
    --accent-yellow: #ffd866;
    --accent-cyan: #78dce8;
  }

  body {
    background: var(--bg-primary);
    color: var(--text-primary);
  }
</style>
```

Everywhere else I write `var(--bg-primary)` instead of `#2d2a2e`. Swap the variables and the whole site changes colour. That's the foundation for the theme picker in the `init` wizard from Part 22.

# How Rust Picks the Theme

Each theme is its own file in `templates/`, named `styles-<theme>.css`. The theme name comes from `config.toml`, which `init` writes for you:

```toml
theme = "porcif"
template = "content_template"
home_template = "home"
code_theme = "atom-one-dark"
```

Turning that name into a path is a small method on `Config`. Here is the idea, trimmed down so it runs without serde:

```rust
use std::path::Path;

struct Config {
    theme: String,
}

impl Config {
    fn css_path(&self) -> String {
        format!("templates/styles-{}.css", self.theme)
    }

    fn copy_css_if_exists(&self, css_path: &str) -> std::io::Result<()> {
        if Path::new(css_path).exists() {
            std::fs::copy(css_path, "output/css/style.css")?;
        } else {
            eprintln!("CSS not found: {}", css_path);
        }
        Ok(())
    }
}

fn main() {
    let config = Config { theme: "dracula".to_string() };
    let path = config.css_path();
    println!("{path}");
    config.copy_css_if_exists(&path).unwrap();
}
```

On a folder without the theme file, this prints `templates/styles-dracula.css` and then the warning `CSS not found: templates/styles-dracula.css` on stderr. Every theme ends up copied to the same place, `output/css/style.css`, so the templates never need to know which theme you chose. They always link to one file.

In the real code this lives in `build_paths()`, which returns a small `Paths` struct, and the build step calls `config.copy_css_if_exists(&paths.css)?`. A missing theme is a warning, not a crash. You get an ugly site instead of no site.

# The data-* Attribute Bridge

Then the hard question. How do you filter posts on a **static** page? There's no server to ask. By the time the browser sees the page, Rust is long gone.

The answer: let Rust put all the information into the HTML, and let JavaScript do the showing and hiding. In the Askama template from Part 23, every post card carries its own metadata:

```html
<article
  class="blog-card"
  data-category="{{ post.front_matter.category }}"
  data-date="{{ post.front_matter.date }}">
  <h2><a href="/blog/{{ post.slug }}.html">{{ post.front_matter.title }}</a></h2>
</article>
```

Those `data-*` attributes are a hidden bridge between the backend and the frontend. Rust fills them in at build time. JavaScript reads them at click time.

# Filtering, Sorting and Pagination in Plain JavaScript

I didn't want React or Vue for this. Plain JavaScript was more than enough. The logic lives in two files: `main.js` for site-wide things and `blog.js` for the blog page.

The filtering works like this:

1. On page load, grab **all** the blog cards into an array.
2. Listen for changes on the category dropdown, the sort dropdown and the search box.
3. Whenever something changes, loop over the **original** array of cards.
4. Keep a card only if its `data-category` matches and its title contains the search text.
5. Clear the grid and append only the cards that passed.

Pagination works on top of that. The script tracks `currentPage` and `POSTS_PER_PAGE`, uses `slice()` to take just the chunk for the current page, and builds the Previous, Next and number buttons from the count of filtered posts. If everything fits on one page, the pagination disappears.

Out of curiosity, I wrote the same logic in Rust afterwards, because after Part 10 iterators are how my brain works now. Filter, sort, skip, take:

```rust
struct Card {
    title: &'static str,
    category: &'static str,
    date: &'static str,
}

fn page_of<'a>(cards: &'a [Card], category: &str, page: usize, per_page: usize) -> Vec<&'a Card> {
    let mut matching: Vec<&Card> = cards
        .iter()
        .filter(|c| category == "all" || c.category == category)
        .collect();
    matching.sort_by(|a, b| b.date.cmp(a.date)); // newest first
    matching.into_iter().skip(page * per_page).take(per_page).collect()
}

fn main() {
    let cards = [
        Card { title: "Part 1", category: "projects", date: "2025-07-25" },
        Card { title: "Thoughts on Go", category: "thoughts", date: "2025-06-01" },
        Card { title: "Part 2", category: "projects", date: "2025-07-28" },
        Card { title: "Part 3", category: "projects", date: "2025-08-01" },
    ];
    for c in page_of(&cards, "projects", 0, 2) {
        println!("{}", c.title);
    }
}
```

This prints `Part 3` then `Part 2`. The JavaScript version is the same shape: `filter`, `sort`, `slice`. Sorting dates as strings works because they're in `YYYY-MM-DD` format, so alphabetical order is also time order.

# Where Rust Stops

The lesson of this week was a line in the sand. **Rust and Askama prepare the content. JavaScript owns the browser.** I could have generated one HTML page per category and per page number from Rust. That would be more Rust, but a worse site: more files, more rebuilds, and no live search.

Small, boring JavaScript that reads attributes Rust wrote gives you the feel of a dynamic app with the speed and simplicity of a static site.

# What I Took Away

- **CSS variables** make theming a one-file change. Rust only has to pick which file to copy.
- Copying every theme to the same output path keeps the templates theme-agnostic.
- **data-* attributes** are a clean bridge: Rust writes the data at build time, JavaScript reads it at run time.
- Filter, sort, slice is the same idea in Rust iterators and in JavaScript arrays.
- Knowing where Rust's job ends is part of designing a Rust project.

In **Part 26**, I step back from the code: a thank you to the mentor who started all this, and why building AxumPress made me fall in love with Rust.
