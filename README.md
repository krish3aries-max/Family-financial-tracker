# Family Finance Web App

This folder is a mobile-friendly web version of the supplied Family Finance Excel workbook.

## Included
- Excel-imported starting data for Oct 2026–Dec 2027.
- Dashboard, Monthly, Business, Parents Owe Me and Yearly views.
- Fixed expense Yes/No logic: Yes is deducted and the row turns light green.
- Credit cards: No / Partial / Yes.
- Partial payment popup with amount paid + due date and automatic pending amount.
- Responsive layout for phone/tablet/laptop.
- Local browser saving immediately.
- Optional Supabase cloud sync for access across devices.

## To make it truly multi-device/cloud synced
1. Create a free Supabase project.
2. In Supabase SQL Editor, run `supabase.sql`.
3. Edit `config.js` with your Supabase Project URL and anon/public key.
4. Upload this folder to Vercel, Netlify, or Cloudflare Pages. No server is required.
5. Open the site on your phone/laptop and sign in with the same account.

## Important
The anon/public Supabase key is intended for browser use; the database is protected by the Row Level Security policies in `supabase.sql`. Never put a Supabase service-role key in this website.

## Current limitations
This is a first deployable version. It deliberately keeps the data model simple (one JSON document per user) so it is easy to deploy and preserve the workbook's existing structure. A later version can add recurring expenses, notifications, attachments, richer charts, exports, and shared family accounts.


## Supabase browser client
The app loads the Supabase JS v2 UMD client from jsDelivr before app.js.
