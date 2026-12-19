/* ATOM Native Network, Cookie, Popup, Threat & Consent Shield (Zero Extensions) */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";
import { NetUtil } from "resource://gre/modules/NetUtil.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
});

XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "SHIELD_ENABLED",
  "atom.shield.enabled",
  true,
  () => AtomShield._syncCosmeticSheet()
);
XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "BLOCK_ADS",
  "atom.shield.blockAds",
  true,
  () => AtomShield._syncCosmeticSheet()
);
XPCOMUtils.defineLazyPreferenceGetter(lazy, "BLOCK_TRACKERS", "atom.shield.blockTrackers", true);
XPCOMUtils.defineLazyPreferenceGetter(lazy, "BLOCK_MALWARE", "atom.shield.blockMalware", true);
XPCOMUtils.defineLazyPreferenceGetter(lazy, "STRIP_PARAMS", "atom.shield.stripParams", true);
XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "COSMETIC_ENABLED",
  "atom.shield.cosmeticEnabled",
  true,
  () => AtomShield._syncCosmeticSheet()
);
XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "RECORD_HISTORY",
  "atom.shield.recordDetailedHistory",
  true
);
XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "AUTO_UPDATE_FILTERS",
  "atom.shield.autoUpdateFilters",
  true
);

const BUNDLED_RULES_URL = "chrome://browser/content/atom/rules/atom-rules.json";
const BUNDLED_COSMETIC_URL = "chrome://browser/content/atom/rules/atom-cosmetic.css";

const FILTER_SOURCES = [
  { name: "EasyList", url: "https://easylist.to/easylist/easylist.txt", cat: "ad" },
  { name: "EasyPrivacy", url: "https://easylist.to/easylist/easyprivacy.txt", cat: "tracker" },
  {
    name: "Peter Lowe",
    url: "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=hosts&showintro=0&mimetype=plaintext",
    cat: "ad",
  },
  {
    name: "URLhaus Malware",
    url: "https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-hosts.txt",
    cat: "malware",
  },
  {
    name: "Phishing Army",
    url: "https://phishing.army/download/phishing_army_blocklist_extended.txt",
    cat: "malware",
  },
];

const VIDEO_AD_URL_PATTERNS = ["/pagead/", "/api/stats/ads", "/ptracking", "/get_midroll_info"];

const DEFAULT_TRACKING_PARAMS = [
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id", "utm_name",
  "fbclid", "gclid", "dclid", "msclkid", "mc_cid", "mc_eid", "yclid", "igshid", "igsh",
  "_hsenc", "_hsmi", "vero_conv", "vero_id", "si", "ref_src", "ref_url", "spm",
  "oly_anon_id", "oly_enc_id", "__s",
];

function getBrowserWindow(browser) {
  try {
    return browser?.ownerDocument?.defaultView || browser?.documentGlobal || null;
  } catch (_) {
    return null;
  }
}

function getLocalDateKey(d = new Date()) {
  let y = d.getFullYear();
  let m = String(d.getMonth() + 1).padStart(2, "0");
  let day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getLocalHourKey(d = new Date()) {
  return `${getLocalDateKey(d)} ${String(d.getHours()).padStart(2, "0")}`;
}

function makeEmptyDayBucket() {
  return {
    ads_blocked: 0,
    trackers_blocked: 0,
    cookies_blocked: 0,
    third_party_cookies: 0,
    popups_blocked: 0,
    malware_blocked: 0,
    consent_banners: 0,
    params_stripped: 0,
  };
}

function makeEmptyToday(dateStr = getLocalDateKey()) {
  return {
    date: dateStr,
    ...makeEmptyDayBucket(),
  };
}

function normalizeHost(host) {
  if (!host) return "";
  let h = String(host).trim().toLowerCase();
  return h.startsWith("www.") ? h.slice(4) : h;
}

function getRegistrableBase(host) {
  let parts = host.split(".");
  return parts.length <= 2 ? host : parts.slice(-2).join(".");
}

function matchDomainSet(host, set) {
  if (!host || set.size === 0) return false;
  let cur = host;
  while (cur) {
    if (set.has(cur)) return true;
    let dot = cur.indexOf(".");
    if (dot === -1) break;
    cur = cur.slice(dot + 1);
  }
  return false;
}

function isValidHostname(host) {
  if (!host || host.length > 253 || !host.includes(".")) return false;
  if (host === "localhost" || host === "0.0.0.0" || host === "127.0.0.1") return false;
  if (!/[a-z]/.test(host)) return false;
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?)+$/.test(
    host
  );
}

function sanitizePathPrefix(uri) {
  try {
    let p = uri?.filePath || "";
    if (!p || p === "/") return "/";
    return p.slice(0, 64);
  } catch (_) {
    return "";
  }
}

function createEmptyStats() {
  return {
    ads_blocked: 0,
    trackers_blocked: 0,
    cookies_blocked: 0,
    third_party_cookies: 0,
    popups_blocked: 0,
    malware_blocked: 0,
    consent_banners: 0,
    params_stripped: 0,
    tabs_suspended: 0,
    today: makeEmptyToday(),
    by_day: {},
    by_site: {},
    timeline: [],
    recent_blocked: [],
  };
}

function createEmptyTabRecord() {
  return {
    total: 0,
    ads: 0,
    trackers: 0,
    cookies: 0,
    cookiesIsolated: 0,
    popups: 0,
    malware: 0,
    consentRejected: 0,
    consentUnresolved: 0,
    consentCmp: "",
    consentStatus: "none", // none | rejected | unresolved
  };
}

export const AtomShield = {
  _initialized: false,
  _rulesLoaded: false,
  _cosmeticURI: null,
  _customCosmeticURI: null,
  _killSwitchEngaged: false,
  _saveTimer: null,
  _notifyTimer: null,
  _autoUpdateChecked: false,
  _recentDedupe: new Map(),
  _customFiltersText: "",
  _customRules: {
    blockDomains: new Set(),
    exceptionDomains: new Set(),
    cosmeticSelectors: [],
  },
  _rules: {
    adDomains: new Set(),
    trackerDomains: new Set(),
    malwareDomains: new Set(),
    thirdPartyDomains: new Set(),
    exceptionDomains: new Set(),
    urlPatterns: [],
    trackingParams: new Set(DEFAULT_TRACKING_PARAMS),
    meta: {
      updated_at_epoch: 0,
      ad_domains_count: 0,
      tracker_domains_count: 0,
      malware_domains_count: 0,
      third_party_domains_count: 0,
      exception_domains_count: 0,
      url_patterns_count: 0,
      cosmetic_selectors_count: 0,
      sources: [],
    },
  },
  _stats: createEmptyStats(),
  _allowlist: new Set(),
  _tabCounts: new WeakMap(),
  _tabSeq: 0,
  _tabIds: new WeakMap(),

  get _statePath() {
    return PathUtils.join(PathUtils.profileDir, "atom-shield.json");
  },

  get _customRulesPath() {
    return PathUtils.join(PathUtils.profileDir, "atom-filters", "atom-rules.json");
  },

  get _userFiltersPath() {
    return PathUtils.join(PathUtils.profileDir, "atom-custom-filters.txt");
  },

  setKillSwitchEngaged(engaged) {
    this._killSwitchEngaged = Boolean(engaged);
    Services.obs.notifyObservers(null, "atom-shield-updated");
  },

  init() {
    if (this._initialized) return;
    this._initialized = true;

    Services.obs.addObserver(this, "http-on-modify-request");
    Services.obs.addObserver(this, "cookie-rejected");
    Services.obs.addObserver(this, "cookie-changed");
    Services.obs.addObserver(this, "private-cookie-changed");
    Services.obs.addObserver(this, "quit-application");

    this._loadPersistedState().catch(e => console.error("AtomShield state load:", e));
    this._loadRules().catch(e => console.error("AtomShield rules load:", e));
    this._loadUserFilters().catch(e => console.error("AtomShield user filters load:", e));
  },

  _getTabId(tab) {
    if (!tab) return 0;
    let id = this._tabIds.get(tab);
    if (!id) {
      this._tabSeq += 1;
      id = this._tabSeq;
      this._tabIds.set(tab, id);
    }
    return id;
  },

  _isTabPrivate(tab) {
    try {
      if (!tab) return false;
      if (tab.linkedBrowser) {
        return lazy.PrivateBrowsingUtils.isBrowserPrivate(tab.linkedBrowser);
      }
      let win = getBrowserWindow(tab);
      return win ? lazy.PrivateBrowsingUtils.isWindowPrivate(win) : false;
    } catch (_) {
      return false;
    }
  },

  _isChannelPrivate(channel, tab) {
    try {
      if (channel?.loadInfo?.originAttributes?.privateBrowsingId > 0) return true;
      if (tab) return this._isTabPrivate(tab);
    } catch (_) {}
    return false;
  },

  _ensureToday() {
    let cur = getLocalDateKey();
    if (!this._stats.today || this._stats.today.date !== cur) {
      this._stats.today = makeEmptyToday(cur);
    }
    if (!this._stats.by_day || typeof this._stats.by_day !== "object") {
      this._stats.by_day = {};
    }
    if (!this._stats.by_day[cur]) {
      this._stats.by_day[cur] = makeEmptyDayBucket();
      let days = Object.keys(this._stats.by_day).sort();
      if (days.length > 35) {
        for (let i = 0; i < days.length - 35; i++) {
          delete this._stats.by_day[days[i]];
        }
      }
    }
  },

  async _loadPersistedState() {
    try {
      if (await IOUtils.exists(this._statePath)) {
        let raw = await IOUtils.readUTF8(this._statePath);
        let data = JSON.parse(raw);
        if (data.stats) {
          let base = createEmptyStats();
          Object.assign(base, data.stats);
          if (!base.by_site || typeof base.by_site !== "object") base.by_site = {};
          if (!base.by_day || typeof base.by_day !== "object") base.by_day = {};
          if (!Array.isArray(base.timeline)) base.timeline = [];
          if (!Array.isArray(base.recent_blocked)) base.recent_blocked = [];
          if (!base.today || base.today.date !== getLocalDateKey()) {
            base.today = makeEmptyToday();
          }
          this._stats = base;
        }
        if (Array.isArray(data.allowlist)) {
          this._allowlist = new Set(data.allowlist.map(normalizeHost).filter(Boolean));
        }
      }
    } catch (e) {
      console.error("AtomShield _loadPersistedState error:", e);
    }
  },

  _scheduleSave() {
    if (this._saveTimer) return;
    let timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    this._saveTimer = timer;
    timer.initWithCallback(
      () => {
        this._saveTimer = null;
        this._saveNow();
      },
      1500,
      Ci.nsITimer.TYPE_ONE_SHOT
    );
  },

  _saveNow() {
    try {
      this._ensureToday();
      let payload = JSON.stringify({
        stats: this._stats,
        allowlist: Array.from(this._allowlist),
      });
      IOUtils.writeUTF8(this._statePath, payload).catch(() => {});
    } catch (_) {}
  },

  async _loadRules() {
    let data = null;
    try {
      if (await IOUtils.exists(this._customRulesPath)) {
        let raw = await IOUtils.readUTF8(this._customRulesPath);
        data = JSON.parse(raw);
      }
    } catch (_) {}

    if (!data) {
      try {
        let res = await fetch(BUNDLED_RULES_URL);
        if (res.ok) data = await res.json();
      } catch (_) {}
    }

    if (!data) {
      try {
        let raw = await new Promise((resolve, reject) => {
          NetUtil.asyncFetch(
            { uri: BUNDLED_RULES_URL, loadUsingSystemPrincipal: true },
            (inputStream, status) => {
              if (!Components.isSuccessCode(status)) {
                reject(new Error(`NetUtil status ${status}`));
                return;
              }
              try {
                resolve(
                  NetUtil.readInputStreamToString(inputStream, inputStream.available(), {
                    charset: "UTF-8",
                  })
                );
              } catch (err) {
                reject(err);
              }
            }
          );
        });
        data = JSON.parse(raw);
      } catch (e) {
        console.error("AtomShield bundled rules fallback failed:", e);
      }
    }

    if (data) {
      this._applyRulesObject(data);
    }
    this._syncCosmeticSheet();
    this._maybeScheduleAutoUpdate();
  },

  _applyRulesObject(data) {
    this._rules.adDomains = new Set(data.ad_domains || []);
    this._rules.trackerDomains = new Set(data.tracker_domains || []);
    this._rules.malwareDomains = new Set(data.malware_domains || []);
    this._rules.thirdPartyDomains = new Set(data.third_party_domains || []);
    this._rules.exceptionDomains = new Set(data.exception_domains || []);
    this._rules.urlPatterns = Array.isArray(data.url_patterns) ? data.url_patterns : [];
    this._rules.trackingParams = new Set(
      Array.isArray(data.tracking_params) && data.tracking_params.length
        ? data.tracking_params
        : DEFAULT_TRACKING_PARAMS
    );
    if (data.meta) {
      this._rules.meta = data.meta;
    }
    this._rulesLoaded = true;
  },

  _maybeScheduleAutoUpdate() {
    if (this._autoUpdateChecked || !lazy.AUTO_UPDATE_FILTERS) return;
    this._autoUpdateChecked = true;
    let updated = Number(this._rules.meta?.updated_at_epoch || 0);
    let ageSec = Math.floor(Date.now() / 1000) - updated;
    if (updated > 0 && ageSec > 72 * 3600) {
      ChromeUtils.idleDispatch(() => {
        this.updateFilterLists().catch(() => {});
      });
    }
  },

  async _loadUserFilters() {
    try {
      if (await IOUtils.exists(this._userFiltersPath)) {
        this._customFiltersText = await IOUtils.readUTF8(this._userFiltersPath);
        this._parseUserFilters(this._customFiltersText);
      }
    } catch (_) {}
    this._syncCosmeticSheet();
  },

  _parseUserFilters(text) {
    let blockDomains = new Set();
    let exceptionDomains = new Set();
    let cosmeticSelectors = [];

    for (let raw of String(text || "").split(/\r?\n/)) {
      let line = raw.trim();
      if (!line || line[0] === "!") continue;
      if (line.startsWith("@@||")) {
        let dom = line.slice(4).split("$")[0].replace(/\^$/, "").toLowerCase();
        if (isValidHostname(dom)) exceptionDomains.add(dom);
      } else if (line.startsWith("||")) {
        let dom = line.slice(2).split("$")[0].replace(/\^$/, "").toLowerCase();
        if (isValidHostname(dom)) blockDomains.add(dom);
      } else if (line.startsWith("##") && !line.startsWith("##+js")) {
        let sel = line.slice(2).trim();
        if (/^[.#A-Za-z0-9_ \[\]="':-]+$/.test(sel) && sel.length >= 2 && sel.length <= 120) {
          cosmeticSelectors.push(sel);
        }
      } else if (!line.includes(" ") && !line.includes("/") && line.includes(".")) {
        let dom = normalizeHost(line);
        if (isValidHostname(dom)) blockDomains.add(dom);
      }
    }

    this._customRules = { blockDomains, exceptionDomains, cosmeticSelectors };
  },

  getCustomFilters() {
    return this._customFiltersText;
  },

  async saveCustomFilters(text) {
    this._customFiltersText = String(text || "");
    this._parseUserFilters(this._customFiltersText);
    await IOUtils.writeUTF8(this._userFiltersPath, this._customFiltersText);
    this._syncCosmeticSheet();
    Services.obs.notifyObservers(null, "atom-shield-updated");
    return {
      blockCount: this._customRules.blockDomains.size,
      exceptionCount: this._customRules.exceptionDomains.size,
      cosmeticCount: this._customRules.cosmeticSelectors.length,
    };
  },

  _syncCosmeticSheet() {
    try {
      let sss = Cc["@mozilla.org/content/style-sheet-service;1"].getService(
        Ci.nsIStyleSheetService
      );
      if (!this._cosmeticURI) {
        this._cosmeticURI = Services.io.newURI(BUNDLED_COSMETIC_URL);
      }
      let shouldBeActive = lazy.SHIELD_ENABLED && lazy.BLOCK_ADS && lazy.COSMETIC_ENABLED;
      let isReg = sss.sheetRegistered(this._cosmeticURI, sss.USER_SHEET);
      if (shouldBeActive && !isReg) {
        sss.loadAndRegisterSheet(this._cosmeticURI, sss.USER_SHEET);
      } else if (!shouldBeActive && isReg) {
        sss.unregisterSheet(this._cosmeticURI, sss.USER_SHEET);
      }

      if (this._customCosmeticURI && sss.sheetRegistered(this._customCosmeticURI, sss.USER_SHEET)) {
        sss.unregisterSheet(this._customCosmeticURI, sss.USER_SHEET);
        this._customCosmeticURI = null;
      }
      if (shouldBeActive && this._customRules.cosmeticSelectors.length > 0) {
        let css = this._customRules.cosmeticSelectors.join(", ") + " { display: none !important; }";
        this._customCosmeticURI = Services.io.newURI(
          "data:text/css;charset=utf-8," + encodeURIComponent(css)
        );
        sss.loadAndRegisterSheet(this._customCosmeticURI, sss.USER_SHEET);
      }
    } catch (e) {
      console.error("AtomShield _syncCosmeticSheet error:", e);
    }
  },

  getProtectionLevel() {
    if (!Services.prefs.getBoolPref("atom.shield.enabled", true)) return "off";
    return Services.prefs.getStringPref("atom.shield.level", "standard");
  },

  setProtectionLevel(level) {
    if (level === "strict") {
      Services.prefs.setStringPref("atom.shield.level", "strict");
      Services.prefs.setBoolPref("atom.shield.enabled", true);
      Services.prefs.setBoolPref("atom.shield.blockAds", true);
      Services.prefs.setBoolPref("atom.shield.blockTrackers", true);
      Services.prefs.setBoolPref("atom.shield.blockMalware", true);
      Services.prefs.setBoolPref("atom.shield.stripParams", true);
      Services.prefs.setBoolPref("atom.shield.cosmeticEnabled", true);
      Services.prefs.setBoolPref("atom.consent.autoReject", true);
      Services.prefs.setStringPref("browser.contentblocking.category", "strict");
      Services.prefs.setIntPref("network.cookie.cookieBehavior", 5);
      Services.prefs.setBoolPref("privacy.trackingprotection.enabled", true);
      Services.prefs.setBoolPref("privacy.trackingprotection.socialtracking.enabled", true);
      Services.prefs.setBoolPref("privacy.trackingprotection.fingerprinting.enabled", true);
      Services.prefs.setBoolPref("privacy.trackingprotection.cryptomining.enabled", true);
      Services.prefs.setBoolPref("privacy.trackingprotection.emailtracking.enabled", true);
      Services.prefs.setBoolPref("privacy.fingerprintingProtection", true);
      Services.prefs.setIntPref("privacy.bounceTrackingProtection.mode", 1);
      Services.prefs.setBoolPref("dom.security.https_only_mode", true);
      Services.prefs.setBoolPref("dom.security.https_only_mode_pbm", true);
      Services.prefs.setBoolPref("privacy.query_stripping.enabled", true);
    } else if (level === "standard") {
      Services.prefs.setStringPref("atom.shield.level", "standard");
      Services.prefs.setBoolPref("atom.shield.enabled", true);
      Services.prefs.setBoolPref("atom.shield.blockAds", true);
      Services.prefs.setBoolPref("atom.shield.blockTrackers", true);
      Services.prefs.setBoolPref("atom.shield.blockMalware", true);
      Services.prefs.setBoolPref("atom.shield.stripParams", true);
      Services.prefs.setBoolPref("atom.shield.cosmeticEnabled", true);
      Services.prefs.setBoolPref("atom.consent.autoReject", true);
      Services.prefs.setStringPref("browser.contentblocking.category", "strict");
      Services.prefs.setIntPref("network.cookie.cookieBehavior", 5);
      Services.prefs.setBoolPref("privacy.trackingprotection.enabled", true);
      Services.prefs.setBoolPref("privacy.trackingprotection.socialtracking.enabled", true);
      Services.prefs.setBoolPref("privacy.trackingprotection.fingerprinting.enabled", true);
      Services.prefs.setBoolPref("privacy.trackingprotection.cryptomining.enabled", true);
      Services.prefs.setBoolPref("privacy.fingerprintingProtection", false);
      Services.prefs.setIntPref("privacy.bounceTrackingProtection.mode", 1);
      Services.prefs.setBoolPref("dom.security.https_only_mode", true);
      Services.prefs.setBoolPref("dom.security.https_only_mode_pbm", true);
    } else {
      Services.prefs.setStringPref("atom.shield.level", "custom");
    }
    this._syncCosmeticSheet();
    Services.obs.notifyObservers(null, "atom-shield-updated");
  },

  _scheduleNotify() {
    if (this._notifyTimer) return;
    let timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    this._notifyTimer = timer;
    timer.initWithCallback(
      () => {
        this._notifyTimer = null;
        try {
          Services.obs.notifyObservers(null, "atom-shield-updated");
        } catch (_) {}
      },
      300,
      Ci.nsITimer.TYPE_ONE_SHOT
    );
  },

  observe(subject, topic) {
    if (topic === "quit-application") {
      if (this._saveTimer) {
        this._saveTimer.cancel();
        this._saveTimer = null;
      }
      if (this._notifyTimer) {
        this._notifyTimer.cancel();
        this._notifyTimer = null;
      }
      this._saveNow();
      try {
        Services.obs.removeObserver(this, "http-on-modify-request");
        Services.obs.removeObserver(this, "cookie-rejected");
        Services.obs.removeObserver(this, "cookie-changed");
        Services.obs.removeObserver(this, "private-cookie-changed");
        Services.obs.removeObserver(this, "quit-application");
      } catch (_) {}
      return;
    }

    if (topic === "cookie-changed" || topic === "private-cookie-changed") {
      try {
        if (!lazy.SHIELD_ENABLED) return;
        let notif = subject.QueryInterface(Ci.nsICookieNotification);
        if (
          notif.action === Ci.nsICookieNotification.COOKIE_ADDED &&
          notif.cookie &&
          notif.cookie.originAttributes?.partitionKey
        ) {
          let partitionKey = String(notif.cookie.originAttributes.partitionKey || "");
          if (partitionKey) {
            let cookieHost = normalizeHost(notif.cookie.rawHost || notif.cookie.host || "");
            let browser = notif.browsingContext?.top?.embedderElement;
            let win = getBrowserWindow(browser);
            let tab = win?.gBrowser?.getTabForBrowser?.(browser) || null;
            let isPrivate = topic === "private-cookie-changed" || this._isTabPrivate(tab);
            let pageHost = normalizeHost(browser?.currentURI?.host || "");
            if (!pageHost) {
              let inner = partitionKey.replace(/^\(/, "").replace(/\)$/, "");
              let parts = inner.split(",");
              if (parts.length >= 2) {
                pageHost = normalizeHost(parts[1] || "");
              }
            }
            if (!pageHost || !this._allowlist.has(pageHost)) {
              this.recordCookieEvent(
                "third_party_cookie",
                cookieHost || pageHost,
                pageHost || cookieHost,
                tab,
                isPrivate
              );
            }
          }
        }
      } catch (_) {}
      return;
    }

    if (topic === "cookie-rejected") {
      try {
        if (!lazy.SHIELD_ENABLED) return;
        let uri = subject.QueryInterface(Ci.nsIURI);
        let host = normalizeHost(uri.host || "");
        if (host && !this._allowlist.has(host)) {
          this.recordCookieEvent("cookie", host, host, null, false);
        }
      } catch (_) {}
      return;
    }

    if (topic !== "http-on-modify-request") return;

    let channel;
    try {
      channel = subject.QueryInterface(Ci.nsIHttpChannel);
    } catch (_) {
      return;
    }

    let uri = channel.URI;
    if (!uri) return;
    let scheme = uri.scheme;
    if (scheme !== "http" && scheme !== "https") return;

    let reqHost = "";
    try {
      reqHost = normalizeHost(uri.host);
    } catch (_) {
      return;
    }
    if (!reqHost) return;

    // VPN Kill-Switch: prevent silent fallback to unprotected network if active tunnel dropped
    if (this._killSwitchEngaged && reqHost !== "127.0.0.1" && reqHost !== "localhost") {
      try {
        channel.cancel(Cr.NS_ERROR_OFFLINE);
      } catch (_) {}
      return;
    }

    if (reqHost === "127.0.0.1" || reqHost === "localhost") return;

    let isDoc = false;
    try {
      isDoc =
        channel.loadInfo &&
        channel.loadInfo.externalContentPolicyType === Ci.nsIContentPolicy.TYPE_DOCUMENT;
    } catch (_) {}

    let pageHost = isDoc ? reqHost : this._extractPageHost(channel);
    let tab = this._getTabForChannel(channel);
    let isPrivate = this._isChannelPrivate(channel, tab);

    // Strip known tracking query parameters on top-level GET navigations
    if (
      isDoc &&
      channel.requestMethod === "GET" &&
      lazy.SHIELD_ENABLED &&
      lazy.STRIP_PARAMS &&
      !this._allowlist.has(reqHost)
    ) {
      let cleanURI = this._stripTrackingParams(uri);
      if (cleanURI) {
        try {
          channel.redirectTo(cleanURI);
          this._recordCategoryEvent({
            category: "param",
            domain: reqHost,
            pageHost: reqHost,
            description: "Tracking URL parameter removed",
            rule: "Tracking parameter rule",
            source: "ATOM Privacy",
            path: sanitizePathPrefix(uri),
            tab,
            isPrivate,
            delta: 1,
          });
          return;
        } catch (_) {}
      }
    }

    if (!lazy.SHIELD_ENABLED || !this._rulesLoaded) return;
    if (pageHost && this._allowlist.has(pageHost)) return;
    if (isDoc && this._allowlist.has(reqHost)) return;
    if (
      matchDomainSet(reqHost, this._customRules.exceptionDomains) ||
      matchDomainSet(reqHost, this._rules.exceptionDomains)
    ) {
      return;
    }
    if (reqHost === "googlevideo.com" || reqHost.endsWith(".googlevideo.com")) return;

    let match = this._matchRequest(reqHost, uri.pathQueryRef || "", pageHost, isDoc);
    if (match) {
      try {
        channel.cancel(Cr.NS_BINDING_ABORTED);
        this._recordCategoryEvent({
          category: match.category,
          domain: reqHost,
          pageHost: pageHost || reqHost,
          description: match.description,
          rule: match.rule,
          source: match.source,
          path: sanitizePathPrefix(uri),
          tab,
          isPrivate,
          delta: 1,
        });
      } catch (_) {}
    }
  },

  _matchRequest(reqHost, pathQuery, pageHost, isDoc) {
    if (lazy.BLOCK_MALWARE && matchDomainSet(reqHost, this._rules.malwareDomains)) {
      return {
        category: "malware",
        description: "Malicious or phishing domain blocked",
        rule: `||${reqHost}^`,
        source: "URLhaus / Phishing Army",
      };
    }
    if (isDoc) return null;

    if (matchDomainSet(reqHost, this._customRules.blockDomains)) {
      return {
        category: "ad",
        description: "Blocked by custom user filter",
        rule: `||${reqHost}^`,
        source: "Custom Filters",
      };
    }

    let isThirdParty =
      Boolean(pageHost) && getRegistrableBase(reqHost) !== getRegistrableBase(pageHost);

    if (lazy.BLOCK_ADS && matchDomainSet(reqHost, this._rules.adDomains)) {
      if (!this._rules.thirdPartyDomains.has(reqHost) || isThirdParty) {
        return {
          category: "ad",
          description: "Advertising network request blocked",
          rule: `||${reqHost}^`,
          source: "EasyList / Peter Lowe",
        };
      }
    }
    if (lazy.BLOCK_ADS && VIDEO_AD_URL_PATTERNS.some(pat => pathQuery.includes(pat))) {
      return {
        category: "ad",
        description: "Video or inline ad request blocked",
        rule: "Video ad endpoint",
        source: "ATOM Shield",
      };
    }
    if (lazy.BLOCK_TRACKERS && matchDomainSet(reqHost, this._rules.trackerDomains)) {
      return {
        category: "tracker",
        description: "Cross-site tracker blocked",
        rule: `||${reqHost}^`,
        source: "EasyPrivacy",
      };
    }
    if (
      lazy.BLOCK_TRACKERS &&
      isThirdParty &&
      matchDomainSet(reqHost, this._rules.thirdPartyDomains)
    ) {
      return {
        category: "tracker",
        description: "Third-party tracking request blocked",
        rule: `||${reqHost}^$third-party`,
        source: "EasyPrivacy",
      };
    }
    if (lazy.BLOCK_ADS && isThirdParty && this._rules.urlPatterns.length > 0 && pathQuery.length >= 14) {
      for (let pat of this._rules.urlPatterns) {
        if (pathQuery.includes(pat)) {
          return {
            category: "ad",
            description: "Advertising resource pattern blocked",
            rule: pat,
            source: "EasyList",
          };
        }
      }
    }
    return null;
  },

  benchmarkMatch(urls) {
    let parsed = (urls || []).map(u => {
      try {
        let uri = Services.io.newURI(u);
        return { host: normalizeHost(uri.host), pq: uri.pathQueryRef || "" };
      } catch (_) {
        return null;
      }
    }).filter(Boolean);
    let t0 = ChromeUtils.now();
    let matched = 0;
    for (let item of parsed) {
      if (this._matchRequest(item.host, item.pq, "benchmark.example", false)) {
        matched += 1;
      }
    }
    let elapsedMs = ChromeUtils.now() - t0;
    return {
      tested: parsed.length,
      matched,
      elapsedMs,
      perRequestUs: parsed.length ? (elapsedMs * 1000) / parsed.length : 0,
    };
  },

  recordCookieEvent(type, domain, pageHost, tab, isPrivate = false) {
    let cat = type === "third_party_cookie" ? "third_party_cookie" : "cookie";
    let desc =
      cat === "third_party_cookie"
        ? "Third-party cookie isolated to this site"
        : "Tracking cookie blocked";
    this._recordCategoryEvent({
      category: cat,
      domain: normalizeHost(domain) || normalizeHost(pageHost) || "third-party",
      pageHost: normalizeHost(pageHost) || normalizeHost(domain) || "",
      description: desc,
      rule: cat === "third_party_cookie" ? "dFPI Partition" : "Cookie Policy",
      source: "Gecko Total Cookie Protection",
      path: "",
      tab,
      isPrivate: isPrivate || this._isTabPrivate(tab),
      delta: 1,
    });
  },

  recordPopupBlocked(pageHost, countDelta, tab, isRedirect = false) {
    let delta = Math.max(1, countDelta || 1);
    let host = normalizeHost(pageHost);
    let desc = isRedirect ? "Unwanted automatic redirect blocked" : "Unwanted pop-up window blocked";
    this._recordCategoryEvent({
      category: "popup",
      domain: host || "popup",
      pageHost: host,
      description: desc,
      rule: isRedirect ? "Redirect Blocker" : "Pop-up Blocker",
      source: "Gecko",
      path: "",
      tab,
      isPrivate: this._isTabPrivate(tab),
      delta,
    });
  },

  recordConsentBanner(pageHost, cmpName, tab, isPrivate = false) {
    let host = normalizeHost(pageHost);
    let label = cmpName
      ? `Cookie consent banner rejected (${cmpName})`
      : "Cookie consent banner rejected";
    this._recordCategoryEvent({
      category: "consent",
      domain: host || "consent",
      pageHost: host,
      description: label,
      rule: cmpName || "Consent Rule",
      source: "ATOM Consent",
      path: "",
      tab,
      isPrivate: isPrivate || this._isTabPrivate(tab),
      delta: 1,
    });
  },

  recordConsentUnresolved(pageHost, cmpName, tab) {
    if (!tab) return;
    let rec = this._tabCounts.get(tab) || createEmptyTabRecord();
    if (rec.consentStatus === "none") {
      rec.consentStatus = "unresolved";
      rec.consentUnresolved += 1;
      rec.consentCmp = cmpName || "Consent Banner";
      this._tabCounts.set(tab, rec);
      Services.obs.notifyObservers(tab, "atom-shield-tab-updated");
    }
  },

  recordTrackerFromETP(domain, pageHost, label, tab) {
    this._recordCategoryEvent({
      category: "tracker",
      domain: normalizeHost(domain) || normalizeHost(pageHost) || "tracker",
      pageHost: normalizeHost(pageHost) || "",
      description: label || "Fingerprinting or tracking script blocked",
      rule: "ETP",
      source: "Gecko ETP",
      path: "",
      tab,
      isPrivate: this._isTabPrivate(tab),
      delta: 1,
    });
  },

  _isDuplicateBurst(tab, pageHost, domain, category, path) {
    let nowMs = Date.now();
    let tabKey = this._getTabId(tab);
    let key = `${tabKey}|${pageHost}|${domain}|${category}|${path}`;
    let prev = this._recentDedupe.get(key);
    if (prev && nowMs - prev < 1000) {
      return true;
    }
    this._recentDedupe.set(key, nowMs);
    if (this._recentDedupe.size > 400) {
      for (let [k, ts] of this._recentDedupe) {
        if (nowMs - ts > 2500) this._recentDedupe.delete(k);
        if (this._recentDedupe.size <= 250) break;
      }
    }
    return false;
  },

  _recordCategoryEvent({
    category,
    domain,
    pageHost,
    description,
    rule = "",
    source = "",
    path = "",
    tab = null,
    isPrivate = false,
    delta = 1,
  }) {
    if (this._isDuplicateBurst(tab, pageHost, domain, category, path)) {
      return;
    }

    if (tab) {
      this._incrementTabCount(tab, category, delta, rule);
    }

    // Never persist browsing sites, timeline, or blocked log entries for Private Browsing tabs
    if (isPrivate) {
      return;
    }

    this._ensureToday();
    let curDay = getLocalDateKey();
    let dayBucket = this._stats.by_day[curDay];

    const fieldMap = {
      ad: "ads_blocked",
      tracker: "trackers_blocked",
      cookie: "cookies_blocked",
      third_party_cookie: "third_party_cookies",
      popup: "popups_blocked",
      malware: "malware_blocked",
      consent: "consent_banners",
      param: "params_stripped",
    };
    let field = fieldMap[category];
    if (field) {
      this._stats[field] = (this._stats[field] || 0) + delta;
      this._stats.today[field] = (this._stats.today[field] || 0) + delta;
      dayBucket[field] = (dayBucket[field] || 0) + delta;
    }

    if (lazy.RECORD_HISTORY) {
      if (pageHost) {
        let site = this._stats.by_site[pageHost];
        if (!site) {
          site = {
            total: 0,
            ad: 0,
            tracker: 0,
            cookie: 0,
            third_party_cookie: 0,
            popup: 0,
            malware: 0,
            consent: 0,
            param: 0,
          };
          this._stats.by_site[pageHost] = site;
          let keys = Object.keys(this._stats.by_site);
          if (keys.length > 180) {
            keys.sort(
              (a, b) => (this._stats.by_site[a]?.total || 0) - (this._stats.by_site[b]?.total || 0)
            );
            for (let i = 0; i < keys.length - 150; i++) {
              delete this._stats.by_site[keys[i]];
            }
          }
        }
        site.total += delta;
        site[category] = (site[category] || 0) + delta;
      }

      let hourKey = getLocalHourKey();
      let lastBucket = this._stats.timeline[this._stats.timeline.length - 1];
      if (!lastBucket || lastBucket.hour !== hourKey) {
        lastBucket = {
          hour: hourKey,
          total: 0,
          ad: 0,
          tracker: 0,
          cookie: 0,
          third_party_cookie: 0,
          popup: 0,
          malware: 0,
          consent: 0,
          param: 0,
        };
        this._stats.timeline.push(lastBucket);
        if (this._stats.timeline.length > 24) {
          this._stats.timeline.splice(0, this._stats.timeline.length - 24);
        }
      }
      lastBucket.total += delta;
      lastBucket[category] = (lastBucket[category] || 0) + delta;

      this._stats.recent_blocked.unshift({
        timestamp: Math.floor(Date.now() / 1000),
        category,
        description,
        domain,
        page_host: pageHost,
        rule: String(rule || "").slice(0, 64),
        source: String(source || "").slice(0, 40),
        path: String(path || "").slice(0, 64),
      });
      if (this._stats.recent_blocked.length > 150) {
        this._stats.recent_blocked.length = 150;
      }
    }

    this._scheduleSave();
    this._scheduleNotify();
  },

  _extractPageHost(channel) {
    try {
      let li = channel.loadInfo;
      if (!li) return "";
      let bc = li.browsingContext || li.targetBrowsingContext || li.associatedBrowsingContext;
      let topPrincipal = bc?.top?.currentWindowGlobal?.documentPrincipal;
      let p = topPrincipal || li.loadingPrincipal || li.triggeringPrincipal;
      if (p && p.URI && p.URI.host) {
        return normalizeHost(p.URI.host);
      }
    } catch (_) {}
    return "";
  },

  _getTabForChannel(channel) {
    try {
      let li = channel.loadInfo;
      if (!li) return null;
      let bc = li.browsingContext || li.targetBrowsingContext || li.associatedBrowsingContext;
      let topBC = bc?.top;
      if (!topBC || !topBC.embedderElement) return null;
      let browser = topBC.embedderElement;
      let win = getBrowserWindow(browser);
      if (win && win.gBrowser && win.gBrowser.getTabForBrowser) {
        return win.gBrowser.getTabForBrowser(browser);
      }
    } catch (_) {}
    return null;
  },

  _stripTrackingParams(uri) {
    if (!uri.query) return null;
    let parts = uri.query.split("&");
    let kept = [];
    let stripped = 0;
    for (let p of parts) {
      if (!p) continue;
      let eq = p.indexOf("=");
      let key = (eq >= 0 ? p.slice(0, eq) : p).toLowerCase();
      if (this._rules.trackingParams.has(key) || key.startsWith("utm_")) {
        stripped += 1;
      } else {
        kept.push(p);
      }
    }
    if (stripped === 0) return null;
    let base = uri.spec.split("?")[0];
    let cleanSpec = kept.length > 0 ? base + "?" + kept.join("&") : base;
    if (uri.ref) cleanSpec += "#" + uri.ref;
    try {
      return Services.io.newURI(cleanSpec);
    } catch (_) {
      return null;
    }
  },

  _incrementTabCount(tab, category, delta = 1, rule = "") {
    let rec = this._tabCounts.get(tab) || createEmptyTabRecord();
    rec.total += delta;
    if (category === "ad") rec.ads += delta;
    else if (category === "cookie") rec.cookies += delta;
    else if (category === "third_party_cookie") rec.cookiesIsolated += delta;
    else if (category === "popup") rec.popups += delta;
    else if (category === "malware") rec.malware += delta;
    else if (category === "consent") {
      rec.consentRejected += delta;
      rec.consentStatus = "rejected";
      if (rule) rec.consentCmp = rule;
    } else {
      rec.trackers += delta;
    }
    this._tabCounts.set(tab, rec);
    Services.obs.notifyObservers(tab, "atom-shield-tab-updated");
  },

  getTabStats(tab) {
    return (tab && this._tabCounts.get(tab)) || createEmptyTabRecord();
  },

  resetTabStats(tab) {
    if (tab) {
      this._tabCounts.delete(tab);
      Services.obs.notifyObservers(tab, "atom-shield-tab-updated");
    }
  },

  _sumDays(dayCount) {
    this._ensureToday();
    let out = makeEmptyDayBucket();
    let now = new Date();
    for (let i = 0; i < dayCount; i++) {
      let d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      let k = getLocalDateKey(d);
      let b = this._stats.by_day[k];
      if (!b) continue;
      for (let prop of Object.keys(out)) {
        out[prop] += b[prop] || 0;
      }
    }
    return out;
  },

  getSnapshot() {
    this._ensureToday();
    let days14 = [];
    let now = new Date();
    for (let i = 13; i >= 0; i--) {
      let d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      let k = getLocalDateKey(d);
      let b = this._stats.by_day[k] || makeEmptyDayBucket();
      let total =
        (b.ads_blocked || 0) +
        (b.trackers_blocked || 0) +
        (b.cookies_blocked || 0) +
        (b.third_party_cookies || 0) +
        (b.popups_blocked || 0) +
        (b.malware_blocked || 0) +
        (b.consent_banners || 0);
      days14.push({ date: k, total, ...b });
    }

    return {
      enabled: lazy.SHIELD_ENABLED,
      level: this.getProtectionLevel(),
      blockAds: lazy.BLOCK_ADS,
      blockTrackers: lazy.BLOCK_TRACKERS,
      blockMalware: lazy.BLOCK_MALWARE,
      stripParams: lazy.STRIP_PARAMS,
      cosmeticEnabled: lazy.COSMETIC_ENABLED,
      recordDetailedHistory: lazy.RECORD_HISTORY,
      autoUpdateFilters: lazy.AUTO_UPDATE_FILTERS,
      killSwitchEngaged: this._killSwitchEngaged,
      stats: {
        ...this._stats,
        today: { ...this._stats.today },
        last_7d: this._sumDays(7),
        last_30d: this._sumDays(30),
        daily_series: days14,
        by_site: structuredClone(this._stats.by_site),
        timeline: this._stats.timeline.map(b => ({ ...b })),
        recent_blocked: [...this._stats.recent_blocked],
      },
      allowlist: Array.from(this._allowlist),
      meta: { ...this._rules.meta },
    };
  },

  isSiteAllowlisted(host) {
    let h = normalizeHost(host);
    return Boolean(h) && this._allowlist.has(h);
  },

  addAllowlistSite(host) {
    let h = normalizeHost(host);
    if (!h) return;
    this._allowlist.add(h);
    this._scheduleSave();
    Services.obs.notifyObservers(null, "atom-shield-updated");
  },

  removeAllowlistSite(host) {
    let h = normalizeHost(host);
    if (!h) return;
    this._allowlist.delete(h);
    this._scheduleSave();
    Services.obs.notifyObservers(null, "atom-shield-updated");
  },

  toggleSite(host) {
    let h = normalizeHost(host);
    if (!h) return false;
    if (this._allowlist.has(h)) {
      this._allowlist.delete(h);
    } else {
      this._allowlist.add(h);
    }
    this._scheduleSave();
    Services.obs.notifyObservers(null, "atom-shield-updated");
    return !this._allowlist.has(h);
  },

  recordSuspendedTabs(count) {
    this._stats.tabs_suspended += count;
    this._scheduleSave();
  },

  resetStats() {
    this._stats = createEmptyStats();
    this._saveNow();
    Services.obs.notifyObservers(null, "atom-shield-updated");
  },

  async updateFilterLists() {
    let ad = new Set();
    let tr = new Set();
    let mw = new Set();
    let tp = new Set();
    let ex = new Set();
    let patterns = new Set();
    let activeSources = [];

    for (let src of FILTER_SOURCES) {
      try {
        let res = await fetch(src.url);
        if (!res.ok) continue;
        let text = await res.text();
        let target = src.cat === "ad" ? ad : src.cat === "tracker" ? tr : mw;
        let before = target.size;

        for (let raw of text.split(/\r?\n/)) {
          let line = raw.trim();
          if (!line || line[0] === "!" || line[0] === "[") continue;
          if (line.startsWith("@@")) {
            let exBody = line.slice(2);
            if (exBody.startsWith("||")) {
              let exDom = exBody.slice(2).split("$")[0].replace(/\^$/, "").toLowerCase();
              if (!exDom.includes("/") && !exDom.includes("*") && isValidHostname(exDom)) {
                ex.add(exDom);
              }
            }
            continue;
          }
          if (line[0] === "#" && !line.startsWith("##")) continue;
          if (line.includes("##") || line.includes("#@#") || line.includes("#?#")) continue;

          if (line.startsWith("0.0.0.0") || line.startsWith("127.0.0.1")) {
            let parts = line.split(/\s+/);
            if (parts.length >= 2) {
              let h = normalizeHost(parts[1].split("#")[0]);
              if (isValidHostname(h)) target.add(h);
            }
            continue;
          }

          if (line.startsWith("||")) {
            let body = line.slice(2);
            let opts = "";
            let dIdx = body.indexOf("$");
            if (dIdx >= 0) {
              opts = body.slice(dIdx + 1);
              body = body.slice(0, dIdx);
            }
            if (opts.includes("domain=") || opts.includes("csp=") || opts.includes("removeparam=")) {
              continue;
            }
            let is3p = opts.split(",").some(o => o.trim().toLowerCase() === "third-party");
            let dom = body.endsWith("^") ? body.slice(0, -1).toLowerCase() : body.toLowerCase();
            if (!dom.includes("/") && !dom.includes("*") && isValidHostname(dom)) {
              target.add(dom);
              if (is3p) tp.add(dom);
            }
            continue;
          }

          if (
            !line.includes(" ") &&
            !line.includes("/") &&
            !line.includes("*") &&
            !line.includes("$") &&
            line.includes(".")
          ) {
            let h = normalizeHost(line);
            if (isValidHostname(h)) target.add(h);
            continue;
          }

          if (
            line.startsWith("/") &&
            !(line.endsWith("/") && line.length > 2) &&
            !line.includes("$") &&
            !line.includes("*") &&
            !/[\\{}()\[\]|+^]/.test(line) &&
            line.length >= 14 &&
            line.length <= 96 &&
            patterns.size < 4000
          ) {
            patterns.add(line);
          }
        }
        activeSources.push({
          name: src.name,
          category: src.cat,
          status: "live",
          rules: Math.max(0, target.size - before),
        });
      } catch (_) {}
    }

    for (let safe of ["googlevideo.com", "github.com", "wikipedia.org", "youtube.com", "mozilla.org"]) {
      ad.delete(safe);
      tr.delete(safe);
      mw.delete(safe);
    }

    if (ad.size === 0 && tr.size === 0) {
      throw new Error("Unable to download filter lists.");
    }

    let meta = {
      updated_at_epoch: Math.floor(Date.now() / 1000),
      ad_domains_count: ad.size,
      tracker_domains_count: tr.size,
      malware_domains_count: mw.size,
      third_party_domains_count: tp.size,
      exception_domains_count: ex.size,
      url_patterns_count: patterns.size,
      cosmetic_selectors_count: this._rules.meta.cosmetic_selectors_count || 2507,
      sources: activeSources,
    };

    let bundle = {
      meta,
      ad_domains: Array.from(ad),
      tracker_domains: Array.from(tr),
      malware_domains: Array.from(mw),
      third_party_domains: Array.from(tp),
      exception_domains: Array.from(ex),
      url_patterns: Array.from(patterns),
      tracking_params: DEFAULT_TRACKING_PARAMS,
    };

    let dir = PathUtils.parent(this._customRulesPath);
    await IOUtils.makeDirectory(dir, { ignoreExisting: true, createAncestors: true });
    await IOUtils.writeUTF8(this._customRulesPath, JSON.stringify(bundle));
    this._applyRulesObject(bundle);
    Services.obs.notifyObservers(null, "atom-shield-updated");
    return meta;
  },
};
