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

## 4. Deploy to Vercel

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
