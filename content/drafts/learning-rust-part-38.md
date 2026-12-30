---
title: Learning Rust: Part 38 - Competitive Programming in Rust
summary: I went back to my competitive programming roots and solved problems in Rust: fast input, buffered output, overflow, heaps, BTreeMap and a Dijkstra.
tags: Rust, Competitive Programming, Algorithms
---
Last week was all about measuring speed. This week I wanted to use that speed somewhere I actually care about it: competitive programming.

Before Rust, CP was most of my programming life. I was an ACPC finalist, top 5 in Ethiopia, and I taught DSA to students at A2SV for two years. My contest language was C++, and my teaching language was mostly Python. So the question for this week was simple: can Rust replace C++ for me in a contest?

# The First Problem: Reading Input

In C++ you write `cin >> n` and move on. In Rust, reading a number from stdin with `read_line` for every value is slow and verbose. The trick everyone uses is to read the **whole input at once** and split it:

```rust
use std::io::{self, BufWriter, Read, Write};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut it = input.split_ascii_whitespace();
    let mut next = || it.next().unwrap().parse::<i64>().unwrap();

    let n = next() as usize;
    let mut sum: i64 = 0;
    for _ in 0..n {
        sum += next();
    }

    let out = io::stdout();
    let mut out = BufWriter::new(out.lock());
    writeln!(out, "{sum}").unwrap();
}
```

With input `3 4 5 6` it prints `15`. Two things matter here:

- **read_to_string + split_ascii_whitespace**: one system call for the input, then cheap slicing. No allocation per token.
- **BufWriter**: `println!` locks stdout and can flush on every line. When a problem prints 200,000 lines, that alone can cost you the time limit. `BufWriter` collects everything and writes it in big chunks.

This is the Rust version of `ios::sync_with_stdio(false)`, the line every C++ competitor types without thinking.

# Overflow Is a Real Bug Now

In C++, `int` overflow is undefined behaviour and silently gives you garbage. I've lost contest points to it. Rust handles it differently: in debug builds, overflow **panics**. In release builds it wraps. And you can say exactly what you want:

```rust
fn main() {
    let a: i32 = 2_000_000_000;
    let b: i32 = 2_000_000_000;

    // let c = a + b; // panics in debug: attempt to add with overflow

    println!("{:?}", a.checked_add(b)); // None
    println!("{}", a.wrapping_add(b)); // wraps around
    println!("{}", a as i64 + b as i64); // what I actually wanted

    let m: i64 = 1_000_000_007;
    let x: i64 = 999_999_999;
    println!("{}", x * x % m); // fits in i64, so this is safe
}
```

The second line prints `-294967296`, the third prints `4000000000`, and the last prints `64`.

My habit now: everything that can grow is `i64` or `u64`, and indexes are `usize`. Rust doesn't convert between integer types for you, so you write `as usize` and `as i64` a lot. At first that felt like noise. Then I realised every `as` is a place where I'm forced to think about the range, which is exactly where CP bugs hide.

# The Standard Library Toolbox

What I needed from C++'s STL was all there, with different names:

```rust
use std::cmp::Reverse;
use std::collections::{BTreeMap, BinaryHeap};

fn main() {
    // BinaryHeap is a max-heap
    let mut heap = BinaryHeap::new();
    for x in [5, 1, 8, 3] {
        heap.push(x);
    }
    println!("{:?}", heap.pop()); // Some(8)

    // Reverse turns it into a min-heap
    let mut min_heap = BinaryHeap::new();
    for x in [5, 1, 8, 3] {
        min_heap.push(Reverse(x));
    }
    println!("{:?}", min_heap.pop()); // Some(Reverse(1))

    // BTreeMap keeps keys sorted, like std::map in C++
    let mut seen = BTreeMap::new();
    for x in [10, 3, 7, 3, 10, 10] {
        *seen.entry(x).or_insert(0) += 1;
    }
    println!("{:?}", seen); // {3: 2, 7: 1, 10: 3}

    // first key >= 5, like lower_bound
    println!("{:?}", seen.range(5..).next()); // Some((7, 1))

    let mut v = vec![4, 2, 9, 1];
    v.sort_unstable();
    v.sort_unstable_by_key(|&x| Reverse(x));
    println!("{:?}", v); // [9, 4, 2, 1]
}
```

- **BinaryHeap** is `priority_queue`. Wrapping values in `Reverse` flips the order. That's nicer than C++'s `greater<>` template argument.
- **BTreeMap** is `std::map`, and `range(5..)` covers `lower_bound`.
- **sort_unstable** is `std::sort`. Plain `sort` is stable (like `stable_sort`), and slower when you don't need stability.

# Dijkstra in Rust

Shortest paths is the problem I taught most at A2SV, so it was my real test. The input is `n m`, then `m` undirected edges `u v w`. Print the distance from node 1 to every node, or `-1` if unreachable.

```rust
use std::cmp::Reverse;
use std::collections::BinaryHeap;
use std::io::{self, BufWriter, Read, Write};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut it = input
        .split_ascii_whitespace()
        .map(|x| x.parse::<usize>().unwrap());

    let n = it.next().unwrap();
    let m = it.next().unwrap();

    let mut adj: Vec<Vec<(usize, u64)>> = vec![Vec::new(); n + 1];
    for _ in 0..m {
        let u = it.next().unwrap();
        let v = it.next().unwrap();
        let w = it.next().unwrap() as u64;
        adj[u].push((v, w));
        adj[v].push((u, w));
    }

    let mut dist = vec![u64::MAX; n + 1];
    let mut heap = BinaryHeap::new();
    dist[1] = 0;
    heap.push(Reverse((0u64, 1usize)));

    while let Some(Reverse((d, u))) = heap.pop() {
        if d > dist[u] {
            continue; // stale entry
        }
        for &(v, w) in &adj[u] {
            let nd = d + w;
            if nd < dist[v] {
                dist[v] = nd;
                heap.push(Reverse((nd, v)));
            }
        }
    }

    let mut out = BufWriter::new(io::stdout().lock());
    for &d in &dist[1..] {
        if d == u64::MAX {
            write!(out, "-1 ").unwrap();
        } else {
            write!(out, "{d} ").unwrap();
        }
    }
    writeln!(out).unwrap();
}
```

I ran it on a small graph:

```text
5 6
1 2 4
1 3 1
3 2 2
2 4 5
3 4 8
4 5 3
```

and got:

```text
0 3 1 8 11
```

Node 2 goes through node 3 (1 + 2 = 3) instead of the direct edge of 4. Correct.

Tuples compare lexicographically, so `Reverse((distance, node))` gives the same "smallest distance first" behaviour as `pair<long long, int>` with `greater<>`. And `while let` with a pattern that unwraps both the `Option` and the `Reverse` in one line is something I now miss in C++.

# Would I Use It in a Contest?

Honestly, for a 5-hour ICPC-style contest, C++ is still faster for me to type. Rust has more ceremony around input, and sometimes the borrow checker makes you restructure a graph algorithm you've written a hundred times.

But two things surprised me. First, the overflow panic in debug mode turns the kind of bug C++ hides into a crash you can't miss when you test locally. Second, an out-of-bounds index gives a clear panic with a line number instead of a mysterious wrong answer. For practice, that feedback is worth the extra typing.

# What I Took Away

- Read all input with `read_to_string`, split with `split_ascii_whitespace`, and write with `BufWriter`.
- Integer types never convert silently. Every `as` is a place to think about range.
- Debug builds panic on overflow. `checked_`, `wrapping_` and `saturating_` say what you mean.
- `BinaryHeap` + `Reverse`, `BTreeMap` and `sort_unstable` cover most of what I used from the STL.
- Rust is a good practice language for CP, even if C++ is still my contest language.

In **Part 39**, my projects are getting bigger, so I learn to split them properly: **workspaces, features and publishing a crate**.
