# Trading Journal — Setup

## 1. Supabase

From an empty project to a working journal, in this order:

1. Create a new project at supabase.com. You need its **ref** (the `xxxx` in `https://xxxx.supabase.co`) and its **publishable key** (**Settings → API Keys**, starts with `sb_publishable_`).
2. Create the tables. In this folder, with your ref and key filled in, run:

   ```bash
   cat supabase/migrations/*.sql | sed -e 's/wdtcsoowgqpuirazapvw/YOUR-REF/g' -e 's/__PUBLISHABLE_KEY__/YOUR-KEY/g' | pbcopy
   ```

   That puts every migration on the clipboard as one script (`pbcopy` is for a Mac). Paste it into the **SQL Editor** and press **Run**. If it asks you to confirm, go ahead: the project is empty. Leave out `supabase/schema.sql`, an old copy of the first migration.
3. In **Authentication → URL Configuration**, set **Site URL** to the journal's address and add that address plus `/auth/callback` to **Redirect URLs**. Otherwise the sign-in link opens `localhost`.
4. Deploy the online functions (market data, calendar, signals, weekly backup, rules check, deleting accounts), then add `AGENTMAIL_API_KEY` and `AGENTMAIL_INBOX` under **Edge Functions → Secrets** so they can send email:

   ```bash
   npx supabase@3 login
   npx supabase@3 functions deploy --project-ref YOUR-REF
   ```
5. Point the site at the new project (section 2) and sign in, with an email address that's on your Supabase team: Supabase's own mail only goes to those. The first account made is the owner's. Only the owner has market prices, Replay, Stats, Reports, the emails and the list of people.
6. In **Authentication → Sign In / Providers**, turn off **Allow new users to sign up**, unless you want to let others in (next).

### Letting other people in

Each person gets a private journal of their own. Nobody can make an account unless you've added their email under **Settings → People**.

1. In **Authentication → Sign In / Providers**, turn on **Allow new users to sign up** and **Google**. Google needs a client ID and secret from [Google Cloud](https://console.cloud.google.com/auth/clients), with `https://YOUR-REF.supabase.co/auth/v1/callback` as its redirect address. In the same place, set the app's name (**Branding**) and publish it (**Audience**, as **External**); until then Google only lets in the test users you list. Before it can be published, Google wants a home page (your site's address) and a privacy policy (the same with `/privacy` after it) under **Branding**. Read `app/privacy/page.tsx` first: it has to be true for your copy too.
2. Set `AI_KEY_SECRET` (section 2), so people can save their own Claude key for the AI coach. Your own key is never used for them.
3. Add them under **Settings → People** and send them the message it gives you.

Someone can keep 10 MB of trades, 3 MB in each other table and 100 MB of screenshots; the owner has no limit. Anyone can delete their own account in Settings, and the owner can remove people there.

## 2. Environment variables

Edit `.env.local`:
```
NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_publishable_key
```

The live site needs the same two in Vercel (**Settings → Environment Variables**), then a new deployment. Two more are for the AI coach:

- `AI_KEY_SECRET`: encrypts the Claude keys people save in Settings. Make one with `openssl rand -base64 32` and keep it: with a different one, everybody has to add their key again.
- `ANTHROPIC_API_KEY` (optional): the owner's coach uses this one when the owner hasn't saved a key in Settings.

## 3. Local dev

```bash
npm install
npm run dev
```

Open http://localhost:3000 — you'll be redirected to `/login`. To come back there after signing in, add `http://localhost:3000/auth/callback` to **Redirect URLs** (section 1).

## 4. Database migrations

Migrations live in `supabase/migrations/` as timestamped SQL files. To add a new schema change:

```bash
# 1. Back up production data first
SUPABASE_DB_URL="postgresql://..." ./scripts/backup-db.sh

# 2. Create a new migration file
npx supabase migration new <description>

# 3. Write your SQL in the generated file under supabase/migrations/

# 4. Apply it: paste the file into the SQL Editor and press Run. Not `supabase db push`:
#    the database's own list of migrations doesn't match these file names.
```

A new project is built from these files alone, so everything the database needs has to be in them. `npm test` runs them all on an empty database and restores a backup into it.

**Rules to avoid data loss:**
- Always back up before running migrations on production (**Settings → Weekly backup → Send one now**, or the script above)
- Prefer additive changes (`add column`) over destructive ones (`drop column/table`)
- If you must drop something, copy the data first: `create table X_backup as select * from X;`
- Test migrations on a staging Supabase project before applying to production

## 5. Backups

The free Supabase plan has no automatic backups, so the journal emails its owner one: every Sunday afternoon, a file with everything they've put in (trades, journal days, notebook, plan, rules, goals and settings). Switch it on or off, or send one right away, under **Settings → Weekly backup**. If they stop arriving, a banner says so.

To set it up, run `20261224000200_weekly_backup.sql` and deploy the `weekly-backup` Edge Function. It sends through AgentMail with the same secrets as `market-signals`.

**To restore:** in Supabase, open the **SQL Editor**, paste the whole file in and press **Run**.
- It adds the rows that are missing and leaves the ones still there as they are, so it's safe to run at any time, more than once.
- To undo a *change*, delete the changed rows first, then run the file.
- It ends with a table comparing the file with what's in the journal now.
- If the file is too big for the SQL Editor, `psql "$SUPABASE_DB_URL" -f the-file.sql` does the same (unpack a `.gz` file first).

**Into a new Supabase project:** do section 1 there first, including signing in once. Then replace the old user id (named at the top of the file) with your new one (**Authentication → Users**) everywhere in the file, and run it.

**Not in the file:** other people's journals and the list of people, saved Claude keys, the screenshot pictures (Storage bucket `journal-screenshots`; only the list of them is included), market prices and signals, and two tables the journal doesn't use (`journal_data`, `edge_signals`). `./scripts/backup-db.sh` copies the whole database, all of those tables included.

## 6. Rules check

On the 1st and the 16th, the `rules-report` Edge Function checks the half month before against the rules in **Trading Plan** and files a report under **Reports → Rules check**. The switch there emails it to the owner too, through AgentMail with the same secrets as `market-signals`. Trades logged late are added to the newest report for the first five days. Its first run also writes a report for every earlier half month with trades.

To set it up, run `20261227000100_rules_report.sql` and deploy `rules-report`. It uses files from `lib/`, so deploy it again after changing `planRules`, `sequence`, `splitFills`, `copies`, `sessions`, `tradingDay` or `reports` there.

## 7. Deploy to Vercel

1. Push to GitHub
2. Import repo in Vercel
3. Add the env vars (section 2)
4. Deploy

## Pages

| Route | Description |
|-------|-------------|
| `/dashboard` | Equity curve + recent trades |
| `/trades` | Full trade log with filters |
| `/calendar` | Monthly P&L calendar |
| `/analytics` | Charts by month, day, asset type |
| `/journal` | Daily mood, sleep, notes, rules checklist |
| `/review` | P&L breakdown by emotion + strategy |
| `/portfolio` | Placeholder |
| `/replay` | Placeholder |
| `/settings` | Account info |
