# ATOM Architecture (Gecko ESR 153.9.0 Baseline)

ATOM is a compiled standalone Windows x64 desktop browser built directly from the **Mozilla Gecko 153.9.0esr** engine with zero runtime dependency on Firefox.

## Repository Structure

- `mozconfig`: Standalone build configuration disabling Mozilla telemetry/crash-reporter and pointing `--with-branding` to `browser/branding/atom`.
- `branding/atom/`: Official ATOM application branding, icons (`atom.ico`), installer artwork (NSIS), `brand.ftl`, `aboutDialog.*`, and privacy-first default preferences (`pref/firefox-branding.js`).
- `browser_src/`:
  - `browser/components/atom/`:
    - `AtomShield.sys.mjs`: Native HTTP request/cookie/popup/tracker/malware/query-param filter engine, local SQLite-free JSON accumulator (`atom-shield.json`) with per-day `by_day` bucketing, sanitized activity log, private-browsing persistence guard, Standard/Strict/Custom protection levels, custom user filters (`atom-custom-filters.txt`), automatic >72h idle filter updates, and `benchmarkMatch()` diagnostics.
    - `AtomConsentParent.sys.mjs` & `AtomConsentChild.sys.mjs`: Gecko `cookiebanners` (mode `1` reject-only) coordinator + passive CMP rejector (22+ CMP platforms + Shadow DOM). Separates verified rejections (`rejected`) from unresolved banners (`unresolved` / `"Manual"`).
    - `AtomVpn.sys.mjs`: Real OS-level VPN manager integrating WireGuard for Windows (`wireguard.exe` + `sc query`) and Windows native RAS (`rasdial.exe`) with system-wide routing disclosure, WebRTC leak hardening, and kill-switch support. Reports truthful `Setup required` state when unconfigured.
    - `AtomTabSuspender.sys.mjs`: Discards background tabs inactive past `atom.tabs.suspendMinutes` (`15` min default) while preserving active, pinned, and audio-playing tabs, and triggers debounced heap-minimize reclamation after rapid tab closures (3+ closes within 10s).
    - `AtomUIController.sys.mjs`: Chrome controller managing toolbar widget registration (`#atom-shield-button`, `#atom-vpn-button`), brand mark, anchored Liquid Glass Shield/VPN popovers, theme/density/transparency/reduced-effects/layout attributes, and window lifecycle synchronization.
    - `AtomPageParent.sys.mjs` & `AtomPageChild.sys.mjs`: Privileged `JSWindowActor` bridge between internal `about:*` pages (`about:home`, `about:newtab`, `about:atom-settings`, `about:atom-privacy`, `about:atom-extensions`, `about:atom-downloads`) and browser/OS APIs (`AtomShield`, `AtomVpn`, `SearchService`, `AddonManager`, `Downloads`, `Services.perms`, Windows shell integration).
    - `content/`: Bundled `InterVariable.woff2` (`ATOM Inter`), Cosmic Minimalism monochrome nebula `.webp` wallpapers, orbital SVG icons, shared design tokens (`atom-ui.css` + `atom-shared.js`), `start.*`, `settings.*`, `privacy.*`, `extensions.*`, and `downloads.*`.
  - `browser/themes/windows/atom-browser.css`: Chrome stylesheet defining the Cosmic Minimalism obsidian/graphite/silver palette, restrained Liquid Glass popovers/panels, slim horizontal tabs, pill address bar, optional vertical sidebar cleanup, light theme parity, and reduced-effects/reduced-motion modes.
- `scripts/`:
  - `compile_filters.py`: Compiles EasyList, EasyPrivacy, Peter Lowe, URLhaus Malware, and Phishing Army into `atom-rules.json` + `atom-cosmetic.css`.
  - `apply_atom_patches.py`: Copies `branding/atom` and `browser_src` into `%USERPROFILE%\atom-build\firefox-153.9.0` (overridable via `ATOM_FF_SRC`) and applies upstream Gecko routing/UI/app-identity patches.
  - `verify_atom_v3.py` & `benchmark_atom.py`: Marionette + local fixture end-to-end verification and hardware resource benchmarking against packaged `dist/ATOM/atom.exe`.
- `dist/`: Standalone Windows binary (`dist/ATOM/atom.exe`) and NSIS installer (`dist/ATOM-Setup-Win64.exe`).

## Security & Performance Documentation

- Permitted network connections and ESR patch workflow: [NETWORK_AND_SECURITY.md](NETWORK_AND_SECURITY.md)
- Measured startup, RAM, CPU, tab suspension, and filter-engine overhead: [BENCHMARKS.md](BENCHMARKS.md)
- Third-party and asset licensing: [LICENSES.md](LICENSES.md)
