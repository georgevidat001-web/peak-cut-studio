# Peak Cut Supabase setup

This package contains the database migrations and a blank public-client configuration template. It does not create a hosted Supabase project or contain credentials.

## Create and configure a project

1. Sign in to the Supabase Dashboard and create a project in your account. Choose the project name, region, and plan there.
2. In the project's SQL Editor, run the migration files below one at a time, in filename order. For an existing project, skip migrations already applied.
3. In Authentication URL Configuration, set the deployed site URL to `https://georgevidat001-web.github.io/peak-cut-studio/`. Add `http://127.0.0.1:5000/` as a redirect URL only if you will test locally. Configure email delivery and confirmation for your launch.
4. In Project Settings → API, copy the Project URL and the public publishable key (or legacy anon key). Put those values in the root `supabase-config.json`:

   ```json
   {
     "supabaseUrl": "https://YOUR_PROJECT.supabase.co",
     "supabaseKey": "YOUR_PUBLIC_PUBLISHABLE_OR_ANON_KEY"
   }
   ```

The site downloads this file in every visitor's browser. Only use the public publishable/anon key; never put a `service_role` key, secret key, password, or access token in it. The database migrations enable row-level security and define the browser access policies.

## Deploy account deletion

The in-app account panel and the public `delete-account.html` page call the `delete-account` Edge Function. From a trusted workstation with the Supabase CLI installed and this project linked, deploy it with:

```powershell
supabase functions deploy delete-account
```

The function validates the caller's access token, removes files under that user's folder in the private `videos` bucket, then deletes the authenticated user so profile-linked rows cascade. Supabase provides the function with `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`; the service-role key is used only server-side and must never be copied into the website configuration. Its CORS allowlist includes the GitHub Pages origin and the local Python server. Update the function's allowlist if the production site uses another origin.

After deployment and public-client configuration, test account deletion using a test account with uploaded videos, messages, follows, profile views, and live-room records. Confirm that the account and its uploaded storage objects are removed, and that an expired or unrelated user's access token cannot delete another account.

The public deletion URL for store-console declarations is `https://georgevidat001-web.github.io/peak-cut-studio/delete-account.html`. Do not submit that URL as a working deletion mechanism until the Supabase project is configured, the function is deployed, and the end-to-end deletion checks above pass.

## Migration order

1. `migrations/20261229110700_social_platform.sql` — profiles, posts, follows, messages, storage, and moderation reports.
2. `migrations/20261229120000_live_streaming.sql` — live rooms and WebRTC signaling.
3. `migrations/20261229120100_creator_analytics.sql` — daily-deduplicated signed-in views and viewer privacy preferences.
4. `migrations/20261229120200_follower_verification.sql` — database-managed blue badges for more than 5,000 current followers.

After applying the migrations and configuring the public client values, publish the static site again. Verify authentication, storage uploads, RLS behavior, and Realtime in the new project before inviting users. Direct peer-to-peer live video may expose a participant's network address and is not a scalable production streaming service; public video files are not scrubbed for embedded location metadata.

Payments, subscriptions, and bank payouts are not configured by these files.
