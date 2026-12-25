# Notique VA Pilot

The working pilot for Notique 2.0: agents send in conversations, a VA verifies the AI-drafted facts against the transcript, and the agent hands follow-up work back to the VA.

Two apps share one deployment:

| Path | Who | What |
| --- | --- | --- |
| `/va` | VA, Admin | Today, Conversations, Tickets, Check-in, Clients, Quality review, and Email where a mailbox can be connected |
| `/agent` | Agent | Clients with Deal status, Conversations, Requests, Files |
| `/admin` | Admin | Accounts and VA to agent assignments |
| `/p?t=...` | Anyone with the link | Read-only deal status, expires after 14 days |

## First-time setup

1. **Database.** Open the Supabase SQL editor and run every file in `supabase/migrations`, in the order of their names. Skip this if the Supabase GitHub integration applies them.
2. **Environment variables.** In Vercel, add the four required values from `.env.example`, then redeploy.
   - `SUPABASE_SECRET_KEY`: Supabase > Project Settings > API keys > Secret key (starts with `sb_secret_`)
   - `ASSEMBLYAI_API_KEY`: speech to text for recordings
   - `OPENROUTER_API_KEY`: fact extraction and screenshot reading
   - `CRON_SECRET`: a long random text. The daily job and the notices job do not run without it
   - `VAPID_PRIVATE_KEY`: optional, turns on notices on a User's phone. Make one with `npx web-push generate-vapid-keys` and set only the private key. It must never change afterwards
3. **First admin.** Visit `/setup` on the deployed site and create the admin account. The page locks itself once one account exists.
4. **People.** In `/admin`, add each VA and agent with a temporary password, then tick which agents each VA serves.

The Supabase URL and publishable key are public values and live in `lib/config.ts`.

## How it is built

- Next.js 16 App Router, React 19, Tailwind 4. Every page is client-rendered.
- One endpoint, `POST /api/rpc`, takes `{ fn, args }`. The handlers in `lib/server/rpc.ts` check the caller's role and agent assignment on every call.
- The browser never talks to the database. Row Level Security is on for every table with no policies, and the server uses the secret key.
- Files go straight from the browser to a private Supabase Storage bucket through signed upload URLs.
- Recordings: AssemblyAI with speaker labels. Text, transcripts, and screenshots: parsed on the server.
- Fact extraction: OpenRouter, JSON output, each fact must cite transcript line numbers that exist or it is dropped.

## Local development

```bash
npm install
cp .env.example .env.local   # fill in the first three keys
npm run dev                  # without the two NEXT_PUBLIC_SUPABASE values this uses the live database
```

## Tests

```bash
npm run test:unit      # no keys, no database
npm run test:int       # needs a local database, see tests/integration/setup.mjs
npm run test:gen       # calls the real model, which costs money
npm run test:journey   # the real model too, see tests/journey/run.mjs
```

The click-through of the User screens is in `CLAUDE.md`.

## Limits to know about

- Supabase Free caps uploads at 50 MB per file. Longer recordings need the Pro plan or a compressed file.
- Chat and status updates refresh by polling every 15 to 30 seconds.
- Follow Up Boss is not connected.
