---
title: Learning Rust: Part 41 - The Borrow Checker, Revisited
summary: In Part 2 I called it the Borrow Checker Wars. Nine months later I went back to the same fights: NLL, two-phase borrows, split borrows, the entry API, and when to clone.
tags: Rust, Ownership, Borrowing
---
Last week Clippy reviewed my code. This week I reviewed my past self.

In Part 2, back in February, I called the post "The Borrow Checker Wars". I wrote the rules down: many `&T` or exactly one `&mut T`, never both. I understood them as rules. I did not understand them as a way of thinking. So this week I went back to the fights I had then and looked at them with nine months of Rust behind me.

# Fight 1: "But I'm Done With That Reference"

One of my early confusions was code like this:

```rust
fn main() {
    let mut s = String::from("hello");

    let r1 = &s;
    let r2 = &s;
    println!("{r1} and {r2}");
    // r1 and r2 are never used after this line

    let r3 = &mut s; // fine since Rust 2018 (NLL)
    r3.push_str(", world");
    println!("{r3}");
}
```

I expected an error, because `r1` and `r2` are still "in scope" when `r3` is created. But it compiles.

The reason is **Non-Lexical Lifetimes** (NLL). A borrow doesn't last until the closing brace. It lasts until the **last use** of the reference. After the first `println!`, `r1` and `r2` are dead, so a mutable borrow is allowed.

Back then I treated the borrow checker like a scope checker. Now I think of it as tracking **where each reference is still alive**. That one change explains most of the errors I used to fight.

# Fight 2: The One That Should Fail But Doesn't

```rust
fn main() {
    let mut v = vec![1, 2, 3];

    // Looks like a shared borrow (v.len()) inside a mutable one (v.push).
    // Two-phase borrows make this compile.
    v.push(v.len());

    println!("{:?}", v); // [1, 2, 3, 3]
}
```

`v.push(...)` needs `&mut v`, and `v.len()` needs `&v`, at the same time. By Part 2 rules this should fail. It works because of **two-phase borrows**: the mutable borrow for `push` is reserved first, but only activated after the arguments are evaluated. The compiler knows `v.len()` finishes before `push` actually touches anything.

I'm not going to pretend I knew this name before this week. But it explains why some code "just works" that I expected to fight.

# Fight 3: Two Mutable Things in One Collection

In Part 2 days I wanted to swap two elements of a vector by hand:

```rust
fn main() {
    let mut v = vec![1, 2, 3, 4, 5, 6];

    // let a = &mut v[0];
    // let b = &mut v[5]; // ERROR: cannot borrow `v` as mutable more than once
    // std::mem::swap(a, b);

    let (left, right) = v.split_at_mut(3);
    std::mem::swap(&mut left[0], &mut right[2]);
    println!("{:?}", v); // [6, 2, 3, 4, 5, 1]

    v.swap(1, 4); // or just use the method made for this
    println!("{:?}", v); // [6, 5, 3, 4, 2, 1]
}
```

The compiler can't prove that `v[0]` and `v[5]` are different elements, because indexes are runtime values. So it refuses. `split_at_mut` gives two slices that **can't overlap** by construction, and the borrow checker is happy. Inside, it uses a bit of `unsafe` (Part 34), wrapped in a safe API. That's the pattern I keep seeing in std.

# Fight 4: Fields vs the Whole Struct

This one bit me more times than I want to admit:

```rust
struct Blog {
    posts: Vec<String>,
    views: u32,
}

impl Blog {
    fn bump(&mut self) {
        self.views += 1;
    }

    fn render_all(&mut self) {
        // for post in &self.posts {
        //     self.bump(); // ERROR: `self.posts` is borrowed, `bump` needs all of `self`
        // }

        for post in &self.posts {
            self.views += 1; // fine: the compiler sees two different fields
            println!("rendering {post}");
        }
    }
}

fn main() {
    let mut blog = Blog {
        posts: vec!["part-1".into(), "part-2".into()],
        views: 0,
    };
    blog.render_all();
    blog.bump();
    println!("views: {}", blog.views); // 3
}
```

Inside one function, the borrow checker tracks **fields separately**. Borrowing `self.posts` and mutating `self.views` is fine. But a method call like `self.bump()` takes `&mut self`, the **whole** struct, and that conflicts with the borrow of `posts`.

The fix is not to fight. Either touch the field directly, or split the struct so the data that changes together lives together. When the borrow checker complains about a method like this, it's often telling me my struct is doing two jobs.

# Fight 5: Get or Insert

This is the classic one. I wanted a function that returns a mutable reference to a map value, inserting it if it's missing:

```rust
use std::collections::HashMap;

// What I wrote first:
// fn get_or_empty<'a>(map: &'a mut HashMap<String, String>, key: &str) -> &'a mut String {
//     if let Some(v) = map.get_mut(key) {
//         return v;
//     }
//     map.insert(key.to_string(), String::new()); // ERROR: cannot borrow `*map` as mutable more than once
//     map.get_mut(key).unwrap()
// }

fn get_or_empty<'a>(map: &'a mut HashMap<String, String>, key: &str) -> &'a mut String {
    map.entry(key.to_string()).or_default()
}

fn main() {
    let mut drafts = HashMap::new();
    get_or_empty(&mut drafts, "part-41").push_str("The Borrow Checker, Revisited");
    get_or_empty(&mut drafts, "part-42");
    println!("{:?}", drafts.get("part-41"));
    println!("{}", drafts.len()); // 2
}
```

The commented version is logically correct. If we returned, the borrow is gone. But the current borrow checker can't see that, because the returned reference has to live for `'a`, so it treats `map` as borrowed for the rest of the function. This one still fails on today's stable Rust. A future version of the checker (Polonius) is meant to accept it.

The **entry API** (Part 5 showed it for counting) solves it in one line, with one lookup. When I hit a borrow error around maps now, my first thought is "is there an entry-shaped API for this?"

# When to Clone

In Part 2 era, `.clone()` was my escape hatch from every error. Now I ask one question first: **can I reorder the code so the borrow ends earlier?**

```rust
fn longest_word(words: &[String]) -> &str {
    let mut best = "";
    for w in words {
        if w.len() > best.len() {
            best = w;
        }
    }
    best
}

fn main() {
    let mut words = vec!["borrow".to_string(), "checker".to_string()];

    // Year-one me: clone to make the error go away
    let longest = longest_word(&words).to_string();
    words.push("wars".to_string());
    println!("{longest} {:?}", words);

    // Now: reorder so the borrow ends before the mutation
    words.push("revisited".to_string());
    let longest = longest_word(&words);
    println!("{longest}");
}
```

Cloning isn't a sin. If I really need the old value after changing the vector, a copy is the honest answer. But often the clone was hiding that I did things in a strange order. Moving the mutation first removes the need.

# What I Took Away

- Borrows last until their **last use** (NLL), not until the end of the scope.
- **Two-phase borrows** explain why `v.push(v.len())` compiles.
- `split_at_mut` and field-level borrows let you hold several `&mut` safely when they can't overlap.
- When a method needs all of `self`, the struct may be doing too much.
- The **entry API** fixes the get-or-insert fight. Reorder before you clone.
- The borrow checker didn't get easier. I got better at listening to it.

In **Part 42**, I open up the thing behind `.await`: **how futures actually work, with Pin and Poll**.
