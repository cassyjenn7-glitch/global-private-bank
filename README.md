# GLOBAL PRIVATE BANK — Professional Website Upgrade

This package upgrades the existing GitHub Pages site while preserving the existing Supabase project and administrator login.

## Included
- Premium navy-blue and gold responsive interface
- Existing Supabase email/password login
- Customer account overview and balance calculation
- Account funding record workflow
- Clean, printable account-activity records (showing “Record saved”, not payment confirmation)
- Transaction history and CSV statement download
- Transfer request workflow (request only; no funds move)
- Administrator customer creation and admin credit entry
- Customer directory
- Customer-support email link on sign-in, customer dashboard, transaction receipts and footer
- Favicon to prevent the missing favicon request
- SQL migration for customer-owned sample deposit records

## Important operating boundary
This is demonstration software. The deposit function writes a ledger entry marked `simulation_only = true`. It does not collect money, connect to a payment provider, or create a real bank deposit. The customer-facing interface does not display DEMO or SIMULATION labels. A withdrawal attempt displays the service-development notice; no withdrawal is created and no funds move. This is a non-real-money software prototype: balances and deposit records are illustrative only.

## Customer support contact
The website displays `privatebankglobal@gmail.com` as the customer-support email. The links open the visitor’s default email application. Make sure this mailbox is active and monitored.

## Deployment steps

### 1. Run the SQL migration first
1. Open the Supabase project.
2. Open **SQL Editor** → **New query**.
3. Open `supabase/migrations/20261223_customer_simulated_deposit.sql`.
4. Copy the complete SQL into the editor.
5. Click **Run**.
6. Confirm that Supabase reports success.

This migration adds `customer_simulated_deposit`. It does not delete users, accounts, ledger history, or the existing administrator login.

### Optional: reset old demonstration credits
If you want to clear the old test credits before starting fresh, open `supabase/cleanup_existing_demo_credits.sql` in Supabase SQL Editor and run it once. It deletes ledger rows marked `simulation_only = true` with entry type `simulated_credit`; it does not delete administrator/customer logins, profiles, accounts, or audit log history. Run this before testing the new deposit feature. Review the SELECT preview first if you are unsure.

### 2. Upload website files to GitHub
In the existing `global-private-bank` repository, replace these files at the repository root:
- `index.html`
- `styles.css`
- `app.js`
- `config.js`

Also add:
- `favicon.svg`

Do not place these root files inside a new `public` folder. The current repository uses root-level files.

### 3. Preserve configuration
`config.js` contains the existing Supabase project URL and public publishable key from the current repository. The publishable key is intended for browser use. Never put a `service_role` key, database password, or other secret in `config.js`.

### 4. Test in this order
1. Open the GitHub Pages website and sign in using the existing administrator credentials.
2. Confirm the dashboard loads.
3. Check that the administrator console is visible.
4. Test a small sample deposit record on an account owned by the signed-in customer.
5. Open and print the receipt.
6. Test CSV statement download.
7. Test transfer request submission.
8. Test customer creation only after confirming the existing `admin-create-customer` Edge Function is deployed and working.

## Notes
- The existing administrator Auth user and profile are not recreated or changed.
- The existing `admin_add_simulated_credit` SQL function is used by the admin credit form.
- The existing `admin-create-customer` Edge Function remains in use.
- Account balances are calculated from ledger entries and are not proof of money held by a financial institution.
- For real-money operation, use an appropriately authorised banking/payment partner and complete all applicable licensing, compliance, safeguarding, security, reconciliation and legal requirements before accepting customer funds.


### Withdrawal service notice
The withdrawal form displays the exact service-development notice only when the customer attempts to continue. It does not create a withdrawal request or move funds.
