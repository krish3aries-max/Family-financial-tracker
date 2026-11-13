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


## Offline-first storage and sync

- Finance state is saved immediately to browser local storage and mirrored to IndexedDB (`FamilyFinanceOfflineDB`).
- A pending-sync flag and local-save timestamp are kept on the device. Pending changes remain marked until Supabase confirms an upload.
- When the browser comes online, returns to the app, or the app is reopened, pending data is retried automatically (when signed in).
- The app shell is cached by the service worker so it can reopen offline after it has first been loaded online.
- Use **Download backup** on the Dashboard to export a JSON backup of the current finance state. Keep this file somewhere safe.
- If pending changes are older than 24 hours, the app warns on the next launch.

### Important limitations

Browser storage is not an absolute guarantee: clearing Safari website data, uninstalling/removing the installed web app, or storage eviction can remove local data. Export a backup before clearing browser data. Automatic background sync while the app is fully closed is not guaranteed on iOS; sync retries when the app is opened or becomes active/online. The current Supabase profile stores one whole finance-state document, so simultaneous edits to the same data from two devices while both are offline can still require manual reconciliation.

## November 13, 2026 usability updates
- Daily expense date filters retain an empty value until a date is explicitly selected.
- Clearing the purpose search restores all daily rows, including on iOS Safari.
- Income supports additional Wife/Husband entries with remarks retained in a separate Logs view; totals update the corresponding income field.
- Monthly household category details now include an edit action for each daily transaction.
- Personal/business actual breakdown is arranged in two compact lines in the Actual column.
- Planned savings goals can be renamed and deleted without deleted default goals being recreated.
- Monthly Lending Expenses captures only the person and amount; received/pending updates remain in the Receivables page.
- iOS Safari input zoom prevention is applied consistently to editable controls throughout the app.
