# Roshani Thapa — Portfolio

A responsive, static portfolio built with plain HTML, CSS, and JavaScript. No build step or runtime dependencies are required. The site is ready for Cloudflare Pages on the Free plan.

## Preview locally

Open `index.html` in a browser, or serve this directory with any static file server.

## Deploy to Cloudflare Pages

1. Push this repository to GitHub or GitLab.
2. In Cloudflare, create a Pages project and connect the repository.
3. Choose **None** as the framework preset, leave the build command empty, and set the build output directory to `/`.
4. Deploy. The HTML, CSS, JavaScript, SVG, PDF, and `_headers` file are static assets; no Workers or paid services are required.

Cloudflare Pages direct upload can also publish the directory without connecting a Git repository.

## Replace the portrait placeholder

Replace `assets/profile-placeholder.svg` with Roshani’s portrait (or update the image source in `index.html`). The illustration is only a placeholder and does not depict the actual person.

Run: 
python3 -m http.server 8000
http://localhost:8000

## German voice practice (Practice section)

A password-gated, real-time spoken German conversation with an AI tutor (OpenAI's low-cost `gpt-realtime-2.1-mini` voice model), with transcripts logged to Cloudflare D1 so sessions can be reviewed from any device. This needs Cloudflare Pages Functions + D1, so the site is no longer a pure static deploy.

**One-time setup:**

1. `npx wrangler login`
2. `npx wrangler d1 create roshani-practice-logs` — copy the returned `database_id` into `wrangler.toml`.
3. `npx wrangler d1 execute roshani-practice-logs --remote --file=schema.sql` — creates the `sessions` table.
4. Set secrets (never commit these): 
   `npx wrangler pages secret put OPENAI_API_KEY --project-name roshni-thapa`
   `npx wrangler pages secret put PRACTICE_PASSWORD --project-name roshni-thapa`
5. Deploy: `npx wrangler pages deploy . --project-name roshni-thapa`

Match `--project-name` to your actual Cloudflare Pages project name (and the `name` in `wrangler.toml`) if it differs from `roshni-thapa`.

**Local dev:** copy `.dev.vars.example` to `.dev.vars`, fill in real values (git-ignored), run `npx wrangler d1 execute roshani-practice-logs --local --file=schema.sql` once, then `npx wrangler pages dev .`.

**Cost note:** `gpt-realtime-2.1-mini` audio is ~$10/1M input tokens and ~$20/1M output tokens (OpenAI's lowest-cost realtime voice model as of Dec 2026) — a typical few-minute practice call costs a small fraction of a cent to a few cents. The Practice page auto-ends any call after 20 minutes as a safety cap. Keep `PRACTICE_PASSWORD` private, since anyone with it can start billed sessions. 