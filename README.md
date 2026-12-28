# BetterPomo shared room

A single, public Pomodoro room built with Next.js App Router and Upstash Redis. There are no accounts or room codes: everyone who visits `/` shares the same timer, settings, notes, and task list. Shared writes are last-write-wins and are polled every five seconds.

## Run locally

1. Install Node.js 20.9 or later.
2. Run `npm install`.
3. Optionally connect Upstash Redis by copying its REST URL and token into `.env.local`:

   ```dotenv
   UPSTASH_REDIS_REST_URL=https://...
   UPSTASH_REDIS_REST_TOKEN=...
   ```

4. Run `npm run dev`, then open `http://localhost:3000`.

Without Redis credentials, local development uses shared in-memory state, so multiple tabs on the same dev server can collaborate while the server is running. Vercel deployments require Upstash credentials and never use this development fallback.

## Deploy to Vercel

1. Push this project to a Git provider and import it in Vercel.
2. In the Vercel project, open **Storage** (or **Integrations / Marketplace**) and create or connect an **Upstash Redis** database.
3. In the integration dialog, select this Vercel project and the environments to connect, then click **Connect**. The app accepts either `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` or Vercel integration variables `KV_REST_API_URL` / `KV_REST_API_TOKEN`. If the connection name adds a prefix—as in `KNIGHTSHIFT_KV_REST_API_URL` and `KNIGHTSHIFT_KV_REST_API_TOKEN`—those are supported too. The read-only token is not used because the timer needs to save changes.
4. Redeploy after connecting the database.

The app stores the complete room—including the selected timer screen and editable focus/break timer presets—as one JSON value at `room:state`. The API initializes defaults on the first `GET /api/timer`, migrates the previous room-state shape when encountered, and validates/replaces state through `POST /api/timer`.

Long breaks have an independent interval (0–100 completed focus sessions; 0 disables them) and duration (1–1440 minutes), so they do not need to match a regular break preset.

## Browser behavior

Each open page calculates countdown time from the shared UTC `endTime`, updates its display locally, and reconciles with the API every five seconds. Sound and notifications are local to each browser; click **Enable sound & notifications** once to grant notification permission. The Wake Lock button is available in supported browsers while the page is open.

Anyone with the URL can modify the shared timer and its data. Do not put private information in this room.
