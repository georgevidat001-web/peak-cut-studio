# Peak Cut Studio

Peak Cut Studio is a responsive browser-based video export prototype. It accepts direct HTTPS MP4/WebM video-file URLs, plays and records the video in the browser, and burns a Peak Cut watermark into free exports. It does not upload media to Peak Cut or support YouTube, TikTok, or Instagram page URLs.

## Run locally

Requires Python 3:

```powershell
py app.py
```

On macOS or Linux, run `python3 app.py`. Open [http://127.0.0.1:5000](http://127.0.0.1:5000). To stop the local server, press `Ctrl+C`.

The source video host must allow CORS for browser playback and canvas recording. Exports are limited to 10 minutes and require a browser with WebM `MediaRecorder` and audio-capture support. Each export starts at the beginning of the loaded video and waits for seeking to finish. The video is streamed directly from its host and export data is created locally in the browser.

The site also works as static files: deploy `index.html`, `styles.css`, `app.js`, `social.js`, and `supabase-config.json` to a static web host. Use HTTPS for a public website and configure the host's security headers there, including `script-src 'self' https://cdn.jsdelivr.net`, the configured Supabase HTTPS/WSS origins and `stun:` in `connect-src`, and `media-src 'self' https: blob:` in its Content Security Policy. The included Python server is for local preview, not production hosting.

## Publish the website with GitHub Pages

The [published website](https://georgevidat001-web.github.io/peak-cut-studio/) is deployed by the GitHub Actions workflow in `.github/workflows/pages.yml`. It packages only the static site files and deploys them when changes are pushed to `main` or the workflow is run manually. For another repository, set its Pages source to **GitHub Actions**. The workflow does not publish `app.py`, local cache files, payment data, or other repository content.

The site is installable as a Progressive Web App on supported browsers. Use **Install app** or the browser's install menu on Chrome/Edge for desktop or Android. On iPhone/iPad, open the site in Safari and choose **Share → Add to Home Screen**. This installs the website shell; exporting a video still requires an internet connection to its video host. It is not a native APK, IPA, or desktop installer and is not distributed through the app stores.

The Pages deployment publishes the browser website only. There is no live KCB checkout, Google Play or Apple purchase verification, or native store app in this project; do not enable paid clean exports until those integrations are implemented and tested. No card details or payment credentials belong in this repository.

## Enable the creator community

The community UI includes email/password accounts, public and private video posts, creator feeds, username search, likes, follows, share links, message requests, block/report controls, creator analytics, and automatic verified badges for accounts with more than 5,000 current followers. Signed-in viewers are counted once per video or profile per UTC day; a viewer's username is shown to the creator only when that viewer opts in. The website has no connected backend by default. To enable these features:

1. Create a Supabase project and run every SQL migration in `supabase/migrations/` in filename order. The social platform migration must run before the live, analytics, and verification migrations.
2. In `supabase-config.json`, set `supabaseUrl` to the project's HTTPS URL and `supabaseKey` to its **publishable** key (or legacy `anon` key). This file is downloaded by every visitor and must never contain a service-role key or other secret.
3. In Supabase Authentication settings, set the site URL and allow the deployed Pages URL plus `http://127.0.0.1:5000` for local testing as redirect URLs. Configure email confirmation and the project's email delivery before inviting users.
4. Publish the updated static site. The migration creates the private video bucket, storage/database row-level security policies, and messaging tables. Private videos are served through expiring signed URLs. The built-in browser CSP permits standard `*.supabase.co` project hosts; if you use a custom Supabase domain, add its HTTPS and WSS origins to the CSP in `index.html` and the local-server policy in `app.py`.

Video uploads accept MP4 and WebM files up to 100 MB. Other people can download public videos using short-lived signed links; private posts remain available only to their creator and are not offered for download. New messages are requests; only the recipient can accept them. Blocking prevents either account from seeing the other's public videos or sending messages; users can review and unblock creators from the Messages screen. Reports are recorded in the database, but this prototype does not include a moderation dashboard, automated review, or customer-support process. Account deletion is implemented through a Supabase Edge Function and a public deletion page; it works only after the backend is configured and the function is deployed. Post deletion and per-account upload/message rate limits still need implementation and testing before a public launch.

Feed tuning controls let people move posts from a creator or with similar title/caption words higher or lower in the feed. Choices are saved in that browser per account and are not synced to other devices.

Live streaming uses direct WebRTC with a STUN server. The Home camera/Go live control first offers “Go live” and “Watch live”; the watch option reveals search for active streams by title or creator, while the go-live option shows broadcast controls. Hosts and viewers must accept the in-app notice that participants may learn their network addresses, which can be used to infer approximate location; Peak Cut does not request device GPS. A managed TURN/SFU relay is recommended for production, alongside abuse controls and moderation. Creator analytics show aggregate counts, while viewer identities remain hidden unless each viewer enables the opt-in setting in their account. Verified badges are assigned from the database's real follow rows and appear only above 5,000 followers; they are removed if the count falls to 5,000 or less.

Peak Cut does not call the browser Geolocation API, and the included local server sends `Permissions-Policy: geolocation=()` to deny it. GitHub Pages does not let this project set that response header, but the deployed client contains no location request. Uploaded videos are not metadata-scrubbed; remove embedded GPS/location metadata before making a video public.

Until Supabase is configured, all required migrations are applied, and the account-deletion Edge Function is deployed, accounts, social actions, uploads, analytics, badges, live rooms, messaging, and account deletion remain unavailable; the studio and watermarked browser export continue to work independently. Adding the public project URL/key to the deployed configuration enables the browser integration, but does not replace privacy/legal disclosures, moderation, data-retention decisions, or a production launch review.

## Before a real product launch

This repository is not ready for store submission yet: it has no signed Android App Bundle or iOS archive, no live backend, and no finalized privacy policy or support process. The owner has a Google Play Console account, but no Play submission integration is available in this workspace.

`STORE_SUBMISSION_DRAFT.md` contains proposed Google Play listing copy and a review checklist. It is not a final privacy policy or Data safety declaration and must not be submitted as-is.

- Add native iOS/Android purchase flows and server-side Apple/Google receipt verification before enabling no-watermark subscriber exports. The Pro export is intentionally locked in this build.
- Add user accounts, subscription management, privacy disclosures, terms, and support before offering paid plans.
- Complete and test the Supabase setup above, including account-email delivery, storage limits and policies, moderation/report handling, privacy notices, and data-retention practices before releasing social features to the public.
- For Google Play, create and sign an Android App Bundle, choose its permanent application ID, set up Play Console and app signing, complete the store listing and Data safety declarations, and verify the account-deletion URL after deploying the Supabase function. A Trusted Web Activity also needs a controlled production origin that can serve `/.well-known/assetlinks.json`; the current GitHub Pages project subpath cannot provide that origin-root file.
- For Apple App Store, create and sign an iOS archive on macOS, set up Apple Developer/App Store Connect, and complete the store listing and privacy disclosures.
- Register a domain and configure production hosting, monitoring, and support before publishing the website.

No platform-link downloading, app-store submission, KCB checkout, or subscription verification is included in this prototype.
