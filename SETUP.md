# Trading Journal — Setup

## 1. Supabase

1. Create a new project at supabase.com
2. Go to **SQL Editor** and run the contents of `supabase/schema.sql`
3. Go to **Authentication → Email** and enable **Magic Links** (disable email confirmation if you want instant login)
4. Copy your project URL and anon key from **Settings → API**

## 2. Environment variables

Edit `.env.local`:
```
NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_anon_key
```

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

# 4. Apply to your remote Supabase project
npx supabase db push --linked
```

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

**Into a new Supabase project:** do steps 1, 2 and 4 there first and sign in to the journal once. Then replace the old user id (named at the top of the file) with your new one everywhere in the file, and run it.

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
