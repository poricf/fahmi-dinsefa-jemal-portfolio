---
title: Learning Rust: Part 12 - Box and Recursive Types
summary: A linked list that wouldn't compile led me to Box, the simplest smart pointer. Then a binary search tree, Deref, and Drop, which is RAII from C++ done right.
tags: Rust, Smart Pointers, Memory
---

After building the grep tool in Part 11, I wanted to go back to data structures. I taught DSA at A2SV for two years, so my first instinct in any new language is to write a linked list and a binary search tree.

In Python that takes five minutes. In Rust, the linked list didn't even compile.

# A Type With Infinite Size

Here's the classic functional-style list: either a value followed by the rest of the list, or the end.

```rust
// ERROR: this whole definition is rejected (see below)
// enum List {
//     Cons(i32, List),
//     Nil,
// }
```

```text
error[E0072]: recursive type `List` has infinite size
 --> src/main.rs:1:1
  |
1 | enum List {
  | ^^^^^^^^^
2 |     Cons(i32, List),
  |               ---- recursive without indirection
  |
help: insert some indirection (e.g., a `Box`, `Rc`, or `&`) to break the cycle
```

It makes sense once you think like the compiler. Rust needs to know the size of every type at compile time, so it can put values on the stack. How big is a `List`? An `i32` plus a `List`, which is an `i32` plus a `List`, which is... forever.

In C I would have written `struct node *next`. A pointer has a fixed size no matter what it points at. Python and Java hide this from you because every object is already behind a reference. Rust makes it explicit, and the tool for it is `Box`.

# Box: A Pointer You Own

`Box<T>` puts a `T` on the heap and keeps a pointer to it on the stack. The box **owns** the value, and when the box goes out of scope, the heap memory is freed. No `malloc`, no `free`, no `delete`.

```rust
#[derive(Debug)]
enum List {
    Cons(i32, Box<List>),
    Nil,
}

use List::{Cons, Nil};

fn sum(list: &List) -> i32 {
    match list {
        Cons(value, rest) => value + sum(rest),
        Nil => 0,
    }
}

fn main() {
    let list = Cons(1, Box::new(Cons(2, Box::new(Cons(3, Box::new(Nil))))));
    println!("{:?}", list);
    println!("sum = {}", sum(&list)); // 6
}
```

Now `List` has a known size: an `i32` plus one pointer. The `Box::new(...)` nesting is ugly, but the important part is that it compiles, and there is no way to leak or double-free this list.

Notice `sum(rest)`: `rest` is a `&Box<List>`, and I passed it where a `&List` was expected. That works because of `Deref`, which I'll get to below.

# A Binary Search Tree

The list was a warm-up. The structure I've drawn on whiteboards for students more times than I can count is the BST. In Rust, a child is "maybe a node", so it's `Option<Box<Node>>`:

```rust
#[derive(Debug)]
struct Node {
    value: i32,
    left: Option<Box<Node>>,
    right: Option<Box<Node>>,
}

#[derive(Debug, Default)]
struct Tree {
    root: Option<Box<Node>>,
}

impl Tree {
    fn insert(&mut self, value: i32) {
        let mut slot = &mut self.root;
        while let Some(node) = slot {
            slot = if value < node.value {
                &mut node.left
            } else {
                &mut node.right
            };
        }
        *slot = Some(Box::new(Node { value, left: None, right: None }));
    }

    fn contains(&self, value: i32) -> bool {
        let mut current = &self.root;
        while let Some(node) = current {
            if value == node.value {
                return true;
            }
            current = if value < node.value { &node.left } else { &node.right };
        }
        false
    }

    fn in_order(&self) -> Vec<i32> {
        fn walk(node: &Option<Box<Node>>, out: &mut Vec<i32>) {
            if let Some(n) = node {
                walk(&n.left, out);
                out.push(n.value);
                walk(&n.right, out);
            }
        }
        let mut out = Vec::new();
        walk(&self.root, &mut out);
        out
    }
}

fn main() {
    let mut tree = Tree::default();
    for v in [50, 30, 70, 20, 40, 60, 80] {
        tree.insert(v);
    }
    println!("{:?}", tree.in_order()); // [20, 30, 40, 50, 60, 70, 80]
    println!("{}", tree.contains(60));  // true
    println!("{}", tree.contains(65));  // false
}
```

The `insert` took me the longest. My first version was recursive and fine. Then I wanted an iterative one, like I'd write in C++, and the trick is `slot`: a `&mut Option<Box<Node>>` that walks down the tree until it finds an empty spot, then writes into it. In C++ I would use a pointer-to-pointer for the same job. Here the borrow checker checks that I never hold two mutable paths into the tree at once.

The `fn walk` inside `in_order` is a nested helper function. I didn't know Rust allowed that until this week.

# Deref: Why a Box Acts Like Its Contents

You can call methods on a `Box<String>` as if it were a `String`, and pass `&Box<List>` where `&List` is expected. That's because `Box` implements the `Deref` trait. I wrote my own (useless) box to see how it works:

```rust
use std::ops::Deref;

struct MyBox<T>(T);

impl<T> Deref for MyBox<T> {
    type Target = T;

    fn deref(&self) -> &T {
        &self.0
    }
}

fn greet(name: &str) {
    println!("Hello, {name}!");
}

fn main() {
    let x = MyBox(5);
    assert_eq!(5, *x); // *x is really *(x.deref())

    let name = MyBox(String::from("Fahmi"));
    greet(&name); // &MyBox<String> -> &String -> &str
}
```

That last line is **deref coercion**. The compiler sees `&MyBox<String>`, wants `&str`, and calls `deref` as many times as needed: first to `&String`, then (because `String` also implements `Deref<Target = str>`) to `&str`. It all happens at compile time, so it costs nothing at runtime.

It also explained something from Part 5: why passing `&String` to a function that takes `&str` "just works".

# Drop: Cleanup You Can't Forget

The other half of a smart pointer is cleanup. The `Drop` trait runs code when a value goes out of scope:

```rust
struct Noisy(&'static str);

impl Drop for Noisy {
    fn drop(&mut self) {
        println!("dropping {}", self.0);
    }
}

fn main() {
    let _a = Noisy("a");
    let b = Noisy("b");
    let _c = Noisy("c");

    drop(b); // drop early with std::mem::drop
    println!("end of main");
}
```

```text
dropping b
end of main
dropping c
dropping a
```

Values are dropped in reverse order of creation, and you can't call `b.drop()` yourself (the compiler forbids it, so nothing gets freed twice). If you want it gone early, you call `drop(b)`, which simply takes ownership and lets it go out of scope.

This is RAII, the same idea as C++ destructors. The difference is that in C++, I could still use an object after moving from it, or keep a raw pointer to something already destroyed. In Rust, after `drop(b)`, using `b` is a compile error. It's the same move rule from Part 2.

`Box` uses `Drop` to free its heap memory. Later, `File` uses it to close files and `MutexGuard` uses it to unlock mutexes. One mechanism, used everywhere.

# What I Took Away

- Recursive types need **indirection**, because every type must have a known size.
- **Box<T>** is a heap pointer that owns its value and frees it when dropped.
- Trees are `Option<Box<Node>>`, and an iterative insert works with a `&mut` "slot".
- **Deref** makes smart pointers act like references, and deref coercion chains it for you.
- **Drop** is RAII with the use-after-free part removed.

In **Part 13**, I hit the limit of `Box`, which has exactly one owner, and learn how Rust handles shared ownership: **Rc, RefCell and interior mutability**.
