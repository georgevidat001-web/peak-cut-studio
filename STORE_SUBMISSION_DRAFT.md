# Store submission draft — do not submit yet

This is draft listing copy for the current browser studio, not an approved legal or Data safety declaration. Do not submit it to a store until the backend, deletion flow, moderation/support process, and platform builds have been configured and tested.

## Google Play listing

- **App name:** Peak Cut Studio
- **Suggested category:** Video Players & Editors
- **Short description:** Create watermarked video exports from direct MP4 and WebM links.
- **Full description:**

  Peak Cut Studio creates video exports in your browser.

  - Load a direct HTTPS MP4 or WebM video-file link from a host that permits browser access.
  - Export a WebM video with the Peak Cut watermark.
  - The direct-link workflow reads the source from its original host and processes the export in your browser.

  This version supports direct video-file links only; links to YouTube, TikTok, and Instagram pages are not supported. The source host must allow CORS. Exports are limited to 10 minutes and require a compatible browser.

- **Application ID:** `com.peakcut.studio` (chosen by the owner; treat as permanent)
- **Support contact supplied by owner:** `georgevidatoo1@gmail.com`
- **Account deletion URL:** `https://georgevidat001-web.github.io/peak-cut-studio/delete-account.html` — not functional until Supabase is configured, the Edge Function is deployed, and live deletion tests pass.
- **Privacy policy URL:** Not prepared. Requires owner review and a public, final policy.
- **Target audience/content rating:** Not determined; complete the Play Console questionnaire based on the final app and moderation model.
- **Store graphics:** Existing 512 px app icon is available. Play feature graphic and store screenshots are not prepared.

## Data safety review — not a final declaration

The deployed website currently has a blank Supabase configuration, so account and community operations are disabled. Once enabled, the application will handle email addresses, usernames/display names, uploaded videos and captions, messages, follows/likes, reports, and daily view events. Viewer identity is disclosed to creators only after the viewer opts in. Public videos can be downloaded by other users.

Before submitting a Data safety form, verify the production behavior and provider settings. In particular:

- Confirm the Supabase project's storage region, retention and backup behavior, account-deletion behavior, and whether data is encrypted at rest.
- Disclose the account, user-generated content, messaging, analytics, and report data collected by the final build and its service providers.
- Review direct peer-to-peer live streaming: other participants may learn a user's network address. The app does not request device geolocation, and uploaded files are not scrubbed for embedded location metadata.
- Confirm audience age limits, moderation and report-response procedures, and the final privacy-policy and support links.
- Do not claim a working deletion mechanism until the public deletion page can complete end-to-end deletion in the production project.

## Release blockers

- Create and configure the Supabase project, apply all four migrations, deploy `supabase/functions/delete-account`, and run the documented integration checks.
- Complete post deletion, upload/message limits, moderation operations, user support, and production live-stream infrastructure or disable unsupported features.
- Approve and publish the privacy policy, terms, data-retention rules, and support process.
- Build and sign a Play-ready Android App Bundle. The current website is only an installable PWA; it is not an Android package.
- Establish a verified production origin for Android Trusted Web Activity association. The current GitHub Pages project URL is under a path and cannot serve the Digital Asset Links file at the origin root.
- Prepare screenshots/feature graphics and finish the Play Console Data safety, content rating, app access, and store listing forms.
- Apple App Store distribution additionally needs an iOS build signed on macOS and an Apple Developer/App Store Connect account. No Apple account was selected as available.
- Subscriptions, Google/Apple purchase verification, chat payments, and bank payouts are intentionally deferred from the first release.
