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
4. Deploy the online functions (market data, calendar, signals, weekly backup), then add `AGENTMAIL_API_KEY` and `AGENTMAIL_INBOX` under **Edge Functions → Secrets** so they can send email:

   ```bash
   npx supabase@3 login
   npx supabase@3 functions deploy --project-ref YOUR-REF
   ```

   **Known gap:** the functions still read Supabase's older `service_role` key. In a project that doesn't have one, they need changing to the new secret key first.
5. Point the site at the new project (section 2) and sign in, with an email address that's on your Supabase team: Supabase's own mail only goes to those.
6. In **Authentication → Sign In / Providers**, turn off **Allow new users to sign up**, so nobody else can make an account.

## 2. Environment variables

Edit `.env.local`:
```
NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_publishable_key
```

The live site needs the same two in Vercel (**Settings → Environment Variables**), then a new deployment.

## 3. Local dev

```bash
npm install
npm run dev
```

Open http://localhost:3000 — you'll be redirected to `/login`. Enter your email to receive a magic link.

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

The free Supabase plan has no automatic backups, so the journal emails you one: every Sunday afternoon, a file with everything you've put in (trades, journal days, notebook, plan, rules, goals and settings). Switch it on or off, or send one right away, under **Settings → Weekly backup**. If they stop arriving, a banner says so.

To set it up, run `20261224000200_weekly_backup.sql` and deploy the `weekly-backup` Edge Function. It sends through AgentMail with the same secrets as `market-signals`.

**To restore:** in Supabase, open the **SQL Editor**, paste the whole file in and press **Run**.
- It adds the rows that are missing and leaves the ones still there as they are, so it's safe to run at any time, more than once.
- To undo a *change*, delete the changed rows first, then run the file.
- It ends with a table comparing the file with what's in the journal now.
- If the file is too big for the SQL Editor, `psql "$SUPABASE_DB_URL" -f the-file.sql` does the same (unpack a `.gz` file first).

**Into a new Supabase project:** do section 1 there first, including signing in once. Then replace the old user id (named at the top of the file) with your new one (**Authentication → Users**) everywhere in the file, and run it.

**Not in the file:** the screenshot pictures (Storage bucket `journal-screenshots`; only the list of them is included), market prices and signals, and two tables the journal doesn't use (`journal_data`, `edge_signals`). `./scripts/backup-db.sh` copies the whole database, all of those tables included.

## 6. Deploy to Vercel

1. Push to GitHub
2. Import repo in Vercel
3. Add the two env vars (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`)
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
