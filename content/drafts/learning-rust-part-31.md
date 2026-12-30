---
title: Learning Rust: Part 31 - Middleware with Tower, and Logging with tracing
summary: My API worked but I couldn't see what it was doing. This week: Tower layers, TraceLayer, timeouts, my own middleware, and structured logs with tracing.
tags: Rust, Axum, Tracing
---

Last week my little JSON API started talking to Postgres. It worked, but when something went wrong I had no idea **which** request failed or how long anything took. My debugging tool was still `println!`, the same habit I called out in my own AxumPress review in Part 27.

So this week was about two things that real servers need: **middleware** and **logging**.

# Tower: Everything Is a Service

Axum doesn't do middleware itself. It sits on top of **Tower**, a library built around one trait. Simplified, it looks like this:

```rust
use std::future::Future;
use std::task::{Context, Poll};

pub trait Service<Request> {
    type Response;
    type Error;
    type Future: Future<Output = Result<Self::Response, Self::Error>>;

    fn poll_ready(&mut self, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>>;
    fn call(&mut self, req: Request) -> Self::Future;
}
```

A service takes a request and returns a future of a response. Your router is a service. A handler is (eventually) a service. And a **layer** is something that wraps a service and gives you back a new service.

That was the "aha" for me. Middleware isn't a special feature. It's just one service wrapped around another, like an onion. In Python I'd write a decorator around a function. Here it's the same idea, but at the type level.

# Layers I Didn't Have to Write

The `tower-http` crate has ready-made layers. These are the dependencies for this week:

```toml
[dependencies]
axum = "0.7"
tokio = { version = "1", features = ["full"] }
tower = "0.5"
tower-http = { version = "0.5", features = ["trace", "timeout"] }
tracing = "0.1"
tracing-subscriber = { version = "0.3", features = ["env-filter"] }
```

`TraceLayer` logs every request and response. `TimeoutLayer` gives up on a request that takes too long, so one slow query can't hang a connection forever.

```rust
use std::time::Duration;

use axum::{routing::get, Router};
use tower::ServiceBuilder;
use tower_http::{timeout::TimeoutLayer, trace::TraceLayer};

fn app() -> Router {
    Router::new()
        .route("/health", get(|| async { "ok" }))
        .layer(
            ServiceBuilder::new()
                .layer(TraceLayer::new_for_http())
                .layer(TimeoutLayer::new(Duration::from_secs(10))),
        )
}
```

## Order Matters

This one confused me for an evening. If you chain `.layer()` calls directly on a `Router`, the **last** one you add is the **outermost**, so it sees the request first. With `ServiceBuilder` it reads top to bottom: the first layer is the outermost.

I now use `ServiceBuilder` every time, because I want to read the onion from the outside in.

# Writing My Own Middleware

For simple cases, Axum has `middleware::from_fn`. You write a normal async function that takes the request and a `Next`, and you decide what happens before and after.

Mine times each request:

```rust
use std::time::Instant;

use axum::{extract::Request, middleware::Next, response::Response};
use tracing::info;

async fn timing(req: Request, next: Next) -> Response {
    let method = req.method().clone();
    let path = req.uri().path().to_owned();
    let start = Instant::now();

    let res = next.run(req).await;

    info!(
        %method,
        %path,
        status = res.status().as_u16(),
        elapsed_ms = start.elapsed().as_millis() as u64,
        "request finished"
    );
    res
}
```

Then I add `.layer(middleware::from_fn(timing))` to the `ServiceBuilder`. Notice that I copy the method and path **before** calling `next.run(req)`. The request is moved into `run`, so after that line I can't touch it. Part 2's ownership rules again, showing up in a web server.

# tracing: Logs With Structure

`println!` gives you a line of text. `tracing` gives you **events** with fields, and **spans** that say what you were in the middle of.

First you install a subscriber, the thing that actually prints:

```rust
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("info,tower_http=debug")),
        )
        .init();

    let listener = tokio::net::TcpListener::bind("127.0.0.1:3000").await.unwrap();
    tracing::info!("listening on {}", listener.local_addr().unwrap());
    axum::serve(listener, app()).await.unwrap();
}
```

`EnvFilter` reads the `RUST_LOG` environment variable, so `RUST_LOG=debug cargo run` turns on more output without changing code.

In the event macros, `%method` records a field using `Display` and `?value` uses `Debug`. Plain `status = ...` records the value directly.

## Spans with #[instrument]

The nicest part is `#[instrument]`. Put it on a handler and every log inside it is tagged with the function name and its arguments:

```rust
use axum::extract::{Path, State};
use tracing::{instrument, warn};

#[instrument(skip(state))]
async fn get_note(State(state): State<AppState>, Path(id): Path<usize>) -> String {
    match state.notes.get(id) {
        Some(n) => n.clone(),
        None => {
            warn!(id, "note not found");
            String::from("not found")
        }
    }
}
```

I `skip` the state because I don't want to log the whole thing (and it doesn't implement `Debug` anyway). When I asked for a note that didn't exist, the warning came out like this (trimmed):

```text
WARN request{method=GET uri=/notes/5 version=HTTP/1.1}:get_note{id=5}: note not found id=5
INFO request{method=GET uri=/notes/5 version=HTTP/1.1}: request finished method=GET path=/notes/5 status=200 elapsed_ms=0
```

The `request{...}` span comes from `TraceLayer`, and `get_note{id=5}` comes from `#[instrument]`. I didn't pass any of that context around by hand. Spans nest, and the subscriber prints the whole chain.

One warning I picked up from the docs: don't hold a `span.enter()` guard across an `.await`. In async code, use `#[instrument]` or `.instrument(span)` on the future instead.

# What I Took Away

- **Tower** is built on one `Service` trait, and middleware is just a service wrapping another service.
- **tower-http** gives you `TraceLayer` and `TimeoutLayer` for free.
- Layer order matters: `ServiceBuilder` reads outside-in, top to bottom.
- `middleware::from_fn` is the easy way to write your own middleware.
- **tracing** gives structured events and nested spans; `#[instrument]` adds context automatically.
- `RUST_LOG` with `EnvFilter` controls the noise without touching code.

In **Part 32**, I finally learn how the `!` things work, and write my first macros with `macro_rules!`.
