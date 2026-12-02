# EdgeOne QQ Serverless preview

The build sets VITE_QQ_API_BASE=/api/qq. Configure QQ_SESSION_SECRET as a server-side environment variable in the preview environment, using at least 32 random bytes (e.g. node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"). Never prefix it with VITE_ or commit it. Keep it stable across deployments. QQ_SESSION_SECRET_PREVIOUS is optional for rotation.

Redeploy and check /api/health, /api/dependencies/qq, /api/qq/login/channels, /api/qq/login/status, /api/qq/getSongInfo/0039MnYb0qxYhV. A request to /api/lyric-proxy without a URL should return 400 JSON. The lyric proxy is intentionally restricted to HTTPS QQ musicu for public requests; it does not forward incoming credentials or follow redirects. Other source relays are not implemented in this stage.

Disable CDN caching and sensitive request logging for these API routes. QQ and WeChat QR flows use the original sealed-session handler; QQ Music App QR relay is not implemented. Verify actual login, refresh, anonymous search, lyrics and authorized playback in a browser. See docs/qq-music-deployment.md for upstream behavior and limitations.

## NetEase preview

VITE_NETEASE_API_BASE=/api/netease. No QQ secret required for NetEase. The original browser page store retains its own credentials; same-origin requests send them in a header, and parameters in POST JSON. Do not log request headers or bodies. The adapter restricts routes and request options, initializes the upstream XEAPI public key lazily, and uses a fresh request closure for each invocation. The build patches the pinned dependency's error dumps. No shared account cookie store is introduced. Test cloudsearch, QR login, playback and lyrics before public use; upstream module globals, temporary files and logging require further multi-user security review. No access restrictions are bypassed.

### Origin guard v2

Sensitive requests require same-origin browser Fetch Metadata, or an exact URL origin match when metadata is absent. Cross-site and same-site (different origin) sensitive requests are rejected. Public credential-free reads are exempt only on explicitly selected routes. The diagnostic /api/diagnostic/origin reports fixed enums and booleans only. From the player tab, run fetch('/api/diagnostic/origin', {method:'POST'}).then(r=>r.json()).then(console.log). Run node --test deploy/edgeone/originGuard.test.mjs for the focused guard tests. Fetch Metadata is a browser CSRF defense, not user authentication or protection from direct HTTP clients.
