---
title: Learning Rust: Part 26 - Building AxumPress (6): Thank You, and What I Learned
summary: AxumPress is alive. A thank you to the mentor who challenged me, the architecture that finally untangled it, and why Rust won me over.
tags: Rust, AxumPress, Reflection
---

We did it. From a simple challenge to a working static site generator, AxumPress is alive. Over the last five weeks I covered the data pipeline, the CLI, the templates, the preview server and the frontend polish.

This week there's almost no new code. I want to step back and talk about the journey itself.

# A Foundation of Gratitude

None of this would have happened without my mentor, Matthew Harwood (Aurter). When I was starting out, he gave me a simple piece of advice:

> "Build your own blog site so that you can write blogs in it."

It wasn't just about learning to code. It was about building a home for my own thoughts, with a tool that was truly mine. That one sentence turned "I'm reading the Rust book" into "I'm building something real in Rust", and those are very different experiences.

A simple nudge in the right direction can set you on a path of a lot of growth. So, Matthew, thank you. This project is a direct result of your advice.

# The Wall I Kept Hitting

Building anything from scratch is a series of walls. My biggest one was the gap between Rust's backend logic and the frontend's need for data.

My first version, back on July 9, read a markdown file and crudely injected it into an HTML string with `string.replace()`. It worked, but it was ugly. Every new feature meant more replacements, and the code that read files, the code that made HTML and the code that decided what a page looked like were all the same code. A tangled mess.

The breakthrough was the July 11 refactor into modules, and a discipline I gave myself after it. Three rules:

1. **Parse, Don't Pass.** The markdown processor's only job is to turn files into a perfect `Vec<Post>`. It doesn't know or care about HTML templates.
2. **Generate, Don't Think.** The generator's only job is to take that `Vec<Post>` and hand it to a template. It doesn't know how the data was created.
3. **Display, Don't Process.** The Askama template's only job is to display the data it's given. No complex logic.

You can see the rules in the shape of `build_site` (trimmed from the real `generator.rs`):

```rust
pub fn build_site() -> io::Result<()> {
    let config = read_config("config.toml")?;
    let paths = config.build_paths();

    create_output_folders()?;
    config.copy_css_if_exists(&paths.css)?;

    generate_home_page(&config.hero)?;

    let posts = process_markdown_files()?;          // Parse
    generate_blog_pages(&posts, &config.hero)?;     // Generate (templates Display)
    generate_about_page(&config.hero)?;

    Ok(())
}
```

Each line is one step, and each step only talks to the next through plain data: a `Config`, a `Vec<Post>`, a `&HeroConfig`. When something broke, I knew which file to open.

The funny part is that Rust pushed me towards this. When I tried to let one function do everything, I ended up fighting the borrow checker about who owns what. When each step owns its own input and hands a value or a reference to the next, the fights disappeared. Separation of concerns stopped being a textbook phrase and became the path of least resistance.

# Why I Fell in Love With Rust

Before this project, I just wanted to learn Rust. Now I can honestly say I love writing it, and it comes down to one word: **confidence**.

The learning curve was real. I kept writing code like it was Python, and the compiler answered with errors that felt like cryptic puzzles. But that's where the real learning began. The learning is not flat; there is always a new concept to grasp. My process became a cycle: hit an error, read the docs, watch a YouTube video, ask GPT for a different explanation, and then, finally, the "aha" moment. It was tough, but cool.

The compiler is strict, but that strictness isn't a punishment. It's a partnership. The things I fought at the start of this series, ownership in Part 2, lifetimes in Part 9, are exactly the things that made AxumPress easier. When I refactored code to pass data around, the compiler held my hand and made me think about who **owns** the data at every step. Askama's template structs with `<'a>` references only made sense because of those early fights.

And once it compiles, you feel safe. After chasing C and C++ memory bugs in my university courses, knowing that a whole class of those bugs simply can't happen is a very different feeling. You build on top of your code instead of tiptoeing around it.

# What's Next for AxumPress

Now that I have a platform, I want to keep writing: about Rust, about technology, and about the things I build.

I also want to keep improving it. I'm already dreaming of a command like `axumpress add post` that asks for a title and a category and creates the markdown file for you. The beauty of owning your tools is that you can shape them however you like.

The whole project is open source. If you're curious about the code, or want to use it for your own site, I'd be honored if you took a look: [AxumPress on GitHub](https://github.com/poricf/AxumPress).

# What I Took Away

- One sentence from a good mentor can be worth months of tutorials.
- **Parse, Generate, Display**: give each stage one job and let them talk through plain data.
- Rust's ownership rules quietly push you towards cleaner architecture.
- The compiler is a partner, and "it compiles" means more in Rust than anywhere else I've worked.
- A real project teaches what exercises can't, because the problems aren't chosen for you.

In **Part 27**, I do something uncomfortable: I review my own AxumPress code like it was someone else's pull request, and fix what I find.
