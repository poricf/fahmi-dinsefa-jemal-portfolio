---
title: Learning Rust: Part 13 - Rc, RefCell and Interior Mutability
summary: Box has one owner. Graphs and trees with parent links need more. Rc for shared ownership, RefCell for borrow checks at runtime, Weak for cycles, and when to skip all of it.
tags: Rust, Smart Pointers, Ownership
---

Last week `Box` gave me lists and trees. Each node had exactly one owner, its parent, and that fit the ownership rules from Part 2 perfectly.

Then I tried a graph. In a graph, two nodes can point at the same neighbour. Who owns the neighbour? With `Box`, nobody can share. This week I learned the tools Rust gives you for that, and also why experienced people tell you to use them less than you'd think.

# Rc: Counting Owners

`Rc<T>` stands for "reference counted". It puts a value on the heap and keeps a count of how many `Rc` handles point to it. Cloning an `Rc` doesn't copy the value. It just adds one to the count. When the last handle is dropped, the value is freed.

```rust
use std::rc::Rc;

fn main() {
    let shared = Rc::new(String::from("I am shared"));
    println!("count = {}", Rc::strong_count(&shared)); // 1

    let a = Rc::clone(&shared);
    {
        let b = Rc::clone(&shared);
        println!("count = {}", Rc::strong_count(&shared)); // 3
        println!("{b}");
    }
    println!("count = {}", Rc::strong_count(&shared)); // 2
    println!("{a}");
}
```

People write `Rc::clone(&x)` instead of `x.clone()` on purpose: when you read the code, it's obvious that this is a cheap count bump, not a deep copy.

If that sounds like Python, it is. CPython manages memory with reference counting too. The difference is that Rust makes you opt in, one value at a time, instead of doing it for everything.

There's one catch. `Rc` only gives you **shared** references, so the value inside is read-only. Shared and mutable at the same time is exactly what the borrow checker forbids.

# RefCell: Borrow Rules at Runtime

`RefCell<T>` is the escape hatch. It lets you mutate something through a shared reference, which is called **interior mutability**. It doesn't remove the borrowing rules. It moves the check from compile time to runtime:

- `.borrow()` gives a read guard. Many can exist at once.
- `.borrow_mut()` gives a write guard. Only one, and no readers at the same time.

```rust
use std::cell::RefCell;

fn main() {
    let log = RefCell::new(Vec::new());

    // `log` is not `mut`, but we can still push into it
    log.borrow_mut().push("started");
    log.borrow_mut().push("loaded config");

    println!("{:?}", log.borrow()); // ["started", "loaded config"]
}
```

And if you break the rules, the program doesn't fail to compile. It panics:

```rust
use std::cell::RefCell;

fn main() {
    let cell = RefCell::new(vec![1, 2, 3]);
    let reader = cell.borrow();
    // cell.borrow_mut().push(4); // ERROR at runtime: panics, the RefCell is already borrowed
    println!("{:?}", reader);
}
```

That's the trade. With normal references, the compiler catches it. With `RefCell`, I catch it when it crashes. After twelve weeks of the compiler protecting me, losing that felt uncomfortable, and I think that discomfort is the right reaction.

# Rc<RefCell<T>>: Shared and Mutable

Put the two together and you get a value with many owners that any of them can change. This is the combination that finally let me build my graph:

```rust
use std::cell::RefCell;
use std::rc::Rc;

#[derive(Debug)]
struct Node {
    name: String,
    neighbours: Vec<Rc<RefCell<Node>>>,
}

fn node(name: &str) -> Rc<RefCell<Node>> {
    Rc::new(RefCell::new(Node { name: name.to_string(), neighbours: vec![] }))
}

fn main() {
    let addis = node("Addis Ababa");
    let adama = node("Adama");
    let hawassa = node("Hawassa");

    // Both Addis and Adama point to Hawassa
    addis.borrow_mut().neighbours.push(Rc::clone(&adama));
    addis.borrow_mut().neighbours.push(Rc::clone(&hawassa));
    adama.borrow_mut().neighbours.push(Rc::clone(&hawassa));

    for n in &addis.borrow().neighbours {
        println!("Addis -> {}", n.borrow().name);
    }
    println!("Hawassa has {} owners", Rc::strong_count(&hawassa)); // 3
}
```

It works, but look at how much noise there is: `Rc::new(RefCell::new(...))`, `borrow_mut()` everywhere. Rust is making the cost of shared mutable state visible in the code. I started to see that as a feature.

# Cycles Leak, So Use Weak

Reference counting has a famous weakness: if A points to B and B points back to A, both counts never reach zero, and the memory is never freed. Rust calls this a memory leak, and it's one of the few that safe Rust allows.

The fix is `Weak<T>`: a pointer that doesn't count as an owner. For a tree where children need to know their parent, the parent owns its children (`Rc`) and each child only weakly points up (`Weak`):

```rust
use std::cell::RefCell;
use std::rc::{Rc, Weak};

#[derive(Debug)]
struct TreeNode {
    value: i32,
    parent: RefCell<Weak<TreeNode>>,
    children: RefCell<Vec<Rc<TreeNode>>>,
}

fn main() {
    let leaf = Rc::new(TreeNode {
        value: 3,
        parent: RefCell::new(Weak::new()),
        children: RefCell::new(vec![]),
    });

    let branch = Rc::new(TreeNode {
        value: 5,
        parent: RefCell::new(Weak::new()),
        children: RefCell::new(vec![Rc::clone(&leaf)]),
    });

    *leaf.parent.borrow_mut() = Rc::downgrade(&branch);

    // upgrade() returns Option<Rc<T>>: the parent might be gone
    match leaf.parent.borrow().upgrade() {
        Some(p) => println!("leaf's parent = {}", p.value),
        None => println!("no parent"),
    }

    println!("branch strong = {}, weak = {}", Rc::strong_count(&branch), Rc::weak_count(&branch));
    println!("branch has {} child(ren)", branch.children.borrow().len());
}
```

```text
leaf's parent = 5
branch strong = 1, weak = 1
branch has 1 child(ren)
```

`upgrade()` returning an `Option` is the part I liked. A weak pointer might point at something already dropped, and the type makes you handle that, just like `Option` replaced null in Part 3.

# When to Avoid All This

After getting it to work, I asked the question I'd ask any student: is this the simplest solution? Usually not.

In competitive programming, I never built graphs out of pointers. I used an adjacency list: a `Vec` of nodes, and edges as indices. That works perfectly in Rust, with no `Rc`, no `RefCell`, and no runtime borrow checks:

```rust
struct Graph {
    names: Vec<String>,
    edges: Vec<Vec<usize>>, // edges[i] = indices of i's neighbours
}

impl Graph {
    fn add_node(&mut self, name: &str) -> usize {
        self.names.push(name.to_string());
        self.edges.push(Vec::new());
        self.names.len() - 1
    }

    fn add_edge(&mut self, from: usize, to: usize) {
        self.edges[from].push(to);
    }
}

fn main() {
    let mut g = Graph { names: vec![], edges: vec![] };
    let addis = g.add_node("Addis Ababa");
    let adama = g.add_node("Adama");
    let hawassa = g.add_node("Hawassa");
    g.add_edge(addis, adama);
    g.add_edge(addis, hawassa);
    g.add_edge(adama, hawassa);

    for &n in &g.edges[addis] {
        println!("Addis -> {}", g.names[n]);
    }
}
```

The graph owns everything, so ownership is simple again. Cycles aren't a problem, because indices don't own anything. People call this the arena or index pattern, and it's what I'll reach for first. `Rc<RefCell<T>>` is for when the sharing is truly the shape of the problem, like UI trees or caches, not a way to make the borrow checker go quiet.

# What I Took Away

- **Rc<T>** gives a value several owners by counting references. It's single-threaded.
- **RefCell<T>** moves borrow checking to runtime. Breaking the rules is a panic, not a compile error.
- **Rc<RefCell<T>>** is shared and mutable, and the noise in the code is the cost made visible.
- Reference cycles leak. **Weak<T>** breaks them, and `upgrade()` returns an `Option`.
- For graphs, a `Vec` plus indices is often simpler and faster.

In **Part 14**, `Rc` stops being enough, because it can't cross threads, and I find out what Rust means by **fearless concurrency**.
