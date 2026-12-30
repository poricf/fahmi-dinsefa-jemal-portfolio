---
title: Learning Rust: Part 24 - Building AxumPress (4): A Preview Server with Axum
summary: AxumPress could generate HTML, but I couldn't see it properly. So I wrote a tiny Axum server, and finally used the Tokio I learned in Part 20.
tags: Rust, Axum, Tokio
---

Last week Askama turned my `Vec<Post>` into real HTML files inside `output/`. I was proud of it, so I did the obvious thing: I double-clicked `output/index.html`.

The homepage opened. I clicked a post. Nothing, just a "file not found" page from the browser.

The reason is simple once you see it. My templates use absolute links like `/blog/my-post.html`. When a browser opens a file straight from disk, `/` means the root of my hard drive, not the root of my site. A static site needs to be served by a web server, even on my own laptop.

So AxumPress needed a second job: build the site, then serve it. This is the week the project earned the "Axum" in its name.

# The Smallest Server That Works

I didn't need routes, handlers or JSON. I needed "take this folder and serve whatever file the browser asks for". That already exists: `ServeDir` from the `tower-http` crate.

```toml
[dependencies]
axum = "0.7"
tokio = { version = "1.0", features = ["full"] }
tower-http = { version = "0.5", features = ["fs"] }
```

The `fs` feature matters. Without it, `tower_http::services::ServeDir` simply doesn't exist, and the compiler just says it can't find the item. The fix is in the crate's docs, not in your code.

Here is `server.rs`, trimmed a little from the real file:

```rust
use axum::{Router, routing::get_service};
use std::io;
use std::net::SocketAddr;
use tower_http::services::ServeDir;

pub async fn serve_web(directory_to_serve: &str, port_number: u16) -> io::Result<()> {
    if !std::path::Path::new(directory_to_serve).exists() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("Directory '{}' does not exist", directory_to_serve),
        ));
    }

    let static_file_service = get_service(ServeDir::new(directory_to_serve));
    let app_router = Router::new().nest_service("/", static_file_service);

    let server_address = SocketAddr::from(([127, 0, 0, 1], port_number));
    println!(
        "Server started. The '{}' folder is being served at http://{}",
        directory_to_serve, server_address
    );

    let tcp_listener = tokio::net::TcpListener::bind(server_address).await.map_err(|error| {
        io::Error::new(
            io::ErrorKind::Other,
            format!("Failed to bind to address: {}", error),
        )
    })?;

    axum::serve(tcp_listener, app_router)
        .await
        .map_err(|error| io::Error::new(io::ErrorKind::Other, format!("Server error: {}", error)))?;

    Ok(())
}
```

Reading it top to bottom:

1. Check the folder exists, and return a proper `NotFound` error if it doesn't.
2. Wrap `ServeDir` as a service and mount it at `/` with `nest_service`.
3. Build the address `127.0.0.1:<port>`.
4. Bind a Tokio `TcpListener` to it.
5. Hand the listener and the router to `axum::serve` and wait forever.

# Router, Services and Why It Clicked

In Axum, a `Router` maps paths to things that handle requests. Normally those things are your own async functions. But a router can also hold any **service**, which is the Tower word for "something that takes a request and returns a response, asynchronously".

`ServeDir` is a service. So `nest_service("/", ...)` says "every request under `/` goes to the folder". Ask for `/blog/learning-rust.html` and it looks for `output/blog/learning-rust.html`. Ask for `/blog/` and it serves `output/blog/index.html`.

This is where Part 7 paid off. Axum is mostly traits. Once I understood that a service is just a type that implements a trait, the docs stopped looking like a wall of generics.

# The Address Is Just a Value

That `SocketAddr::from(([127, 0, 0, 1], port_number))` line looked strange to me at first. In Go I would write a string like `"127.0.0.1:3000"`. In Rust the address is a real type, built from an array of four bytes and a port, through the `From` trait:

```rust
use std::net::SocketAddr;

fn main() {
    let port: u16 = 3000;
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    println!("http://{addr}");
    println!("is loopback? {}", addr.ip().is_loopback());
}
```

This prints `http://127.0.0.1:3000` and then `is loopback? true`. A typo like `127.0.0.256` can't even be written here, because `256` doesn't fit in a `u8`. The compiler rejects it.

# Wiring It Into main

The server is async, so `main` needs a runtime. That's the `#[tokio::main]` from Part 20, and it's the whole reason I spent two weeks on async before starting this project.

```rust
mod config;
mod generator;
mod markdown;
mod server;
mod cli;
mod models;

use clap::Parser;
use cli::{Cli, Commands, init_site, build_and_serve};

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let cli = Cli::parse();

    match cli.command {
        Commands::Init => init_site()?,
        Commands::Serve => build_and_serve().await?,
    }

    Ok(())
}
```

And in `cli.rs`, the `serve` command is two lines:

```rust
pub async fn build_and_serve() -> io::Result<()> {
    build_site()?;
    serve_web("output", 3000).await
}
```

I like how honest this is. `init_site` is a normal function, so it's called normally. `build_and_serve` is async, so it needs `.await`. The `match` on `Commands` from Part 22 is exhaustive: if I add a third command and forget to handle it here, the program doesn't compile.

# One Error Type for Everything

You might notice all those `map_err` calls. I decided early that every function in AxumPress returns `io::Result<()>`. Reading files gives `io::Error` for free. But binding a socket and running the server give other errors, so I convert them by hand:

```rust
use std::io;

fn parse_port(raw: &str) -> io::Result<u16> {
    raw.trim().parse::<u16>().map_err(|error| {
        io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("'{}' is not a valid port: {}", raw, error),
        )
    })
}

fn main() {
    println!("{:?}", parse_port("3000").ok());
    match parse_port("99999") {
        Ok(port) => println!("port {port}"),
        Err(e) => println!("error: {e}"),
    }
}
```

This prints `Some(3000)` and then `error: '99999' is not a valid port: number too large to fit in target type`.

It works, and the `?` operator from Part 4 keeps everything flowing up to `main`. But I'll be honest: writing `io::Error::new(io::ErrorKind::Other, ...)` five times felt wrong even while I was doing it. I had `anyhow` sitting in my `Cargo.toml` and didn't use it. I come back to this in a few weeks.

# What I Took Away

- A static site still needs a server for local preview, because absolute links don't work from `file://`.
- **ServeDir** from `tower-http` (with the `fs` feature) is a whole static file server in one line.
- In Axum, a **service** is just a trait implementation. Routers can hold your handlers or any service.
- **#[tokio::main]** plus `axum::serve` plus a `TcpListener` is all the async I needed here.
- Forcing every error into `io::Error` works, but the `map_err` noise is a smell.

In **Part 25**, I leave Rust for a bit and make the site look good: themes with CSS variables, and a little JavaScript for filtering, sorting and pagination.
