---
title: Learning Rust: Part 45 - A Capstone: URL Shortener with Axum and sqlx
summary: My holiday-break exercise. A small URL shortener that pulls the year together: Axum routes, a Postgres table with sqlx, thiserror errors, tests and tracing.
tags: Rust, Axum, sqlx
---

Last week I compared Rust and Go and said Go wins for a "typical web backend". So, naturally, I spent my holiday break building a typical web backend in Rust.

I wanted one exercise that touched almost everything from this year: Axum (Parts 24 and 29), sqlx (Part 30), error handling (Part 28), tests (Part 8) and tracing (Part 31). A URL shortener is small enough to finish over a break and big enough to make all of those meet.

# The Design

I wrote the plan down before any code, which is a habit I picked up from AxumPress:

- `POST /api/links` with `{"url": "..."}` creates a short code and returns it.
- `GET /:code` redirects to the original URL and counts the hit.
- `GET /api/links/:code` returns the link and its hit count as JSON.
- Codes are 7 random letters and digits. If one collides, try again.

The dependencies:

```toml
[dependencies]
axum = "0.7"
tokio = { version = "1", features = ["full"] }
sqlx = { version = "0.8", features = ["runtime-tokio", "postgres"] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
thiserror = "2"
anyhow = "1"
rand = "0.8"
tracing = "0.1"
tracing-subscriber = "0.3"
tower-http = { version = "0.5", features = ["trace"] }
```

# The Table

One migration, created with `sqlx migrate add create_links`:

```sql
CREATE TABLE links (
    code       TEXT PRIMARY KEY,
    target     TEXT NOT NULL,
    hits       BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

The primary key on `code` matters. It means a collision isn't something I have to check for with a separate `SELECT` first (which would be a race anyway). The database refuses the duplicate, and I handle that error.

# Validating Input, the Boring Way

Before anything touches the database, the URL gets checked. This is plain Rust with no crates, so it was the first thing I wrote tests for:

```rust
pub fn validate_url(input: &str) -> Result<&str, String> {
    let url = input.trim();
    let ok_scheme = url.starts_with("https://") || url.starts_with("http://");
    if !ok_scheme {
        return Err(format!("must start with http:// or https://: {url}"));
    }
    if url.len() > 2048 || url.contains(char::is_whitespace) {
        return Err("too long or contains spaces".to_string());
    }
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_normal_urls() {
        assert_eq!(validate_url(" https://example.com/a "), Ok("https://example.com/a"));
    }

    #[test]
    fn rejects_other_schemes() {
        assert!(validate_url("javascript:alert(1)").is_err());
        assert!(validate_url("ftp://files.example.com").is_err());
    }

    #[test]
    fn rejects_spaces() {
        assert!(validate_url("https://exa mple.com").is_err());
    }
}
```

Notice the return type borrows from the input: `&str` in, `&str` out. A year ago that signature would have scared me. Now the lifetime elision rules from Part 9 just handle it.

# Errors First

In AxumPress I mapped errors to `io::Error` everywhere, and in Part 27 I complained about it. This time I started with the error type:

```rust
use axum::{http::StatusCode, response::{IntoResponse, Response}, Json};
use serde_json::json;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("link not found")]
    NotFound,
    #[error("invalid url: {0}")]
    InvalidUrl(String),
    #[error("could not find a free code, try again")]
    NoFreeCode,
    #[error(transparent)]
    Db(#[from] sqlx::Error),
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let status = match &self {
            AppError::NotFound => StatusCode::NOT_FOUND,
            AppError::InvalidUrl(_) => StatusCode::BAD_REQUEST,
            AppError::NoFreeCode => StatusCode::SERVICE_UNAVAILABLE,
            AppError::Db(e) => {
                tracing::error!(error = %e, "database error");
                StatusCode::INTERNAL_SERVER_ERROR
            }
        };
        // Never leak database details to the client.
        let message = match self {
            AppError::Db(_) => "internal error".to_string(),
            other => other.to_string(),
        };
        (status, Json(json!({ "error": message }))).into_response()
    }
}
```

With `#[from] sqlx::Error`, every `?` on a query turns into `AppError::Db` automatically. The handlers below never mention status codes for failures at all.

# The Handlers

Code generation uses `rand` 0.8:

```rust
use rand::{distributions::Alphanumeric, Rng};

fn new_code() -> String {
    rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(7)
        .map(char::from)
        .collect()
}
```

Creating a link tries up to five codes. The interesting line is the match guard on the unique violation, a Part 17 pattern doing real work:

```rust
use axum::{extract::{Path, State}, http::StatusCode, response::Redirect, Json};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;

#[derive(Deserialize)]
struct CreateLink {
    url: String,
}

#[derive(Serialize, sqlx::FromRow)]
struct Link {
    code: String,
    target: String,
    hits: i64,
}

async fn create_link(
    State(pool): State<PgPool>,
    Json(body): Json<CreateLink>,
) -> Result<(StatusCode, Json<Link>), AppError> {
    let target = validate_url(&body.url).map_err(AppError::InvalidUrl)?.to_string();

    for _ in 0..5 {
        let code = new_code();
        let result = sqlx::query("INSERT INTO links (code, target) VALUES ($1, $2)")
            .bind(&code)
            .bind(&target)
            .execute(&pool)
            .await;

        match result {
            Ok(_) => {
                tracing::info!(%code, "created link");
                return Ok((StatusCode::CREATED, Json(Link { code, target, hits: 0 })));
            }
            Err(sqlx::Error::Database(e)) if e.is_unique_violation() => continue,
            Err(e) => return Err(e.into()),
        }
    }
    Err(AppError::NoFreeCode)
}

async fn follow(
    State(pool): State<PgPool>,
    Path(code): Path<String>,
) -> Result<Redirect, AppError> {
    let target = sqlx::query_scalar::<_, String>(
        "UPDATE links SET hits = hits + 1 WHERE code = $1 RETURNING target",
    )
    .bind(&code)
    .fetch_optional(&pool)
    .await?
    .ok_or(AppError::NotFound)?;

    Ok(Redirect::temporary(&target))
}

async fn stats(
    State(pool): State<PgPool>,
    Path(code): Path<String>,
) -> Result<Json<Link>, AppError> {
    let link = sqlx::query_as::<_, Link>("SELECT code, target, hits FROM links WHERE code = $1")
        .bind(&code)
        .fetch_optional(&pool)
        .await?
        .ok_or(AppError::NotFound)?;
    Ok(Json(link))
}
```

`UPDATE ... RETURNING` counts the hit and reads the target in one query, so there's no gap between "read" and "increment". I used the runtime `query` functions instead of the `query!` macros from Part 30, so the project builds without a database running. For a real project I'd switch back to the macros and commit the offline query data.

# Wiring It Up

```rust
use axum::{routing::{get, post}, Router};
use sqlx::postgres::PgPoolOptions;
use tower_http::trace::TraceLayer;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();

    let database_url = std::env::var("DATABASE_URL")?;
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(&database_url)
        .await?;
    sqlx::migrate!().run(&pool).await?;

    let app = Router::new()
        .route("/api/links", post(create_link))
        .route("/api/links/:code", get(stats))
        .route("/:code", get(follow))
        .layer(TraceLayer::new_for_http())
        .with_state(pool);

    let listener = tokio::net::TcpListener::bind("127.0.0.1:3000").await?;
    tracing::info!("listening on {}", listener.local_addr()?);
    axum::serve(listener, app).await?;
    Ok(())
}
```

`PgPool` is already cheap to clone (it's an `Arc` inside), so it can be the state directly without wrapping it. Trying it out:

```bash
curl -X POST localhost:3000/api/links \
  -H 'content-type: application/json' \
  -d '{"url": "https://www.rust-lang.org"}'

# then follow the code it returned, for example:
curl -i localhost:3000/aB3xK9q
```

# What I Took Away

- Writing the error type first made every handler shorter and cleaner.
- Let the database enforce uniqueness, and handle the error, instead of checking first.
- Pure logic like `validate_url` is the easiest place to start testing.
- Every piece here came from an earlier part of this series. That felt good.
- The handlers are mostly glue. The thinking was in the design and the types.

In **Part 46**, I take Rust somewhere I didn't expect to: the browser, with WebAssembly.
