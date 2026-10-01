# Family Finance Web App

Production-ready static finance tracker with Supabase cloud sync.

## Included
- Dashboard, Monthly, Business, Parents, Yearly
- Fixed expenses: Yes/No, green paid rows, deducted only when Yes
- Credit cards: No / Partial / Yes, paid amount, pending amount, due date
- Supabase authentication and per-user cloud storage
- Local fallback plus cloud persistence across browsers/devices

## Deployment
Upload the individual files in this folder to the existing GitHub repository connected to Vercel. Do not upload the ZIP itself.

## Supabase
The browser uses the Supabase project URL and publishable key in `config.js`. Never place a service-role/secret key in the browser.
