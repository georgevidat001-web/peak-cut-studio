# Peak Cut Studio

Peak Cut Studio is a responsive browser-based video export prototype. It accepts direct HTTPS MP4/WebM video-file URLs, plays and records the video in the browser, and burns a Peak Cut watermark into free exports. It does not upload media to Peak Cut or support YouTube, TikTok, or Instagram page URLs.

## Run locally

Requires Python 3:

```powershell
py app.py
```

On macOS or Linux, run `python3 app.py`. Open [http://127.0.0.1:5000](http://127.0.0.1:5000). To stop the local server, press `Ctrl+C`.

The source video host must allow CORS for browser playback and canvas recording. Exports are limited to 10 minutes and require a browser with WebM `MediaRecorder` and audio-capture support. Each export starts at the beginning of the loaded video and waits for seeking to finish. The video is streamed directly from its host and export data is created locally in the browser.

The site also works as static files: deploy `index.html`, `styles.css`, and `app.js` to a static web host. Use HTTPS for a public website and configure the host's security headers there, including `media-src 'self' https: blob:` in its Content Security Policy. The included Python server is for local preview, not production hosting.

## Publish the website with GitHub Pages

The [published website](https://georgevidat001-web.github.io/peak-cut-studio/) is deployed by the GitHub Actions workflow in `.github/workflows/pages.yml`. It packages only the static site files and deploys them when changes are pushed to `main` or the workflow is run manually. For another repository, set its Pages source to **GitHub Actions**. The workflow does not publish `app.py`, local cache files, payment data, or other repository content.

The site is installable as a Progressive Web App on supported browsers. Use **Install app** or the browser's install menu on Chrome/Edge for desktop or Android. On iPhone/iPad, open the site in Safari and choose **Share → Add to Home Screen**. This installs the website shell; exporting a video still requires an internet connection to its video host. It is not a native APK, IPA, or desktop installer and is not distributed through the app stores.

The Pages deployment publishes the browser website only. There is no live KCB checkout, Google Play or Apple purchase verification, or native store app in this project; do not enable paid clean exports until those integrations are implemented and tested. No card details or payment credentials belong in this repository.

## Before a real product launch

- Add native iOS/Android purchase flows and server-side Apple/Google receipt verification before enabling no-watermark subscriber exports. The Pro export is intentionally locked in this build.
- Add user accounts, subscription management, privacy disclosures, terms, and support before offering paid plans.
- For Google Play and Apple App Store, create native app packages, developer accounts, signing/release setup, store listings, required privacy declarations, and review-ready assets.
- Register a domain and configure production hosting, monitoring, and support before publishing the website.

No platform-link downloading, app-store submission, KCB checkout, or subscription verification is included in this prototype.
