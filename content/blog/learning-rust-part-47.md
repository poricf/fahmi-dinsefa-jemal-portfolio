---
title: Learning Rust: Part 47 - How I Would Teach Rust
summary: I taught DSA at A2SV for two years. After a year of learning Rust, here is the order, the mental models, the exercises and the mistakes I'd plan for if I had to teach it.
tags: Rust, Teaching, Learning
---

Last week was WebAssembly, and it went smoothly. That made me think about why some weeks of this series were smooth and others were painful. A lot of it came down to the **order** I learned things in, and that's a teaching question.

For two years I taught data structures and algorithms to more than 60 students at A2SV. I've never taught Rust. But I've now spent a year learning it in public, and I keep catching myself thinking "if I were explaining this to my students, I'd do it differently". So this week, I wrote that down.

# What Teaching DSA Taught Me

A few things from A2SV carry over to any subject:

- Students don't get stuck on the hard idea. They get stuck on the idea **before** it that they half understood.
- One good mental model beats ten definitions.
- People learn by solving, not by watching. A session without an exercise is a talk.
- Mistakes are predictable. If ten students make the same one, that's a teaching problem, not a student problem.

With Rust, the "idea before" is almost always ownership.

# The Order I Would Use

My own path (this series) mostly followed the Rust Book, and it worked. But with hindsight, I'd change the emphasis:

1. **Variables, types, functions, control flow.** One session. Everyone already knows this from another language.
2. **Ownership, borrowing, and String vs &str together.** Not as separate topics. Strings are where ownership becomes real, so teach them in the same breath.
3. **Structs, enums, match, Option and Result.** This is where people start to like Rust. Get them here fast.
4. **Vec, HashMap and iterators, with lots of small problems.** This is where my DSA background says: drill.
5. **Traits and generics.** Then a small real program, like the grep tool from Part 11.
6. **Lifetimes**, only once people have hit a lifetime error on their own. Before that, it's an answer to a question they haven't asked.
7. **Smart pointers, threads, then async**, in that order, and only after a project.

The biggest change from my own path: I'd delay lifetime annotations and push the first real project earlier.

# The Mental Model: Ownership as Contracts

The thing that finally made ownership click for me wasn't the rules. It was reading every function signature as a **contract** between the caller and the function:

```rust
// "Give it to me. I'll decide what happens to it."
fn archive(note: String) -> usize {
    note.len()
}

// "Let me look. I'll give it back unchanged."
fn preview(note: &str) -> &str {
    note.lines().next().unwrap_or("")
}

// "Let me change it. Nobody else looks while I do."
fn add_signature(note: &mut String) {
    note.push_str("\n- Fahmi");
}

fn main() {
    let mut note = String::from("Buy coffee\nThen study lifetimes");

    println!("{}", preview(&note));
    add_signature(&mut note);
    println!("{}", preview(&note));

    let size = archive(note);
    // println!("{note}"); // ERROR: borrow of moved value: `note`
    println!("archived {size} bytes");
}
```

`T` means "hand it over". `&T` means "let me look". `&mut T` means "let me change it, alone". Once a student reads signatures this way, a lot of compiler errors stop being mysterious. The error on the commented line isn't the compiler being difficult. The caller signed a contract that gave `note` away.

I'd spend a whole session just reading signatures out loud in these words before writing any code.

# Mistakes I'd Plan For

These are the ones I made myself, so I'd bet on students making them too:

```rust
fn main() {
    let words = vec![String::from("ownership"), String::from("borrow")];

    // Mistake 1: indexing with the wrong integer type
    let i: i32 = 1;
    // println!("{}", words[i]); // ERROR: the type `[String]` cannot be indexed by `i32`
    println!("{}", words[i as usize]);

    // Mistake 2: moving out of a Vec by indexing
    // let first = words[0]; // ERROR: cannot move out of index of `Vec<String>`
    let first = &words[0];
    println!("{first}");

    // Mistake 3: clone() to make the compiler quiet
    let copy = words.clone(); // works, but did we need a copy?
    println!("{} {}", copy.len(), words.len());
}
```

Mistake 1 is every competitive programmer coming from C++. Mistake 2 is every Python developer. Mistake 3 is everyone.

About `clone()`: I wouldn't ban it. Early on, a clone that compiles is better than an hour of frustration. But I'd make students write a comment next to each one saying why it's there, and revisit them a few weeks later. Most of mine disappeared once I understood borrowing.

The other common ones: `.unwrap()` everywhere (fine in exercises, but say so out loud), returning a reference to a local variable, and trying to write Java-style class hierarchies with traits.

# Exercises I Would Give

Small, specific, and each one aimed at one idea:

1. Write `first_word(s: &str) -> &str`. Then try to change the string while holding the result.
2. Count word frequencies with a `HashMap`, then print the top 3 using iterators only, no index loops.
3. Model a vending machine with an enum and `match`. Then add a new state and let the compiler find every place to update.
4. Parse a config line like `port=8080` into a struct, returning `Result` with your own error enum.
5. Solve three easy graph problems (BFS, DFS, Dijkstra) in Rust. It's the fastest way to learn `Vec<Vec<usize>>`, `VecDeque` and `BinaryHeap`.
6. Build a tiny CLI tool end to end, with tests.
7. Final project: something they actually want to use. For me that was AxumPress.

That last one matters most. My mentor's challenge, "Build your own blog site so that you can write blogs in it", taught me more than any exercise, because I cared about the result.

# What I Took Away

- Teach ownership together with strings, and teach it as contracts in function signatures.
- Delay lifetime annotations until students have hit a lifetime error themselves.
- Predictable mistakes are a teaching signal; plan for them.
- Allow `clone()` early, but make students justify it.
- One project students care about beats a hundred exercises.

In **Part 48**, I look at how I read big, real Rust codebases like ripgrep, Tokio and Axum without getting lost.
