# EdgeOne QQ Serverless preview

The build sets VITE_QQ_API_BASE=/api/qq. Configure QQ_SESSION_SECRET as a server-side environment variable in the preview environment, using at least 32 random bytes (e.g. node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"). Never prefix it with VITE_ or commit it. Keep it stable across deployments. QQ_SESSION_SECRET_PREVIOUS is optional for rotation.

Redeploy and check /api/health, /api/dependencies/qq, /api/qq/login/channels, /api/qq/login/status, /api/qq/getSongInfo/0039MnYb0qxYhV. A request to /api/lyric-proxy without a URL should return 400 JSON. The lyric proxy is intentionally restricted to HTTPS QQ musicu for public requests; it does not forward incoming credentials or follow redirects. Other source relays are not implemented in this stage.

Disable CDN caching and sensitive request logging for these API routes. QQ and WeChat QR flows use the original sealed-session handler; QQ Music App QR relay is not implemented. Verify actual login, refresh, anonymous search, lyrics and authorized playback in a browser. See docs/qq-music-deployment.md for upstream behavior and limitations.

## NetEase preview

VITE_NETEASE_API_BASE=/api/netease. No QQ secret required for NetEase. The original browser page store retains its own credentials; same-origin requests send them in a header, and parameters in POST JSON. Do not log request headers or bodies. The adapter restricts routes and request options, initializes the upstream XEAPI public key lazily, and uses a fresh request closure for each invocation. The build patches the pinned dependency's error dumps. No shared account cookie store is introduced. Test cloudsearch, QR login, playback and lyrics before public use; upstream module globals, temporary files and logging require further multi-user security review. No access restrictions are bypassed.

### Origin guard v2

Sensitive requests require same-origin browser Fetch Metadata, or an exact URL origin match when metadata is absent. Cross-site and same-site (different origin) sensitive requests are rejected. Public credential-free reads are exempt only on explicitly selected routes. The diagnostic /api/diagnostic/origin reports fixed enums and booleans only. From the player tab, run fetch('/api/diagnostic/origin', {method:'POST'}).then(r=>r.json()).then(console.log). Run node --test deploy/edgeone/originGuard.test.mjs for the focused guard tests. Fetch Metadata is a browser CSRF defense, not user authentication or protection from direct HTTP clients.

## KuGou preview

VITE_KUGOU_API_BASE=/api/kugou. The pinned SDK runs in lite mode without a listener. The same-origin web transport sends parameters in POST JSON and cookies in the credential header; device identity is returned to the existing browser store. Public search and raster cover relays use fixed target rules, no incoming account credentials, HTTPS and no redirects. The legacy play-info fallback is not enabled on EdgeOne; playback must use authorized SDK responses. Desktop-only VIP renewal is not added. Disable sensitive request logging; test QR sign-in, authorized playback, lyrics, covers and separate browser profiles before public release. No live account probe was available during implementation.

## Guest collection (initial UI integration)

Edit `src/extensions/guest/public-playlists.json` and redeploy. Example entry: `{"providerId":"netease","id":"123456","name":"Actual playlist title"}`. Supported provider IDs: netease, qq, kugou. Use only publicly accessible playlists and authorized playback; no owner credentials. Empty configuration shows only the original login entry. EdgeOne build enables the feature; other builds retain the upstream mode.

This is an initial client-side UI and playback-entry restriction, not server-side authorization. Direct API calls remain governed by existing adapters. Provider login freshness, logout, navigation, queue handling and build require preview testing before production.

### Guest welcome text and audio diagnostics

Set `welcomeText` in `src/extensions/guest/public-playlists.json` to override the guest playlist title; the provider cover and tracks remain unchanged. Redeploy after editing. Audio request logs include `[NetEase audio diagnostic]` with numeric upstream codes, URL presence, preview status and session-presence booleans only. Do not share request headers, cookies or signed URLs. A missing URL is not proof of a specific entitlement or routing issue.

### Anonymous audio compatibility

EdgeOne visitors without a NetEase account use the requested level first. For an upstream item 404 with no URL, retry standard and then the regular `/song/url` at 128 kbps. Explicit entitlement errors and usable previews are not retried. Authenticated users retain their original requested quality. The provider's preview metadata is preserved; no unlocking or account sharing is used. Audio diagnostics include the endpoint and legacy bitrate.

### Native anonymous NetEase playback
The build synchronizes public playlist IDs from the existing guest JSON. Guest playlist/audio/lyric requests use native package calls with empty cookie and standard quality, and validate song membership against a 30-second snapshot. Audio requests use a server-owned device identity. If the native XEAPI endpoint returns HTTP 200 / body code 200 with an empty item 404, the handler tries the regular `song_url` endpoint at 128 kbps using the same server-owned identity. Usable previews and explicit denials are preserved. Account requests for these routes require upstream account verification. This does not authenticate other providers or all generic API routes. Network/production behavior still requires preview verification.

Guest failures include `stage`, a fixed `reason`, and numeric `upstreamStatus` / `upstreamCode` when available. `guest-playlist-snapshot` distinguishes an upstream request failure, an unavailable playlist, an incomplete playlist and an invalid identifier. These diagnostics never include raw upstream errors, cookies or signed audio URLs.
