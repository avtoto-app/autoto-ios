# AutoTO AI receipt recognition Worker

This Worker receives a receipt/order PDF or image, forwards it to the OpenAI Responses API, returns extracted fields, and does not store the uploaded document or the model response.

## Deploy

1. Create a Cloudflare API token with Workers Scripts:Edit and Account Settings:Read permissions. Find the Cloudflare Account ID in the dashboard.
2. In GitHub repository Settings → Secrets and variables → Actions, add:
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID`
   - `OPENAI_API_KEY` (create a separate API key in the OpenAI Platform; ChatGPT subscription is not API credit).
3. Push the files in this folder. The workflow deploys the Worker and installs `OPENAI_API_KEY` as a Cloudflare secret. The OpenAI API is billed separately from a ChatGPT subscription; create an API project with billing enabled.
4. The Worker URL is `https://autoto-receipts.rooslan-st.workers.dev/parse`. If Cloudflare assigns a different workers.dev subdomain, update `RECEIPT_API` in `www/index.html`.

## Privacy and limits

- Allowed origins: AutoTO GitHub Pages and Capacitor iOS origins.
- Accepted file types: JPEG, PNG, WebP, PDF. Max file size: 10 MB.
- Rate limit: 8 requests per source IP per hour.
- Worker does not log or persist the document. OpenAI Responses API is called with `store: false`.
- OpenAI API abuse-monitoring retention is separate from application-state storage; by default, API content may be retained in abuse-monitoring logs for up to 30 days. See OpenAI Data Controls documentation.
- No raw document is saved in AutoTO. Only the user's confirmed expense/maintenance entries and a SHA-256 fingerprint used for duplicate detection are stored locally.
