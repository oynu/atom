# ATOM Network Transparency, Security Architecture & Maintenance

ATOM does not transmit usage analytics, crash telemetry, promotional content, sponsored search suggestions, or browsing activity to any ATOM or third-party telemetry server. At the same time, a real desktop browser requires documented, opt-outtable network connections for threat protection, certificate validation, and filter-list updates.

This document separates eliminated tracking connections from legitimate security and user-initiated connections.

---

## 1. Telemetry & Unnecessary Background Services Disabled

Configured in [firefox-branding.js](../branding/atom/pref/firefox-branding.js) and built with `MOZ_TELEMETRY_REPORTING=` in [mozconfig](../mozconfig):

- **Mozilla Telemetry & Pings (`toolkit.telemetry.*`, `datareporting.*`, `browser.ping-centre.telemetry`, `browser.search.serpEventTelemetry.enabled`):** All disabled, telemetry upload server cleared (`""`).
- **Studies & Remote Experiments (`app.shield.optoutstudies.enabled`, `app.normandy.enabled`, `messaging-system.rsexperimentloader.enabled`):** Disabled; `app.normandy.api_url` cleared.
- **Captive Portal & Connectivity Probes (`network.captive-portal-service.enabled`, `network.connectivity-service.enabled`, `captivedetect.canonicalURL`, `browser.region.network.*`):** Disabled so idle startups do not poll detection URLs.
- **Promotional & Account Services (`identity.fxaccounts.enabled`, `extensions.pocket.enabled`, `browser.discovery.enabled`, `browser.aboutwelcome.enabled`, Activity Stream sponsored/Pocket feeds):** Disabled.
- **Search Keystroke Leakage & Speculative Connects (`browser.urlbar.suggest.searches`, `browser.search.suggest.enabled`, `browser.urlbar.quicksuggest.*`, `browser.urlbar.merino.endpointURL`, `network.dns.disablePrefetch`, `network.predictor.enabled`, `network.http.speculative-parallel-limit`, `browser.prefetch-next`):** Disabled by default. Keystrokes in the address bar stay local unless the user explicitly enables search suggestions in `about:atom-settings#search`.
- **AI / ML Sidebar & Chat (`browser.ml.*`, `browser.aiwindow.enabled`, `atom.ai.enabled`):** Disabled by default; `sidebar.main.tools` cleared so no AI sidebar occupies UI or loads models.
- **Breach Alerts (`signon.management.page.breach-alerts.enabled`):** Disabled.

---

## 2. Legitimate Security & Functional Connections

| Service / Feature | Purpose | Destination / Protocol | User Control |
|---|---|---|---|
| **Google Safe Browsing** | Local hash-prefix list updates & remote reputation checks for malware, phishing, and uncommon/unwanted downloads | Configured upstream Gecko Safe Browsing endpoints (`browser.safebrowsing.*`) | `about:atom-settings#privacy` ("Protect against dangerous websites", "Warn about unsafe downloads") |
| **Certificate Validation (OCSP / CRLite)** | Verifies TLS certificates and checks for revoked certificates via Gecko NSS | Certificate authority OCSP responders & Mozilla CRLite filters | Gecko `security.*` defaults |
| **Remote Settings Security Chains** | Verifies cryptographic signatures for built-in OneCRL revocations, add-on blocklists, and consent rules | `content-signature-2.cdn.mozilla.net` (verified during 15s idle network audit) | Gecko security blocklist & `services.settings.*` |
| **ATOM Shield Filter-List Updates** | Periodic (>72h idle) or manual rule updates compiled from EasyList, EasyPrivacy, Peter Lowe, URLhaus Malware, and Phishing Army | `easylist.to`, `pgl.yoyo.org`, `malware-filter.gitlab.io`, `phishing.army` (HTTPS GET) | `atom.shield.autoUpdateFilters` (`about:atom-settings#privacy` & `about:atom-privacy`) |
| **Extension Updates** | Checks signed XPI updates for user-installed add-ons | Add-on manifest `update_url` / AMO | `about:atom-extensions` ("Check for Updates") |
| **Optional VPN (WireGuard / Windows RAS)** | System-wide encrypted tunnel when configured and explicitly connected by the user | User-configured WireGuard endpoint or Windows RAS server | Toolbar VPN pill / `about:atom-settings#vpn` (no default servers; `Setup required` until configured) |
| **Search Suggestions** | Live query autocomplete | Selected search engine | Disabled by default (`about:atom-settings#search`) |

*Note: Built-in threat protection reduces exposure to known phishing/malware domains and suspicious downloads using upstream lists and Windows security integrations, but cannot detect every zero-day threat or replace operating-system antivirus protection.*

---

## 3. Native Security & Privacy Architecture

- **Process Isolation & Sandboxing:** Upstream Gecko Fission site isolation (`fission.autostart`) and content/socket/GPU sandboxing remain fully enabled. Performance tuning never disables sandboxing or TLS checks.
- **Network Filtering (`AtomShield.sys.mjs`):** Registers `http-on-modify-request` observer in the parent process to enforce domain matching, URL literal patterns, video-ad endpoints, exception rules, custom user filters (`atom-custom-filters.txt`), malware/phishing blocks, and 27 URL tracking parameters prior to network dispatch.
- **Total Cookie Protection & Bounce Tracking:** `network.cookie.cookieBehavior = 5` (cookie partitioning per site) and `privacy.bounceTrackingProtection.mode = 1` are enabled out of the box.
- **Automatic Cookie Consent Rejection (`AtomConsentParent/Child.sys.mjs`):** Enables Gecko `cookiebanners.service.mode = 1` (reject-only) and pairs it with a passive CMP DOM handler supporting 22+ consent platforms including Shadow DOM roots. Only ever clicks explicit reject controls; unresolved banners are marked `"Manual"` rather than silently hidden or marked rejected.
- **HTTPS-First / HTTPS-Only & Mixed Content:** `dom.security.https_only_mode = true` upgrades HTTP navigations to HTTPS whenever possible.
- **WebRTC & VPN Leak Protection (`AtomVpn.sys.mjs`):** When an OS tunnel connects, enables `media.peerconnection.ice.proxy_only_if_behind_proxy` and `media.peerconnection.ice.no_host`, monitors tunnel health, and supports a Windows firewall (`netsh advfirewall`) + browser kill switch toggle (`atom.vpn.killSwitch`) when connected via WireGuard.
- **Private Browsing & Log Privacy:** Events observed in private windows update active UI indicators only for the session and are never persisted to `atom-shield.json` on disk. Logged URL paths strip query strings (`?token=...`), hashes, and credentials, and activity history recording can be disabled completely (`atom.shield.recordDetailedHistory`).

---

## 4. Upstream Gecko ESR Security Maintenance Workflow

ATOM tracks the **Mozilla Firefox ESR 153** baseline (`153.9.0esr`). Rather than maintaining an unpatchable fork:

1. Custom browser source lives isolated in `browser_src/browser/components/atom/`, `browser_src/browser/themes/windows/atom-browser.css`, and `branding/atom/`.
2. Minimal upstream glue edits are applied programmatically by `scripts/apply_atom_patches.py` and kept idempotent across ESR point releases.
3. Updating to a newer ESR security patch release:
   - Extract the updated upstream `firefox-153.x.yesr` tarball into the build directory.
   - Review `scripts/apply_atom_patches.py` anchors and run `python scripts/apply_atom_patches.py --full`.
   - Rebuild filter rules if needed with `python scripts/compile_filters.py`.
   - Execute `mach build && mach package`, sync `dist/ATOM/` and `dist/ATOM-Setup-Win64.exe`, and run `scripts/verify_atom_v3.py`.
