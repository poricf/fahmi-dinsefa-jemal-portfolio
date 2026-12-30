---
title: Learning Rust: Part 29 - Axum Beyond Static Files: A Small JSON API
summary: AxumPress only used Axum to serve a folder. This week I wrote real handlers: routes, Path, Query and Json extractors, shared state, and errors that become proper HTTP responses.
tags: Rust, Axum, Web
---

In AxumPress, Axum does exactly one thing: hand files from `output/` to the browser. That's like buying a car to use the radio.

Most of the backend code I've written is Python, with FastAPI and Django. So this week I wanted to see what writing an actual API in Axum feels like. The exercise: a tiny notes API, all in memory. List notes, get one, create one. No database yet, that's next week.

# The Setup

```toml
[dependencies]
axum = "0.7"
tokio = { version = "1", features = ["full"] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
```

The data types come straight from Part 16. `Serialize` for what goes out, `Deserialize` for what comes in:

```rust
use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize)]
struct Note {
    id: u64,
    title: String,
    body: String,
}

#[derive(Deserialize)]
struct NewNote {
    title: String,
    body: String,
}

#[derive(Deserialize)]
struct ListParams {
    q: Option<String>,
}
```

Notice `NewNote` has no `id`. The client doesn't get to choose it. In FastAPI I'd write two Pydantic models for the same reason, so this felt familiar.

# Routes Look Like a Table

```rust
#[tokio::main]
async fn main() {
    let app = Router::new()
        .route("/notes", get(list_notes).post(create_note))
        .route("/notes/:id", get(get_note))
        .with_state(AppState::default());

    let listener = tokio::net::TcpListener::bind("127.0.0.1:3000").await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
```

One path, several methods: `get(...).post(...)`. The `:id` part is a path parameter. (Axum 0.8 changed this syntax to `{id}`. I'm on 0.7, same as AxumPress.) The bottom half is the same `TcpListener` plus `axum::serve` from Part 24.

# Handlers Are Just Async Functions

This is the part that surprised me. A handler is a normal `async fn`. Its **parameters** say what it needs from the request, and its **return type** says what it sends back. Axum figures out the rest from the types.

```rust
async fn list_notes(
    State(state): State<AppState>,
    Query(params): Query<ListParams>,
) -> Json<Vec<Note>> {
    let notes = state.notes.lock().unwrap();
    let result = notes
        .iter()
        .filter(|n| match &params.q {
            Some(q) => n.title.contains(q.as_str()),
            None => true,
        })
        .cloned()
        .collect();
    Json(result)
}
```

`State(state): State<AppState>` is pattern matching from Part 17 right in the parameter list: it destructures the wrapper and hands me the inside. `Query<ListParams>` parses `?q=rust` from the URL into my struct. If `q` is missing, it's `None`.

These wrappers are called **extractors**. Each one implements a trait that knows how to pull its piece out of the request. If extraction fails, for example `/notes/abc` when the handler wants `Path<u64>`, Axum rejects the request with a 400 before my code even runs. I never write "is this a number?" checks.

One rule bit me: the extractor that reads the **body** (like `Json`) must be the **last** parameter, because the body can only be consumed once. Put it first and you get a long compile error about the handler not implementing `Handler`. That error message is not friendly.

# Shared State With Arc

Every request needs the same list of notes. Part 14 already gave me the tool for "many threads, one value":

```rust
use std::sync::{Arc, Mutex};

#[derive(Clone, Default)]
struct AppState {
    notes: Arc<Mutex<Vec<String>>>,
}

fn main() {
    let a = AppState::default();
    let b = a.clone(); // what Axum does for each request
    b.notes.lock().unwrap().push("hello".to_string());
    println!("{}", a.notes.lock().unwrap().len());
    println!("{}", Arc::strong_count(&a.notes));
}
```

This prints `1` and then `2`. Cloning the state only clones the `Arc`, a pointer and a counter, so every clone sees the same notes. Axum requires state to be `Clone` for exactly this reason. In the API, the field is `Arc<Mutex<Vec<Note>>>`.

A `std::sync::Mutex` is fine here because I never hold the lock across an `.await`. If I did, the compiler would complain that the future isn't `Send`. That's Part 14's `Send` and Part 19's futures meeting in one error message.

# Errors That Become Responses

The other handlers can fail: the note might not exist, or the title might be empty. I want those to become a proper status code with a JSON body, not a panic. The trick is the `IntoResponse` trait:

```rust
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::json;

enum ApiError {
    NotFound(u64),
    BadRequest(&'static str),
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            ApiError::NotFound(id) => (StatusCode::NOT_FOUND, format!("note {id} not found")),
            ApiError::BadRequest(msg) => (StatusCode::BAD_REQUEST, msg.to_string()),
        };
        (status, Json(json!({ "error": message }))).into_response()
    }
}
```

A tuple of `(StatusCode, Json<...>)` already implements `IntoResponse`, so I just build one and convert it. Now handlers can return `Result<_, ApiError>`, and `?` works inside them:

```rust
async fn get_note(
    State(state): State<AppState>,
    Path(id): Path<u64>,
) -> Result<Json<Note>, ApiError> {
    let notes = state.notes.lock().unwrap();
    notes
        .iter()
        .find(|n| n.id == id)
        .cloned()
        .map(Json)
        .ok_or(ApiError::NotFound(id))
}

async fn create_note(
    State(state): State<AppState>,
    Json(input): Json<NewNote>,
) -> Result<(StatusCode, Json<Note>), ApiError> {
    if input.title.trim().is_empty() {
        return Err(ApiError::BadRequest("title cannot be empty"));
    }
    let mut notes = state.notes.lock().unwrap();
    let note = Note {
        id: notes.len() as u64 + 1,
        title: input.title,
        body: input.body,
    };
    notes.push(note.clone());
    Ok((StatusCode::CREATED, Json(note)))
}
```

`Option` to `Result` with `ok_or`, then `map(Json)` to wrap the value: Parts 3, 4 and 10 in one chain. And `create_note` returns `201 Created` with the new note, like a well-behaved REST API should.

To try it:

```bash
curl -X POST localhost:3000/notes \
  -H 'content-type: application/json' \
  -d '{"title":"Learn sqlx","body":"next week"}'

curl localhost:3000/notes/1
curl 'localhost:3000/notes?q=sqlx'
curl localhost:3000/notes/99
```

The last one gets a 404 with `{"error":"note 99 not found"}` in the body.

# Compared to FastAPI

Honestly, it's closer than I expected. FastAPI reads type hints to decide what to parse; Axum reads types too. The difference is when it checks. In FastAPI a wrong type hint shows up when a request hits it. In Axum, if a handler's parameters or return type don't make sense, the program doesn't compile.

The price is those long `Handler` trait errors when something is off. Axum has a `#[debug_handler]` macro (behind its `macros` feature) that makes them readable. I wish I'd known that on day one.

# What I Took Away

- An Axum handler is an `async fn`; **extractors** in the parameters describe the request.
- **Path**, **Query**, **Json** and **State** parse and validate before my code runs.
- The body extractor goes **last**.
- Shared state is `Clone`, usually an `Arc` around the real data.
- Implement **IntoResponse** for an error enum and handlers can use `Result` and `?`.

In **Part 30**, the notes stop disappearing when the server restarts: I connect this API to Postgres with **sqlx**, including queries checked at compile time.
