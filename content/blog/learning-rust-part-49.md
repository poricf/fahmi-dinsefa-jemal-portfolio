---
title: Learning Rust: Part 49 - One Year of Rust: Am I Competent Now?
summary: The last part of the series. Looking back from Part 0's "I just love difficult things" to now: what got easy, what is still hard, AxumPress as the turning point, and what's next.
tags: Rust, Reflection, Learning
---

Last week I wrote about reading other people's Rust code. While doing that, I opened Part 0 of this series again. It's dated February 20, 2025. This is the last part, almost a year later.

In Part 0, I explained why I started:

> It was a recommendation from my mentor, but honestly? I just love difficult things.

And I ended it with:

> I'm excited to go deep.

So this week I want to answer the question I've been avoiding: after a year of weekly posts, did I actually go deep? Am I competent in Rust now?

# Where I Started

Back then, my expectation was simple: "Rust is a low-level language like C. It is fast." I had heard that the compiler yells at you, and I thought that was the hard part.

I was half right. The compiler did yell. Part 2 (the borrow checker) and Part 9 (lifetimes) were the weeks I almost stopped. But Rust turned out to be much more than "C, but safe". This year I used it for a CLI tool, a static site generator, a JSON API with Postgres, macros, FFI with C, competitive programming, WebAssembly, and async code with actors. That's not what I imagined in February.

# What Feels Easy Now

The clearest way to see a year of progress is to look at how I write the same thing. Here's a small task, counting tags across blog posts, written the way I would have in February and the way I write it now:

```rust
use std::collections::HashMap;

struct Post {
    tags: Vec<String>,
}

// How I would have written it in February
fn count_tags_feb(posts: Vec<Post>) -> HashMap<String, i32> {
    let mut counts = HashMap::new();
    for i in 0..posts.len() {
        for j in 0..posts[i].tags.len() {
            let tag = posts[i].tags[j].clone();
            if counts.contains_key(&tag) {
                let c = counts.get(&tag).unwrap() + 1;
                counts.insert(tag, c);
            } else {
                counts.insert(tag, 1);
            }
        }
    }
    counts
}

// How I write it now
fn count_tags(posts: &[Post]) -> HashMap<&str, usize> {
    let mut counts = HashMap::new();
    for tag in posts.iter().flat_map(|p| &p.tags) {
        *counts.entry(tag.as_str()).or_insert(0) += 1;
    }
    counts
}

fn main() {
    let posts = vec![
        Post { tags: vec!["Rust".into(), "Learning".into()] },
        Post { tags: vec!["Rust".into(), "Go".into()] },
    ];

    let now = count_tags(&posts);
    println!("{} posts, Rust appears {} times", posts.len(), now["Rust"]);

    let feb = count_tags_feb(posts); // takes ownership: posts is gone after this
    println!("{}", feb["Rust"]);
}
```

Both work. But the February version takes ownership it doesn't need, clones every tag, looks each key up several times, and indexes like it's C++. The new version borrows the posts, returns keys that borrow from them, and uses the entry API from Part 41. The signature alone tells you it won't touch or keep the posts.

Things that feel natural now:

- Reading function signatures as ownership contracts (Part 47).
- `Option`, `Result` and `?`. I miss them in every other language.
- Iterators, closures, enums with data, and `match`.
- Structuring a project into modules and crates, with tests next to the code.
- Building a small Axum service with sqlx, thiserror and tracing without looking everything up.

# What Is Still Hard

Being honest here matters more than the list above.

- **Lifetimes in APIs.** I'm fine with lifetimes in my own functions. Designing a library API where structs hold references, and choosing between borrowing and owning for other people's convenience, still takes me a long time.
- **Async internals.** I can use Tokio well. But after Part 42 on `Pin` and `Poll`, I'll admit I understand it the way I understand a proof I followed, not one I could write myself.
- **Macros.** `macro_rules!` is fine. Procedural macros with `syn` and `quote` still feel like a different language.
- **Compile errors from generic-heavy crates.** When an Axum handler doesn't satisfy `Handler`, the error is still long and scary. Part 48 helped me understand why, but it didn't make the errors shorter.

# The Turning Point: AxumPress

If I had to pick one moment from this year, it's July 9, 2025: the first commit of AxumPress.

Before that, I was doing exercises. My mentor, Matthew Harwood (Aurter), gave me a simple challenge: "Build your own blog site so that you can write blogs in it." That turned Rust from something I was studying into something I was using. The first version was an ugly pile of `string.replace()` calls. By the end, it had a clean pipeline: parse the posts, generate the pages, display them. Every concept from the earlier parts suddenly had a reason to exist.

I said it in the AxumPress posts and I'll say it again here: thank you, Matthew. One challenge from a mentor did more for me than months of tutorials could have.

# So, Am I Competent?

I think about it the way I thought about my students at A2SV. A student wasn't "competent" when they knew every algorithm. They were competent when they could face a problem they hadn't seen, know where to start, and know how to get unstuck.

By that definition: yes, I think I'm competent in Rust now. I can build real things, I know which parts I don't understand, and I know how to read the docs, the source and the compiler errors to close the gap.

Am I an expert? No. Not even close. And I'm fine with that. Rust has the kind of depth where that would take years, and that's part of why I like it. I just love difficult things, remember.

# What's Next

- Keep improving AxumPress. The `axumpress add post` command I wanted in August is still on my list.
- Write more Rust for real projects, not only for this blog.
- Go deeper into the hard list above, starting with async internals and API design.
- Keep writing, but at my own pace now, not every Friday.

# What I Took Away

- A year of weekly practice changes how you think, not just what you know.
- The borrow checker stopped being an enemy once I read it as a set of contracts.
- A real project you care about teaches more than any number of exercises.
- Competence is knowing how to get unstuck, not knowing everything.
- Difficult things are worth it. Part 0 was right about that.

# Thank You

This is the end of the Learning Rust series. Fifty posts, from a "Hello, world!" with a mysterious `!` to a URL shortener, a static site generator and a lot of compiler errors in between.

If you read even one of these, thank you. If you read all of them, I owe you a coffee. And if you're thinking about learning Rust yourself: start. It's tough, but cool.
