# Fahmi Dinsefa Jemal — Portfolio

Personal portfolio site.

## Setup

```bash
npm install
cp .env.example .env
# Fill in the Gemini key in .env (only used by the AI chat)
npm run dev
```

Blog posts are bundled with the site: parts 0–2 live in `data.ts`, later parts are
markdown files in `content/blog/` wired up in `rustSeries.ts`.

Unpublished posts live in `content/drafts/` and are not part of the site. To publish one,
move it back to the same place under `content/blog/`:

```bash
git mv content/drafts/learning-rust-part-4.md content/blog/
# a system design post needs its diagrams too
mkdir -p content/blog/system-design/diagrams
git mv content/drafts/system-design/rate-limiter.md content/blog/system-design/
git mv content/drafts/system-design/diagrams/rate-limiter-*.json content/blog/system-design/diagrams/
```

Ask Me Anything questions (`ama.ts`) are emailed via [FormSubmit](https://formsubmit.co);
no backend or keys are needed.

The AI chat widget calls `functions/api/chat.ts`, a Cloudflare Pages Function that
reads `GEMINI_API_KEY` server-side — `npm run dev` doesn't run Pages Functions, so
the widget won't get real replies locally. To test it, run:

```bash
npm run build
npx wrangler pages dev dist
```
