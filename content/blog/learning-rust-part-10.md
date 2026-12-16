---
title: Learning Rust: Part 10 - Closures & Iterators
summary: The week Rust started feeling like Python: closures, lazy iterator chains, and why they compile to a plain loop.
tags: Rust, Closures, Iterators
---

After lifetimes, I needed something that felt good. This week was closures and iterators, and it was the first time Rust felt **expressive** to me, almost like writing Python, but with C++ speed.

# Closures: Functions That Remember

A closure is an anonymous function that can capture variables from around it.

```rust
fn main() {
    let tax_rate = 0.15;
    let with_tax = |price: f64| price * (1.0 + tax_rate);

    println!("{:.2}", with_tax(100.0)); // 115.00
}
```

`|price: f64|` is the parameter list. The closure **captures** `tax_rate` from the surrounding scope. Python lambdas and JS arrow functions do the same thing, so this part felt familiar.

# But This Is Rust, So: Ownership

How a closure captures a variable matters. Rust picks the least powerful option that works, and the three options map to three traits:

- **Fn**: borrows immutably. Can be called many times.
- **FnMut**: borrows mutably. Can be called many times, and changes its environment.
- **FnOnce**: takes ownership. Can be called only once.

```rust
fn main() {
    // Fn: only reads
    let name = String::from("Fahmi");
    let greet = || println!("Hi, {name}");
    greet();
    greet();

    // FnMut: changes captured state
    let mut count = 0;
    let mut tick = || count += 1;
    tick();
    tick();
    println!("count = {count}");

    // FnOnce: moves the value out
    let data = vec![1, 2, 3];
    let consume = move || data;
    let got = consume();
    // consume(); // ERROR: closure already moved `data`
    println!("{:?}", got);
}
```

The `move` keyword forces a closure to take ownership of what it captures. That becomes essential later in the series, when closures get sent to other threads.

# Iterators: Lazy by Design

Iterators in Rust are **lazy**: nothing happens until you consume them.

```rust
fn main() {
    let v = vec![1, 2, 3, 4, 5, 6];

    let evens_squared: Vec<i32> = v
        .iter()
        .filter(|&&x| x % 2 == 0)
        .map(|&x| x * x)
        .collect();

    println!("{:?}", evens_squared); // [4, 16, 36]
}
```

`.filter` and `.map` don't do any work by themselves. They build a pipeline. `.collect()` runs it and gathers the results into a `Vec`.

(The `|&&x|` pattern looked like line noise to me at first. `iter()` yields `&i32`, and `filter` passes a reference to that, so you get `&&i32`. Destructuring with `&&x` gives you a plain `i32`.)

# iter, iter_mut, into_iter

Ownership shows up again here, with three ways to iterate:

```rust
fn main() {
    let mut names = vec![String::from("ada"), String::from("linus")];

    for n in names.iter() {          // &String: just look
        println!("{n}");
    }

    for n in names.iter_mut() {      // &mut String: change in place
        n.push('!');
    }

    for n in names.into_iter() {     // String: take ownership
        println!("{n}");
    }
    // names is gone now: it was moved into the loop
}
```

Once I saw these as "borrow", "borrow mutably" and "take ownership", they mapped straight onto Part 2.

# Zero-Cost, Again

I assumed all this chaining would be slower than a hand-written loop. It isn't. The compiler fuses the chain into a single loop, and the Rust Book shows benchmarks where iterator code is as fast as the manual version, sometimes faster, because bounds checks can be removed.

Here's an example from my competitive programming habits: the sum of squares of the odd numbers up to n.

```rust
fn main() {
    let n: u64 = 1_000;
    let total: u64 = (1..=n).filter(|x| x % 2 == 1).map(|x| x * x).sum();
    println!("{total}");
}
```

One line, readable, and it compiles down to a tight loop.

# Some Adapters I Use Constantly

```rust
fn main() {
    let words = vec!["rust", "is", "fast", "and", "safe"];

    // enumerate: index + value
    for (i, w) in words.iter().enumerate() {
        println!("{i}: {w}");
    }

    // zip: walk two iterators together
    let lens: Vec<usize> = words.iter().map(|w| w.len()).collect();
    for (w, l) in words.iter().zip(lens.iter()) {
        println!("{w} has {l} letters");
    }

    // any / all / find / position
    println!("{}", words.iter().any(|w| w.len() > 3));
    println!("{:?}", words.iter().position(|&w| w == "fast"));

    // fold: the general-purpose reducer
    let sentence = words.iter().fold(String::new(), |acc, w| {
        if acc.is_empty() { w.to_string() } else { acc + " " + w }
    });
    println!("{sentence}");
}
```

# What I Took Away

- **Closures** capture their environment, and **Fn / FnMut / FnOnce** describe how.
- **move** makes a closure take ownership of what it captures.
- **Iterators** are lazy chains that only run when consumed (`collect`, `sum`, `for`, ...).
- **iter / iter_mut / into_iter** are ownership rules again.
- Iterator chains compile down to loops as fast as the hand-written ones.

In **Part 11**, I stop doing small exercises and put everything so far together in my first real program: a little command-line search tool.
