---
title: Learning Rust: Part 30 - Talking to Postgres with sqlx
summary: My notes API forgot everything on restart. This week I connected it to Postgres with sqlx: a connection pool, migrations, and SQL queries checked against the real database at compile time.
tags: Rust, sqlx, PostgreSQL
---

Last week's notes API had one embarrassing feature: restart the server and every note is gone. A `Vec` behind a `Mutex` is not a database.

I've used PostgreSQL a lot from Python, through Django's ORM and raw SQL. So the question this week wasn't "what is a database", it was "what does Rust add?" The answer turned out to be one of the coolest things I've seen in this series: **SQL that is checked at compile time**.

# Setup: Postgres, sqlx-cli and a Migration

I ran Postgres in Docker:

```bash
docker run --name notes-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 -d postgres:16
```

Then the crate, and its command line tool for creating databases and running migrations:

```toml
[dependencies]
sqlx = { version = "0.8", features = ["runtime-tokio", "postgres", "macros", "migrate"] }
anyhow = "1"
```

```bash
cargo install sqlx-cli
echo 'DATABASE_URL=postgres://postgres:postgres@localhost:5432/notes' > .env
sqlx database create
sqlx migrate add create_notes
```

`migrate add` creates a file in `migrations/` with a timestamp in its name. I wrote the table in it:

```sql
CREATE TABLE notes (
    id BIGSERIAL PRIMARY KEY,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

Migrations are plain SQL files, applied in order and recorded in a table so they only run once. Same idea as Django migrations, except I write the SQL myself.

# A Pool, Not a Connection

A web server handles many requests at once, and each one can't open its own database connection. sqlx gives you a **pool**: a set of open connections that requests borrow and return.

```rust
use sqlx::postgres::PgPoolOptions;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let database_url = std::env::var("DATABASE_URL")?;
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(&database_url)
        .await?;

    sqlx::migrate!().run(&pool).await?;

    let app = Router::new()
        .route("/notes", get(list_notes).post(create_note))
        .route("/notes/:id", get(get_note))
        .with_state(pool);

    let listener = tokio::net::TcpListener::bind("127.0.0.1:3000").await?;
    axum::serve(listener, app).await?;
    Ok(())
}
```

Two nice things here. `sqlx::migrate!()` embeds the `migrations/` folder **into the binary** and applies anything new at startup. And `PgPool` is already cheap to clone (it's an `Arc` inside), so it can be the Axum state directly. Last week's `Arc<Mutex<...>>` is gone. Also notice `main` returns `anyhow::Result` now, so every `?` in it just works, thanks to Part 28.

# Two Ways to Query

The first way is the one that looks like any other database library. You write SQL as a string and tell sqlx which struct to map rows into:

```rust
#[derive(serde::Serialize, sqlx::FromRow)]
struct Note {
    id: i64,
    title: String,
    body: String,
}

let notes = sqlx::query_as::<_, Note>("SELECT id, title, body FROM notes ORDER BY id")
    .fetch_all(&pool)
    .await?;
```

`FromRow` maps columns to fields by name. `BIGSERIAL` is a 64-bit integer, so `id` is an `i64`. This works, but it's checked at **run time**. Misspell a column and you find out when the request comes in.

The second way is the macro:

```rust
let note = sqlx::query_as!(Note, "SELECT id, title, body FROM notes WHERE id = $1", id)
    .fetch_optional(&pool)
    .await?;
```

At **compile time**, `query_as!` connects to the database in `DATABASE_URL` (it reads the `.env` file), asks Postgres to prepare the query, and checks it against the real schema. I tested it by writing `titel` instead of `title`. The build failed, and the error was Postgres's own message: column "titel" does not exist. It also checks types: if `title` were nullable in the table, the field would have to be `Option<String>`, or it won't compile.

In Python, a typo in a raw SQL string only shows up when that code path actually runs. Here it can't even build. This felt like cheating.

# The Handlers, Now With a Database

The handlers keep the same shape as last week. Only the inside changes:

```rust
async fn get_note(
    State(pool): State<PgPool>,
    Path(id): Path<i64>,
) -> Result<Json<Note>, ApiError> {
    let note = sqlx::query_as!(Note, "SELECT id, title, body FROM notes WHERE id = $1", id)
        .fetch_optional(&pool)
        .await?
        .ok_or(ApiError::NotFound(id))?;
    Ok(Json(note))
}

async fn create_note(
    State(pool): State<PgPool>,
    Json(input): Json<NewNote>,
) -> Result<(StatusCode, Json<Note>), ApiError> {
    if input.title.trim().is_empty() {
        return Err(ApiError::BadRequest("title cannot be empty"));
    }
    let note = sqlx::query_as!(
        Note,
        "INSERT INTO notes (title, body) VALUES ($1, $2) RETURNING id, title, body",
        input.title,
        input.body
    )
    .fetch_one(&pool)
    .await?;
    Ok((StatusCode::CREATED, Json(note)))
}
```

`fetch_optional` gives `Option<Note>`, so "not found" is just `None`, not an error. `fetch_one` is for queries that must return exactly one row. And the `$1`, `$2` placeholders are real bound parameters, never string formatting, so there's no SQL injection to worry about.

For that first `?` to work, `ApiError` needs to accept database errors. Part 28's `From` trick again:

```rust
enum ApiError {
    NotFound(i64),
    BadRequest(&'static str),
    Database(sqlx::Error),
}

impl From<sqlx::Error> for ApiError {
    fn from(e: sqlx::Error) -> Self {
        ApiError::Database(e)
    }
}
```

In `into_response`, the `Database` case prints the real error on the server and sends the client a plain `500` with `{"error":"internal error"}`. Users should never see my table names in an error message.

# The Catch: CI Has No Database

Compile-time checking needs a database at compile time. That's fine on my laptop, but a CI machine won't have one. sqlx's answer is offline mode:

```bash
cargo sqlx prepare
```

This saves the checked query metadata into a `.sqlx/` folder that you commit. When `SQLX_OFFLINE=true` is set, or when `DATABASE_URL` isn't there, the macros use those files instead of a live database. Forget to rerun it after changing a query and the build tells you.

# What I Took Away

- **PgPool** is the shared state: cheap to clone, borrows connections per request.
- **sqlx::migrate!()** embeds plain SQL migrations into the binary and runs them at startup.
- **query_as** maps rows at run time; **query_as!** checks SQL and types against the real database at compile time.
- `fetch_optional`, `fetch_one` and `fetch_all` make "how many rows?" part of the code.
- **cargo sqlx prepare** keeps compile-time checks working without a database in CI.

In **Part 31**, I add the things every real server needs around its handlers: **tower** middleware for timeouts and request logging, and structured logs with **tracing**.
