# Deploy Ultimate Teddy Chess on Render

This edition runs a full Next.js application and PostgreSQL database. A static-site deployment cannot serve its accounts or online rooms.

## Provisioning

Connect the source repository to Render and create a Blueprint from `render.yaml`. The Blueprint creates `ultimate-teddy-chess` as a Node web service and `utc-database` as its PostgreSQL database in Frankfurt. Review existing services first if either name is already in use.

The public website is accessible to anyone with its URL. Creating or joining an online room requires a UTC account. The application does not depend on a ChatGPT session.

| Setting | Value |
| --- | --- |
| Runtime | Node.js 24, pinned by `.node-version` |
| Build | `npm ci --include=dev && npm run build` |
| Start | `npm start` |
| Health check | `/api/health` |
| Listening address | `0.0.0.0`, port from Render's `PORT` |
| Database | PostgreSQL, internal URL supplied by the Blueprint |
| Migration step | Before each production server start |

The migration runner holds a PostgreSQL advisory lock, applies each migration in a transaction, and records its checksum. Repeated starts are safe. Applied migration files must never be edited; append a new generated migration instead. The old `drizzle/` directory belongs to the original Sites SQLite edition and is not run here.

## Required configuration

| Variable | How it is configured |
| --- | --- |
| `DATABASE_URL` | Render supplies the database's internal connection string. |
| `AUTH_SECRET` | The Blueprint generates a random value. Local development requires at least 32 characters. |
| `RENDER_EXTERNAL_URL` | Render supplies the public service URL automatically. It is the default trusted origin for write requests. |
| `APP_ORIGIN` | Optional on Render; set to the exact HTTPS origin if using a custom domain. Required when starting production outside Render. |
| `PORT` | Render supplies it; the startup script defaults to 10000 elsewhere. |

Keep actual credentials in Render environment variables or an untracked local `.env.local`. Do not add them to source control. `.env.example` contains placeholders only. The database allows internal Render connections; its Blueprint does not expose it to external IP addresses.

## Accounts and saved games

Registration uses a unique username and a 15–128 character password. A long phrase works well. Each account receives a one-time recovery code. A successful recovery sets a new password, revokes old sessions, and replaces the recovery code. There is no email delivery dependency.

Account records, sessions, completed games, current rooms, room action receipts, and real Teddy photos are stored in PostgreSQL. Filesystem replacement during a redeploy does not erase those records. The browser keeps only device preferences, local practice state, and a remembered room code. A photo is limited to 5 MB and must have a supported JPG, PNG, or WebP signature.

Existing accounts and data on the separately published Sites edition are not automatically migrated. Do not copy usernames into a new account as proof of ownership. Players create new UTC accounts on this deployment.

## Free plan limitations

The Blueprint selects free web and database plans and does not request a paid service. Render's free web service spins down after 15 minutes without inbound traffic and can take around a minute to wake. **Free PostgreSQL expires after 30 days.** Arrange a lasting database plan or export the data before expiry; a free trial database is not permanent storage. The Render account also needs an available free PostgreSQL slot. If none is available, choose the database explicitly before deploying.

These are hosting limits, independent of the app's room and game rules. No Render deployment is confirmed merely by having this Blueprint or a successful local build. Confirmation requires a successful Render deployment status and its actual public URL.

## Local commands

1. Install Node.js 24 and PostgreSQL.
2. Run `npm ci --include=dev`.
3. Copy `.env.example` to `.env.local`, then fill in the database URL, a random secret, and the actual local origin.
4. Run `npm run db:migrate`.
5. Run `npm run dev` for development, or `npm run build` followed by `npm start` for production.

Production cookies are secure, HTTP-only, host-only cookies. Use HTTPS for a deployed site. The development server uses a local development cookie.

## Sources

- [Render: deploy a Next.js app](https://render.com/docs/deploy-nextjs-app)
- [Render: Blueprint specification](https://render.com/docs/blueprint-spec)
- [Render: free instances](https://render.com/docs/free)
- [Render: web services and ports](https://render.com/docs/web-services)
- [Next.js CLI](https://nextjs.org/docs/app/api-reference/cli/next)

Hosting documentation checked on 18 December 2026. Runtime and database behavior are separately verified in the repository's validation reports.
