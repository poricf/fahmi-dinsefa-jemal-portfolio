---
title: Learning Rust: Part 23 - Building AxumPress (3): Type-Safe Templates with Askama
summary: Data in memory isn't a website. This week the Vec<Post> finally reached the screen through Askama templates that the compiler checks, and Part 9's lifetimes showed up for real.
tags: Rust, AxumPress, Askama
---

Two weeks in, AxumPress could read every post into a `Vec<Post>` and had a CLI that roasts you during setup. But data in memory isn't a website. A website is what the reader **sees**.

My very first version, back on day one, pasted HTML together with `string.replace()`. This week was about doing it properly, with a templating engine that feels like it was designed with Rust's best features in mind: **Askama**.

# Why Askama? Type Safety

I'd used Jinja2 with Python before, so the template syntax looked familiar: `{{ value }}`, `{% for %}`, `{% if %}`. The difference is **when** it's checked.

Jinja2 templates are read at runtime. If I typo a field, I find out when the page renders blank, or worse, when someone else notices. Askama compiles templates **into Rust code** at build time. It knows that `post_detail.html` needs a `Post` and a `HeroConfig`. If I forget to pass one, or try to access `post.titel` instead of `post.title`, the program doesn't compile.

That has saved me from a lot of "oops, that page is blank" moments.

# Step 1: A Struct per Template

Every template gets a struct that holds exactly the data it needs. Here are the real ones from `generator.rs`:

```rust
use askama::Template;

#[derive(Template)]
#[template(path = "home.html")]
struct HomeTemplate<'a> {
    hero: &'a HeroConfig,
}

#[derive(Template)]
#[template(path = "blog_index.html")]
struct BlogIndexTemplate<'a> {
    posts: &'a Vec<Post>,
    hero: &'a HeroConfig,
}

#[derive(Template)]
#[template(path = "post_detail.html")]
struct PostDetailTemplate<'a> {
    post: &'a Post,
    all_posts: &'a Vec<Post>,
    hero: &'a HeroConfig,
}
```

The `#[template(path = ...)]` attribute links the struct to a file in the `templates/` folder. The derive reads that file at compile time and generates the rendering code.

The `use askama::Template;` line has a comment next to it in my real code: "THIS WAS THE CRITICAL MISSING LINE". `render()` is a method of the `Template` trait, and as Part 7 taught me, a trait's methods only exist where the trait is in scope. I learned that one again the hard way.

# Lifetimes, Paying Off

Look at those `<'a>`s. Back in Part 9, structs holding references were the scary example. Here they're the natural choice.

Every post page needs the full list of posts for the sidebar. If `PostDetailTemplate` **owned** its data, I'd have to clone the whole `Vec<Post>`, HTML and all, once for every post. With references, every page borrows the same vector. The `'a` just tells the compiler "this template can't outlive the posts it points at", which is obviously true: I render it and throw it away.

To make sure I really understood it, I wrote the same idea by hand, without Askama:

```rust
struct Post {
    slug: String,
    title: String,
}

struct PostPage<'a> {
    post: &'a Post,
    all_posts: &'a [Post],
}

impl<'a> PostPage<'a> {
    fn render(&self) -> String {
        let sidebar: String = self
            .all_posts
            .iter()
            .map(|p| format!("<li><a href=\"/blog/{}.html\">{}</a></li>", p.slug, p.title))
            .collect();
        format!("<ul>{}</ul><h1>{}</h1>", sidebar, self.post.title)
    }
}

fn main() {
    let posts = vec![
        Post { slug: "part-1".into(), title: "Part 1".into() },
        Post { slug: "part-2".into(), title: "Part 2".into() },
    ];
    for post in &posts {
        let page = PostPage { post, all_posts: &posts };
        println!("{}", page.render());
    }
}
```

Two pages, one vector, zero clones. Askama writes the `render` part for me, and does the HTML escaping I skipped here.

# Step 2: The Templates

The templates are normal HTML with Jinja-style tags. From `post_detail.html`:

```html
<h1 class="post-title">{{ post.front_matter.title }}</h1>
<p class="post-excerpt">{{ post.front_matter.excerpt }}</p>
<div class="post-tags">
  {% for tag in post.front_matter.tags %}
  <span class="tag">{{ tag }}</span>
  {% endfor %}
</div>

<div class="post-content">
  {{ post.html_content|safe }}
</div>
```

The `|safe` filter is critical. Askama escapes everything by default, so `<h2>` would show up as literal text on the page. `html_content` is HTML that comes from my own markdown through comrak, so `|safe` tells Askama to insert it as raw HTML.

The part that made me smile was in `blog_index.html`. Because templates compile to Rust, they understand Rust types, including the `Option` fields from Part 21:

```html
<article class="blog-card {% if post.front_matter.featured.unwrap_or(false) %}featured{% endif %}">
  {% if let Some(image_url) = post.front_matter.image %}
    <img src="{{ image_url }}" alt="{{ post.front_matter.title }}">
  {% else %}
    <div class="placeholder-image-bar"></div>
  {% endif %}
</article>
```

`unwrap_or` and `if let Some(...)` inside an HTML file. A post without a cover image gets a placeholder bar, and the compiler made me decide that, because I couldn't just pretend the image was always there.

All the pages share a layout through `{% extends "base.html" %}`, so the header and footer live in one place.

# Step 3: Render and Write

With the structs and templates in place, generating the blog is a loop:

```rust
fn generate_blog_pages(posts: &Vec<Post>, hero_config: &HeroConfig) -> io::Result<()> {
    let blog_index_template = BlogIndexTemplate { posts, hero: hero_config };
    let blog_index_html = blog_index_template.render().unwrap();
    fs::write("output/blog/index.html", blog_index_html)?;

    for post in posts {
        let post_detail_template = PostDetailTemplate {
            post,
            all_posts: posts,
            hero: hero_config,
        };
        let post_html = post_detail_template.render().unwrap();
        let file_path = format!("output/blog/{}.html", post.slug);
        fs::write(file_path, post_html)?;
    }
    Ok(())
}
```

`build_site` calls this after creating the output folders and copying the CSS, JavaScript and images. The home page and an about page work the same way with their own small structs.

I'll be honest about the `.unwrap()` on `render()`. Most template mistakes are caught at compile time, so a render failure at runtime is rare, but it can still happen, and right now it would crash the build instead of returning an error. It's on my list.

# The Result: An output/ Folder

After a build, `output/` contains everything: `index.html` for the home page, the CSS and JavaScript, an `about/` page, and a `blog/` folder with `index.html` for the post list plus one HTML file per post.

That folder is self-contained. It can go on Netlify, Cloudflare Pages or GitHub Pages as it is. From a mentor's challenge, to a data pipeline, to real HTML pages: the core loop of a static site generator was done.

# What I Took Away

- Askama turns templates into Rust code, so template typos are compile errors.
- One struct per template, holding exactly the data that page needs.
- References with `<'a>` let every page share one `Vec<Post>` with no cloning. Part 9 finally paid off.
- Templates understand Rust types: `if let Some(...)` and `unwrap_or` work right in the HTML.
- `|safe` is for HTML I trust. Everything else is escaped.

In **Part 24**, I make `axumpress serve` actually serve: a local preview server built with Axum, Tokio and `tower_http`'s `ServeDir`.
