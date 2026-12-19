/* ATOM Native Chrome UI Controller (Toolbar Widgets, Gecko Privacy Hooks, Dual Layout, Themes, Popovers) */

import { AtomShield } from "moz-src:///browser/components/atom/AtomShield.sys.mjs";
import { AtomTabSuspender } from "moz-src:///browser/components/atom/AtomTabSuspender.sys.mjs";
import { AtomVpn } from "moz-src:///browser/components/atom/AtomVpn.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  CustomizableUI:
    "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs",
});

const XHTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_NS = "http://www.w3.org/2000/svg";

const ACCENT_PALETTE = {
  monochrome: { dark: "#D7D9DE", darkInk: "#08090C", light: "#141518", lightInk: "#F5F5F7" },
  silver: { dark: "#D7D9DE", darkInk: "#08090C", light: "#52525B", lightInk: "#FFFFFF" },
  slate: { dark: "#94A3B8", darkInk: "#08090C", light: "#334155", lightInk: "#FFFFFF" },
  graphite: { dark: "#A1A1AA", darkInk: "#08090C", light: "#27272A", lightInk: "#FFFFFF" },
  emerald: { dark: "#34D399", darkInk: "#052E16", light: "#059669", lightInk: "#FFFFFF" },
  amber: { dark: "#FBBF24", darkInk: "#271400", light: "#B45309", lightInk: "#FFFFFF" },
};

function getChromeWindow(nodeOrEvent) {
  let target = nodeOrEvent?.target || nodeOrEvent;
  return (
    target?.ownerDocument?.defaultView ||
    target?.documentGlobal ||
    nodeOrEvent?.view ||
    Services.wm.getMostRecentWindow("navigator:browser")
  );
}

function normalizeHost(host) {
  if (!host) return "";
  let h = host.toLowerCase();
  return h.startsWith("www.") ? h.slice(4) : h;
}

function resolveAccentColors(theme, monochrome) {
  if (monochrome) {
    return theme === "light"
      ? { accent: "#141518", ink: "#F5F5F7" }
      : { accent: "#D7D9DE", ink: "#08090C" };
  }
  let raw = Services.prefs.getStringPref("atom.ui.accentColor", "monochrome");
  let effectiveLight = theme === "light";
  if (raw && raw.startsWith("#") && /^#[0-9a-fA-F]{6}$/.test(raw)) {
    let r = parseInt(raw.slice(1, 3), 16);
    let g = parseInt(raw.slice(3, 5), 16);
    let b = parseInt(raw.slice(5, 7), 16);
    let luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return { accent: raw, ink: luma > 0.56 ? "#08090C" : "#F5F5F7" };
  }
  let entry = ACCENT_PALETTE[raw] || ACCENT_PALETTE.monochrome;
  return {
    accent: effectiveLight ? entry.light : entry.dark,
    ink: effectiveLight ? entry.lightInk : entry.darkInk,
  };
}

function makeSvgIcon(doc, paths, size = 16) {
  let svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.7");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("atom-svg-icon");
  for (let spec of paths) {
    let el = doc.createElementNS(SVG_NS, spec.tag || "path");
    for (let [k, v] of Object.entries(spec)) {
      if (k !== "tag") el.setAttribute(k, String(v));
    }
    svg.appendChild(el);
  }
  return svg;
}

const ICONS = {
  shield: [
    { tag: "path", d: "M12 2.8L4.8 5.8V11.3C4.8 16.1 7.9 20.3 12 21.8C16.1 20.3 19.2 16.1 19.2 11.3V5.8L12 2.8Z" },
  ],
  ads: [
    { tag: "circle", cx: 12, cy: 12, r: 9 },
    { tag: "line", x1: 5.7, y1: 5.7, x2: 18.3, y2: 18.3 },
  ],
  trackers: [
    { tag: "circle", cx: 12, cy: 12, r: 7 },
    { tag: "line", x1: 12, y1: 2, x2: 12, y2: 6 },
    { tag: "line", x1: 12, y1: 18, x2: 12, y2: 22 },
    { tag: "line", x1: 2, y1: 12, x2: 6, y2: 12 },
    { tag: "line", x1: 18, y1: 12, x2: 22, y2: 12 },
    { tag: "circle", cx: 12, cy: 12, r: 2, fill: "currentColor", stroke: "none" },
  ],
  cookies: [
    { tag: "circle", cx: 12, cy: 12, r: 9 },
    { tag: "circle", cx: 9, cy: 10, r: 1.2, fill: "currentColor", stroke: "none" },
    { tag: "circle", cx: 14.5, y: 9.5, cy: 9.5, r: 1, fill: "currentColor", stroke: "none" },
    { tag: "circle", cx: 10.5, cy: 15, r: 1.1, fill: "currentColor", stroke: "none" },
    { tag: "circle", cx: 15, cy: 14.5, r: 1.2, fill: "currentColor", stroke: "none" },
  ],
  popups: [
    { tag: "rect", x: 3, y: 5, width: 14, height: 14, rx: 2 },
    { tag: "path", d: "M10 14L20 4" },
    { tag: "path", d: "M14 4H20V10" },
  ],
  consent: [
    { tag: "path", d: "M12 3L3 7.5L12 12L21 7.5L12 3Z" },
    { tag: "path", d: "M3 12L12 16.5L21 12" },
    { tag: "path", d: "M3 16.5L12 21L21 16.5" },
  ],
  external: [
    { tag: "path", d: "M14 3H21V10" },
    { tag: "path", d: "M10 14L21 3" },
    { tag: "path", d: "M21 14V19A2 2 0 0 1 19 21H5A2 2 0 0 1 3 19V5A2 2 0 0 1 5 3H10" },
  ],
  vpn: [
    { tag: "path", d: "M4.8 9.8C7.1 7.5 9.5 6.4 12 6.4C14.5 6.4 16.9 7.5 19.2 9.8" },
    { tag: "path", d: "M7.6 13.1C9.1 11.6 10.6 10.9 12 10.9C13.4 10.9 14.9 11.6 16.4 13.1" },
    { tag: "circle", cx: 12, cy: 16.5, r: 1.5, fill: "currentColor", stroke: "none" },
  ],
};

export const AtomUIController = {
  _initialized: false,
  _attachedWindows: new WeakSet(),
  _browserCbFlags: new WeakMap(),
  _browserPopupCounts: new WeakMap(),
  _consentActorRegistered: false,

  init() {
    if (this._initialized) return;
    this._initialized = true;

    AtomShield.init();
    AtomTabSuspender.init();
    AtomVpn.init();
    this._registerConsentActor();

    // Register widgets before applying default toolbar layout so placements order cleanly
    this._registerWidgets();
    this._ensureToolbarLayout();
    this._syncThemePrefs();

    Services.obs.addObserver(this, "browser-delayed-startup-finished");
    Services.obs.addObserver(this, "atom-shield-tab-updated");
    Services.obs.addObserver(this, "atom-shield-updated");
    Services.obs.addObserver(this, "atom-vpn-updated");
    Services.obs.addObserver(this, "quit-application");

    for (let prefName of [
      "sidebar.verticalTabs",
      "atom.ui.theme",
      "atom.ui.monochrome",
      "atom.ui.glassStyle",
      "atom.ui.transparency",
      "atom.ui.reducedEffects",
      "atom.ui.reducedMotion",
      "atom.ui.accentColor",
      "atom.ui.density",
      "atom.ui.compactTabs",
      "atom.ui.sidebarWidth",
      "atom.ui.toolbar.vpn",
      "atom.ui.toolbar.shield",
      "atom.ui.toolbar.downloads",
      "atom.ui.toolbar.layout",
      "atom.ui.toolbar.extensions",
      "atom.ui.toolbar.settings",
      "atom.ui.toolbar.home",
    ]) {
      Services.prefs.addObserver(prefName, this);
    }

    let enumWins = Services.wm.getEnumerator("navigator:browser");
    while (enumWins.hasMoreElements()) {
      this.onWindowReady(enumWins.getNext());
    }
  },

  _registerConsentActor() {
    if (this._consentActorRegistered) return;
    this._consentActorRegistered = true;
    try {
      ChromeUtils.registerWindowActor("AtomConsent", {
        parent: {
          esModuleURI: "moz-src:///browser/components/atom/AtomConsentParent.sys.mjs",
        },
        child: {
          esModuleURI: "moz-src:///browser/components/atom/AtomConsentChild.sys.mjs",
          events: {
            DOMContentLoaded: {},
            load: { capture: true },
          },
        },
        matches: ["http://*/*", "https://*/*"],
        messageManagerGroups: ["browsers"],
        allFrames: true,
      });
    } catch (e) {
      if (!String(e).includes("already registered")) {
        console.error("AtomConsent registration error:", e);
      }
    }
  },

  _ensureToolbarLayout() {
    try {
      const TARGET_VER = 3;
      let curVer = Services.prefs.getIntPref("atom.ui.toolbarVersionApplied", 0);
      if (curVer < TARGET_VER) {
        Services.prefs.setIntPref("atom.ui.toolbarVersionApplied", TARGET_VER);
        for (let clutterId of [
          "sidebar-button",
          "fxa-toolbar-menu-button",
          "firefox-view-button",
          "ipprotection-button",
          "unified-extensions-button",
        ]) {
          lazy.CustomizableUI.removeWidgetFromArea(clutterId);
        }

        let area = lazy.CustomizableUI.AREA_NAVBAR;
        let navIds = lazy.CustomizableUI.getWidgetIdsInArea(area);
        let dlIdx = navIds.indexOf("downloads-button");
        let insertIdx = dlIdx >= 0 ? dlIdx : navIds.length;

        if (!navIds.includes("atom-shield-button")) {
          lazy.CustomizableUI.addWidgetToArea("atom-shield-button", area, insertIdx);
          insertIdx += 1;
        }
        if (!navIds.includes("atom-vpn-button")) {
          lazy.CustomizableUI.addWidgetToArea("atom-vpn-button", area, insertIdx);
          insertIdx += 1;
        }
        if (!navIds.includes("downloads-button")) {
          lazy.CustomizableUI.addWidgetToArea("downloads-button", area, insertIdx);
        }
        for (let optId of ["atom-layout-button", "atom-extensions-button", "atom-settings-button"]) {
          if (!lazy.CustomizableUI.getWidgetIdsInArea(area).includes(optId)) {
            lazy.CustomizableUI.addWidgetToArea(optId, area);
          }
        }
      }
    } catch (_) {}
  },

  observe(subject, topic, data) {
    if (topic === "browser-delayed-startup-finished") {
      this.onWindowReady(subject);
    } else if (topic === "atom-shield-tab-updated" || topic === "atom-shield-updated") {
      this._refreshAllBadges();
    } else if (topic === "atom-vpn-updated") {
      this._refreshAllVpnButtons();
    } else if (topic === "nsPref:changed") {
      if (data === "sidebar.verticalTabs") {
        let vertical = Services.prefs.getBoolPref("sidebar.verticalTabs", false);
        Services.prefs.setBoolPref("sidebar.revamp", true);
        Services.prefs.setStringPref("sidebar.visibility", vertical ? "always-show" : "hide-sidebar");
        Services.prefs.setStringPref("atom.ui.layoutMode", vertical ? "vertical" : "horizontal");
        this._syncLayoutAttr();
      } else if (data.startsWith("atom.ui.")) {
        this._syncThemePrefs();
      }
    } else if (topic === "quit-application") {
      try {
        Services.obs.removeObserver(this, "browser-delayed-startup-finished");
        Services.obs.removeObserver(this, "atom-shield-tab-updated");
        Services.obs.removeObserver(this, "atom-shield-updated");
        Services.obs.removeObserver(this, "atom-vpn-updated");
        Services.obs.removeObserver(this, "quit-application");
      } catch (_) {}
    }
  },

  _injectBrandMark(win) {
    try {
      let doc = win.document;
      if (doc.getElementById("atom-brand-mark")) return;
      let tabsToolbar = doc.getElementById("TabsToolbar");
      let target = doc.getElementById("TabsToolbar-customization-target");
      if (!tabsToolbar || !target) return;

      let btn = doc.createElementNS(XHTML_NS, "button");
      btn.id = "atom-brand-mark";
      btn.type = "button";
      btn.title = "ATOM Start Page";
      btn.setAttribute("aria-label", "ATOM Start Page");

      let svg = doc.createElementNS(SVG_NS, "svg");
      svg.setAttribute("width", "18");
      svg.setAttribute("height", "18");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("fill", "none");
      svg.setAttribute("aria-hidden", "true");
      let g = doc.createElementNS(SVG_NS, "g");
      g.setAttribute("transform", "rotate(-34 12 12)");
      let ell = doc.createElementNS(SVG_NS, "ellipse");
      ell.setAttribute("cx", "12");
      ell.setAttribute("cy", "12");
      ell.setAttribute("rx", "9.5");
      ell.setAttribute("ry", "3.6");
      ell.setAttribute("stroke", "currentColor");
      ell.setAttribute("stroke-width", "1.65");
      let sat = doc.createElementNS(SVG_NS, "circle");
      sat.setAttribute("cx", "20.8");
      sat.setAttribute("cy", "10.7");
      sat.setAttribute("r", "1.35");
      sat.setAttribute("fill", "currentColor");
      g.appendChild(ell);
      g.appendChild(sat);
      let nuc = doc.createElementNS(SVG_NS, "circle");
      nuc.setAttribute("cx", "12");
      nuc.setAttribute("cy", "12");
      nuc.setAttribute("r", "3.1");
      nuc.setAttribute("fill", "currentColor");
      svg.appendChild(g);
      svg.appendChild(nuc);

      btn.appendChild(svg);
      btn.addEventListener("click", () => {
        this._openAboutPage(win, "about:home");
      });
      target.parentNode.insertBefore(btn, target);
    } catch (_) {}
  },

  onWindowReady(win) {
    if (!win || !win.document || this._attachedWindows.has(win)) return;
    this._attachedWindows.add(win);
    AtomTabSuspender.attachWindow(win);

    let root = win.document.documentElement;
    this._injectBrandMark(win);
    this._applyAttrsToWindow(win);

    win.addEventListener(
      "keydown",
      ev => {
        if (ev.ctrlKey && ev.shiftKey && (ev.key === "V" || ev.key === "v")) {
          ev.preventDefault();
          this.toggleLayoutMode();
        }
      },
      true
    );

    if (win.gBrowser) {
      win.gBrowser.tabContainer.addEventListener("TabSelect", () => {
        this._updateWindowBadge(win);
      });

      win.gBrowser.addTabsProgressListener({
        onLocationChange: (aBrowser, _aWebProgress, _aRequest, _aLocation, aFlags) => {
          if (!(aFlags & Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT)) {
            this._browserCbFlags.delete(aBrowser);
            this._browserPopupCounts.set(aBrowser, 0);
            let tab = win.gBrowser.getTabForBrowser(aBrowser);
            if (tab) AtomShield.resetTabStats(tab);
          }
          if (win.gBrowser.selectedBrowser === aBrowser) {
            this._updateWindowBadge(win);
          }
        },

        onContentBlockingEvent: (aBrowser, _aWebProgress, _aRequest, aEvent) => {
          let prev = this._browserCbFlags.get(aBrowser) || 0;
          let added = aEvent & ~prev;
          if (added === 0) return;
          this._browserCbFlags.set(aBrowser, prev | aEvent);

          let host = "";
          try {
            host = normalizeHost(aBrowser.currentURI?.host || "");
          } catch (_) {}
          let tab = win.gBrowser.getTabForBrowser(aBrowser);
          const WPL = Ci.nsIWebProgressListener;

          if ((added & WPL.STATE_COOKIES_BLOCKED_FOREIGN) !== 0) {
            AtomShield.recordCookieEvent("third_party_cookie", host, host, tab);
          }
          if (
            (added & WPL.STATE_COOKIES_BLOCKED_TRACKER) !== 0 ||
            (added & WPL.STATE_COOKIES_BLOCKED_SOCIALTRACKER) !== 0 ||
            (added & WPL.STATE_COOKIES_BLOCKED_ALL) !== 0 ||
            (added & WPL.STATE_COOKIES_BLOCKED_BY_PERMISSION) !== 0
          ) {
            AtomShield.recordCookieEvent("cookie", host, host, tab);
          }
          if (
            (added & WPL.STATE_BLOCKED_FINGERPRINTING_CONTENT) !== 0 ||
            (added & WPL.STATE_BLOCKED_SUSPICIOUS_FINGERPRINTING) !== 0
          ) {
            AtomShield.recordTrackerFromETP(
              host,
              host,
              "Browser fingerprinting attempt blocked",
              tab
            );
          }
          if ((added & WPL.STATE_BLOCKED_CRYPTOMINING_CONTENT) !== 0) {
            AtomShield.recordTrackerFromETP(host, host, "Cryptomining script blocked", tab);
          }
          if (
            (added & WPL.STATE_BLOCKED_TRACKING_CONTENT) !== 0 ||
            (added & WPL.STATE_BLOCKED_EMAILTRACKING_CONTENT) !== 0
          ) {
            AtomShield.recordTrackerFromETP(host, host, "Gecko Enhanced Tracking Protection", tab);
          }
        },
      });

      win.gBrowser.tabpanels.addEventListener("DOMUpdateBlockedPopups", ev => {
        let browser = ev.target;
        if (!browser || !browser.popupAndRedirectBlocker) return;
        let curCount = browser.popupAndRedirectBlocker.getBlockedPopupCount() || 0;
        let prevCount = this._browserPopupCounts.get(browser) || 0;
        if (curCount > prevCount) {
          this._browserPopupCounts.set(browser, curCount);
          let host = "";
          try {
            host = normalizeHost(browser.currentURI?.host || "");
          } catch (_) {}
          let tab = win.gBrowser.getTabForBrowser(browser);
          AtomShield.recordPopupBlocked(host, curCount - prevCount, tab, false);
        }
      });

      win.gBrowser.tabpanels.addEventListener("DOMUpdateBlockedRedirect", ev => {
        let browser = ev.target;
        if (!browser?.popupAndRedirectBlocker?.isRedirectBlocked()) return;
        let host = "";
        try {
          host = normalizeHost(browser.currentURI?.host || "");
        } catch (_) {}
        let tab = win.gBrowser.getTabForBrowser(browser);
        AtomShield.recordPopupBlocked(host, 1, tab, true);
      });

      win.addEventListener("cookiebannerhandled", ev => {
        let bc = ev.detail?.windowContext?.browsingContext?.top;
        let browser = bc?.embedderElement || win.gBrowser.selectedBrowser;
        let host = "";
        try {
          host = normalizeHost(browser?.currentURI?.host || "");
        } catch (_) {}
        let tab = browser ? win.gBrowser.getTabForBrowser(browser) : null;
        AtomShield.recordConsentBanner(host, "Gecko Cookie Banner Engine", tab);
      });

      this._updateWindowBadge(win);
      this._updateWindowVpnButton(win);
    }

    if (root) {
      root.setAttribute("data-atom-ready", "true");
    }
  },

  toggleLayoutMode() {
    let cur = Services.prefs.getBoolPref("sidebar.verticalTabs", false);
    this.setLayoutMode(cur ? "horizontal" : "vertical");
  },

  setLayoutMode(mode) {
    let vertical = mode === "vertical";
    Services.prefs.setBoolPref("sidebar.revamp", true);
    Services.prefs.setBoolPref("sidebar.verticalTabs", vertical);
    Services.prefs.setStringPref("sidebar.visibility", vertical ? "always-show" : "hide-sidebar");
    Services.prefs.setStringPref("atom.ui.layoutMode", vertical ? "vertical" : "horizontal");
    this._syncLayoutAttr();
  },

  _syncLayoutAttr() {
    let enumWins = Services.wm.getEnumerator("navigator:browser");
    while (enumWins.hasMoreElements()) {
      this._applyAttrsToWindow(enumWins.getNext());
    }
  },

  _syncThemePrefs() {
    let theme = Services.prefs.getStringPref("atom.ui.theme", "dark");
    let effective = theme === "mono" ? "dark" : theme;
    let themeVal = effective === "dark" ? 0 : effective === "light" ? 1 : 2;
    Services.prefs.setIntPref("browser.theme.content-theme", themeVal);
    Services.prefs.setIntPref("browser.theme.toolbar-theme", themeVal);
    Services.prefs.setIntPref("layout.css.prefers-color-scheme.content-override", themeVal);
    if (effective === "light") {
      Services.prefs.setIntPref("ui.systemUsesDarkTheme", 0);
    } else if (effective === "dark") {
      Services.prefs.setIntPref("ui.systemUsesDarkTheme", 1);
    } else {
      Services.prefs.clearUserPref("ui.systemUsesDarkTheme");
    }

    let reducedEffects = Services.prefs.getBoolPref("atom.ui.reducedEffects", false);
    let glass = Services.prefs.getStringPref("atom.ui.glassStyle", "acrylic");
    Services.prefs.setBoolPref("widget.windows.mica", !reducedEffects);
    Services.prefs.setIntPref("widget.windows.mica.toplevel-backdrop", glass === "mica" ? 1 : 2);

    let enumWins = Services.wm.getEnumerator("navigator:browser");
    while (enumWins.hasMoreElements()) {
      this._applyAttrsToWindow(enumWins.getNext());
    }
  },

  _applyAttrsToWindow(win) {
    try {
      let doc = win.document;
      if (!doc || !doc.documentElement) return;
      let root = doc.documentElement;
      let vertical = Services.prefs.getBoolPref("sidebar.verticalTabs", false);
      let theme = Services.prefs.getStringPref("atom.ui.theme", "dark");
      let monochrome = Services.prefs.getBoolPref("atom.ui.monochrome", false) || theme === "mono";
      let density = Services.prefs.getStringPref("atom.ui.density", "balanced");
      let compactTabs = Services.prefs.getBoolPref("atom.ui.compactTabs", false);
      let transparency = Math.max(40, Math.min(100, Services.prefs.getIntPref("atom.ui.transparency", 78)));
      let reducedEffects = Services.prefs.getBoolPref("atom.ui.reducedEffects", false);
      let reducedMotion = Services.prefs.getBoolPref("atom.ui.reducedMotion", false);
      let sidebarWidth = Math.max(180, Math.min(360, Services.prefs.getIntPref("atom.ui.sidebarWidth", 240)));

      root.setAttribute("data-atom-layout", vertical ? "vertical" : "horizontal");
      root.setAttribute("data-atom-theme", theme);
      root.setAttribute("data-atom-mono", monochrome ? "true" : "false");
      root.setAttribute("data-atom-density", density);
      root.setAttribute("data-atom-compact-tabs", compactTabs ? "true" : "false");
      root.setAttribute("data-atom-reduced-effects", reducedEffects ? "true" : "false");
      root.setAttribute("data-atom-reduced-motion", reducedMotion ? "true" : "false");

      root.style.setProperty("--atom-glass-alpha", (transparency / 100).toFixed(2));
      root.style.setProperty("--atom-sidebar-width", sidebarWidth + "px");

      root.setAttribute(
        "data-atom-hide-vpn",
        Services.prefs.getBoolPref("atom.ui.toolbar.vpn", true) ? "false" : "true"
      );
      root.setAttribute(
        "data-atom-hide-shield",
        Services.prefs.getBoolPref("atom.ui.toolbar.shield", true) ? "false" : "true"
      );
      root.setAttribute(
        "data-atom-hide-downloads",
        Services.prefs.getBoolPref("atom.ui.toolbar.downloads", true) ? "false" : "true"
      );
      root.setAttribute(
        "data-atom-hide-layout",
        Services.prefs.getBoolPref("atom.ui.toolbar.layout", false) ? "false" : "true"
      );
      root.setAttribute(
        "data-atom-hide-extensions",
        Services.prefs.getBoolPref("atom.ui.toolbar.extensions", false) ? "false" : "true"
      );
      root.setAttribute(
        "data-atom-hide-settings",
        Services.prefs.getBoolPref("atom.ui.toolbar.settings", false) ? "false" : "true"
      );
      root.setAttribute(
        "data-atom-hide-home",
        Services.prefs.getBoolPref("atom.ui.toolbar.home", false) ? "false" : "true"
      );

      let { accent, ink } = resolveAccentColors(theme, monochrome);
      root.style.setProperty("--atom-user-accent", accent);
      root.style.setProperty("--atom-user-accent-ink", ink);

      if (win.browsingContext && !win.browsingContext.parent) {
        let ov = theme === "light" ? "light" : theme === "dark" || theme === "mono" ? "dark" : "none";
        win.browsingContext.prefersColorSchemeOverride = ov;
      }

      let sidebarContainer = doc.getElementById("sidebar-container");
      if (sidebarContainer) {
        sidebarContainer.style.width = vertical ? sidebarWidth + "px" : "";
        if (vertical) {
          sidebarContainer.hidden = false;
          sidebarContainer.removeAttribute("hidden");
        }
      }
      try {
        win.SidebarController?._state?.updateVisibility?.(vertical, vertical);
      } catch (_) {}

      let layoutBtn = doc.getElementById("atom-layout-button");
      if (layoutBtn) {
        layoutBtn.setAttribute("data-atom-layout", vertical ? "vertical" : "horizontal");
        layoutBtn.setAttribute(
          "tooltiptext",
          vertical
            ? "Switch to Horizontal Tabs (Ctrl+Shift+V)"
            : "Switch to Vertical Sidebar (Ctrl+Shift+V)"
        );
      }
    } catch (_) {}
  },

  _getSelectedHost(win) {
    try {
      let uri = win.gBrowser?.selectedBrowser?.currentURI;
      if (uri && (uri.scheme === "http" || uri.scheme === "https")) {
        return normalizeHost(uri.host);
      }
    } catch (_) {}
    return "";
  },

  _refreshAllBadges() {
    let enumWins = Services.wm.getEnumerator("navigator:browser");
    while (enumWins.hasMoreElements()) {
      this._updateWindowBadge(enumWins.getNext());
    }
  },

  _refreshAllVpnButtons() {
    let enumWins = Services.wm.getEnumerator("navigator:browser");
    while (enumWins.hasMoreElements()) {
      this._updateWindowVpnButton(enumWins.getNext());
    }
  },

  _updateWindowBadge(win) {
    try {
      let btn = win.document?.getElementById("atom-shield-button");
      if (!btn || !win.gBrowser) return;
      let tab = win.gBrowser.selectedTab;
      let rec = AtomShield.getTabStats(tab);
      if (rec.total > 0) {
        btn.setAttribute("badge", rec.total > 99 ? "99+" : String(rec.total));
      } else {
        btn.removeAttribute("badge");
      }
      let host = this._getSelectedHost(win);
      let enabled = Services.prefs.getBoolPref("atom.shield.enabled", true);
      if (!enabled || (host && AtomShield.isSiteAllowlisted(host))) {
        btn.setAttribute("data-atom-paused", "true");
      } else {
        btn.removeAttribute("data-atom-paused");
      }
    } catch (_) {}
  },

  _updateWindowVpnButton(win) {
    try {
      let btn = win.document?.getElementById("atom-vpn-button");
      if (!btn) return;
      let vpn = AtomVpn.getStatus();
      btn.setAttribute("data-atom-vpn", vpn.status);
      if (vpn.status === "connected") {
        btn.setAttribute("label", "VPN on");
        btn.setAttribute("tooltiptext", `ATOM VPN Connected: ${vpn.serverLabel}`);
      } else if (vpn.status === "killswitch_blocked") {
        btn.setAttribute("label", "VPN blocked");
        btn.setAttribute("tooltiptext", "ATOM VPN Kill-Switch Active: Traffic Blocked");
      } else if (vpn.status === "error") {
        btn.setAttribute("label", "VPN error");
        btn.setAttribute("tooltiptext", vpn.lastError || "ATOM VPN Error");
      } else {
        btn.setAttribute("label", "VPN off");
        btn.setAttribute(
          "tooltiptext",
          vpn.profiles.length > 0 ? "ATOM VPN Disconnected" : "ATOM VPN (Setup Required)"
        );
      }
    } catch (_) {}
  },

  _openAboutPage(win, aboutURL) {
    if (!win?.gBrowser) return;
    let base = aboutURL.split("#")[0];
    for (let tab of win.gBrowser.tabs) {
      let cur = tab.linkedBrowser?.currentURI?.spec || "";
      if (cur === aboutURL || cur.split("#")[0] === base) {
        win.gBrowser.selectedTab = tab;
        if (cur !== aboutURL) {
          tab.linkedBrowser.loadURI(Services.io.newURI(aboutURL), {
            triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
          });
        }
        return;
      }
    }
    win.gBrowser.selectedTab = win.gBrowser.addTrustedTab(aboutURL);
  },

  _buildShieldPopover(win, anchor) {
    if (!win || !win.document) return;
    let doc = win.document;
    let old = doc.getElementById("atom-shield-panel");
    if (old) {
      if (old.state === "open" || old.state === "showing") {
        old.hidePopup();
        return;
      }
      old.remove();
    }

    let panel = doc.createXULElement("panel");
    panel.id = "atom-shield-panel";
    panel.setAttribute("type", "arrow");
    panel.setAttribute("noautofocus", "false");

    let box = doc.createElementNS(XHTML_NS, "div");
    box.className = "atom-shield-popover";

    let renderContent = () => {
      box.textContent = "";
      let host = this._getSelectedHost(win);
      let masterOn = Services.prefs.getBoolPref("atom.shield.enabled", true);
      let sitePaused = host ? AtomShield.isSiteAllowlisted(host) : false;
      let isPaused = !masterOn || sitePaused;
      let level = AtomShield.getProtectionLevel();
      let rec = AtomShield.getTabStats(win.gBrowser.selectedTab);

      // Header
      let header = doc.createElementNS(XHTML_NS, "div");
      header.className = "atom-pop-header";

      let iconWrap = doc.createElementNS(XHTML_NS, "div");
      iconWrap.className = "atom-pop-hero-icon";
      iconWrap.appendChild(makeSvgIcon(doc, ICONS.shield, 24));

      let titleCol = doc.createElementNS(XHTML_NS, "div");
      titleCol.className = "atom-pop-title-col";
      let titleEl = doc.createElementNS(XHTML_NS, "div");
      titleEl.className = "atom-pop-title";
      titleEl.textContent = "ATOM Shield";

      let statusRow = doc.createElementNS(XHTML_NS, "div");
      statusRow.className = "atom-pop-status";
      let dot = doc.createElementNS(XHTML_NS, "span");
      dot.className = isPaused ? "atom-status-dot paused" : "atom-status-dot active";
      let statusTxt = doc.createElementNS(XHTML_NS, "span");
      statusTxt.textContent = !masterOn
        ? "Protection disabled"
        : sitePaused
          ? "Paused on this site"
          : "Protection active";
      statusRow.appendChild(dot);
      statusRow.appendChild(statusTxt);
      titleCol.appendChild(titleEl);
      titleCol.appendChild(statusRow);

      header.appendChild(iconWrap);
      header.appendChild(titleCol);
      box.appendChild(header);

      // Divider
      let hr1 = doc.createElementNS(XHTML_NS, "div");
      hr1.className = "atom-pop-divider";
      box.appendChild(hr1);

      // Site control & level row (only on web pages, or compact level badge on internal pages)
      if (host) {
        let siteBar = doc.createElementNS(XHTML_NS, "div");
        siteBar.className = "atom-pop-site-bar";

        let hostWrap = doc.createElementNS(XHTML_NS, "div");
        hostWrap.className = "atom-pop-site-host";
        hostWrap.textContent = host;

        let toggleBtn = doc.createElementNS(XHTML_NS, "button");
        toggleBtn.type = "button";
        toggleBtn.className = sitePaused
          ? "atom-pop-mini-btn"
          : "atom-pop-mini-btn atom-pop-mini-on";
        toggleBtn.textContent = sitePaused ? "Resume" : "Protected";
        toggleBtn.title = sitePaused
          ? "Resume ATOM Shield on this website"
          : "Pause ATOM Shield on this website";
        toggleBtn.addEventListener("click", () => {
          AtomShield.toggleSite(host);
          this._updateWindowBadge(win);
          renderContent();
          try {
            win.gBrowser.reload();
          } catch (_) {}
        });

        siteBar.appendChild(hostWrap);
        siteBar.appendChild(toggleBtn);
        box.appendChild(siteBar);
      }

      // 5 Stat rows matching reference composition
      let statsList = doc.createElementNS(XHTML_NS, "div");
      statsList.className = "atom-pop-stats";

      let consentVal =
        rec.consentStatus === "rejected"
          ? String(rec.consentRejected || 1)
          : rec.consentStatus === "unresolved"
            ? "Manual"
            : "—";

      let cookieTotal = (rec.cookies || 0) + (rec.cookiesIsolated || 0);
      let rows = [
        { icon: ICONS.ads, label: "Ads blocked", val: String(rec.ads || 0) },
        { icon: ICONS.trackers, label: "Trackers blocked", val: String(rec.trackers || 0) },
        {
          icon: ICONS.cookies,
          label: rec.cookiesIsolated > 0 ? "Cookies blocked / isolated" : "Cookies blocked",
          val: String(cookieTotal),
        },
        { icon: ICONS.popups, label: "Pop-ups blocked", val: String(rec.popups || 0) },
        { icon: ICONS.consent, label: "Consent rejected", val: consentVal },
      ];

      for (let r of rows) {
        let row = doc.createElementNS(XHTML_NS, "div");
        row.className = "atom-pop-stat-row";
        let left = doc.createElementNS(XHTML_NS, "div");
        left.className = "atom-pop-stat-left";
        left.appendChild(makeSvgIcon(doc, r.icon, 15));
        let lbl = doc.createElementNS(XHTML_NS, "span");
        lbl.textContent = r.label;
        left.appendChild(lbl);

        let num = doc.createElementNS(XHTML_NS, "span");
        num.className = "atom-pop-stat-val";
        num.textContent = r.val;

        row.appendChild(left);
        row.appendChild(num);
        statsList.appendChild(row);
      }
      box.appendChild(statsList);

      if (rec.malware > 0) {
        let warn = doc.createElementNS(XHTML_NS, "div");
        warn.className = "atom-pop-alert";
        warn.textContent = `${rec.malware} malicious or phishing request(s) blocked on this site`;
        box.appendChild(warn);
      }

      // Protection level selector row
      let lvlRow = doc.createElementNS(XHTML_NS, "div");
      lvlRow.className = "atom-pop-level-row";
      let lvlLabel = doc.createElementNS(XHTML_NS, "span");
      lvlLabel.textContent = "Protection level";
      let lvlSel = doc.createElementNS(XHTML_NS, "select");
      lvlSel.className = "atom-pop-select";
      for (let [val, text] of [
        ["standard", "Standard"],
        ["strict", "Strict"],
        ["custom", "Custom"],
      ]) {
        let opt = doc.createElementNS(XHTML_NS, "option");
        opt.value = val;
        opt.textContent = text;
        if (val === level) opt.selected = true;
        lvlSel.appendChild(opt);
      }
      lvlSel.addEventListener("change", () => {
        AtomShield.setProtectionLevel(lvlSel.value);
        renderContent();
      });
      lvlRow.appendChild(lvlLabel);
      lvlRow.appendChild(lvlSel);
      box.appendChild(lvlRow);

      let hr2 = doc.createElementNS(XHTML_NS, "div");
      hr2.className = "atom-pop-divider";
      box.appendChild(hr2);

      // Primary pill button
      let dashBtn = doc.createElementNS(XHTML_NS, "button");
      dashBtn.type = "button";
      dashBtn.className = "atom-pop-pill-btn";
      dashBtn.appendChild(makeSvgIcon(doc, ICONS.external, 15));
      let dashTxt = doc.createElementNS(XHTML_NS, "span");
      dashTxt.textContent = "Privacy dashboard";
      dashBtn.appendChild(dashTxt);
      dashBtn.addEventListener("click", () => {
        panel.hidePopup();
        this._openAboutPage(win, "about:atom-privacy");
      });
      box.appendChild(dashBtn);

      // Quiet secondary links
      let foot = doc.createElementNS(XHTML_NS, "div");
      foot.className = "atom-pop-footer-links";
      let actLink = doc.createElementNS(XHTML_NS, "button");
      actLink.type = "button";
      actLink.className = "atom-pop-text-link";
      actLink.textContent = "Blocked activity";
      actLink.addEventListener("click", () => {
        panel.hidePopup();
        this._openAboutPage(win, "about:atom-privacy#activity");
      });
      let setLink = doc.createElementNS(XHTML_NS, "button");
      setLink.type = "button";
      setLink.className = "atom-pop-text-link";
      setLink.textContent = "Privacy settings";
      setLink.addEventListener("click", () => {
        panel.hidePopup();
        this._openAboutPage(win, "about:atom-settings#privacy");
      });
      foot.appendChild(actLink);
      foot.appendChild(setLink);
      box.appendChild(foot);
    };

    renderContent();

    const liveObs = {
      observe: () => {
        if (panel.state === "open") renderContent();
      },
    };
    Services.obs.addObserver(liveObs, "atom-shield-tab-updated");
    Services.obs.addObserver(liveObs, "atom-shield-updated");
    panel.addEventListener(
      "popuphidden",
      () => {
        try {
          Services.obs.removeObserver(liveObs, "atom-shield-tab-updated");
          Services.obs.removeObserver(liveObs, "atom-shield-updated");
        } catch (_) {}
      },
      { once: true }
    );

    panel.appendChild(box);
    let popupset = doc.getElementById("mainPopupSet") || doc.documentElement;
    popupset.appendChild(panel);
    panel.openPopup(anchor, "bottomright topright", 0, 8, false, false);
  },

  async _buildVpnPopover(win, anchor) {
    if (!win || !win.document) return;
    let doc = win.document;
    let old = doc.getElementById("atom-vpn-panel");
    if (old) {
      if (old.state === "open" || old.state === "showing") {
        old.hidePopup();
        return;
      }
      old.remove();
    }

    let vpn = await AtomVpn.refreshState();

    let panel = doc.createXULElement("panel");
    panel.id = "atom-vpn-panel";
    panel.setAttribute("type", "arrow");
    panel.setAttribute("noautofocus", "false");

    let box = doc.createElementNS(XHTML_NS, "div");
    box.className = "atom-shield-popover";

    let header = doc.createElementNS(XHTML_NS, "div");
    header.className = "atom-pop-header";

    let iconWrap = doc.createElementNS(XHTML_NS, "div");
    iconWrap.className = "atom-pop-hero-icon";
    iconWrap.appendChild(makeSvgIcon(doc, ICONS.vpn, 24));

    let titleCol = doc.createElementNS(XHTML_NS, "div");
    titleCol.className = "atom-pop-title-col";
    let titleEl = doc.createElementNS(XHTML_NS, "div");
    titleEl.className = "atom-pop-title";
    titleEl.textContent = "ATOM VPN";

    let statusMap = {
      connected: ["Encrypted tunnel active", true],
      connecting: ["Connecting...", false],
      disconnected: ["Disconnected", false],
      killswitch_blocked: ["Kill-switch blocking traffic", false],
      unconfigured: ["Setup required", false],
      error: ["Connection failed", false],
    };
    let [statusText, isConn] = statusMap[vpn.status] || statusMap.disconnected;

    let statusRow = doc.createElementNS(XHTML_NS, "div");
    statusRow.className = "atom-pop-status";
    let dot = doc.createElementNS(XHTML_NS, "span");
    dot.className = isConn ? "atom-status-dot active" : "atom-status-dot paused";
    let stSpan = doc.createElementNS(XHTML_NS, "span");
    stSpan.textContent = statusText;
    statusRow.appendChild(dot);
    statusRow.appendChild(stSpan);
    titleCol.appendChild(titleEl);
    titleCol.appendChild(statusRow);
    header.appendChild(iconWrap);
    header.appendChild(titleCol);
    box.appendChild(header);

    let hr1 = doc.createElementNS(XHTML_NS, "div");
    hr1.className = "atom-pop-divider";
    box.appendChild(hr1);

    let info = doc.createElementNS(XHTML_NS, "div");
    info.className = "atom-pop-note";
    if (vpn.status === "connected") {
      info.textContent = `Endpoint: ${vpn.serverLabel}. Protects the entire Windows device.`;
    } else if (vpn.status === "error") {
      info.textContent = vpn.lastError || "Unable to start encrypted OS tunnel.";
    } else if (vpn.profiles.length > 0) {
      info.textContent = `Selected: ${vpn.serverLabel}. Protects the entire Windows device when connected.`;
    } else {
      info.textContent = vpn.wireguardInstalled
        ? "No VPN tunnel configured yet. Import a WireGuard .conf file in Settings."
        : "No VPN endpoint configured. Install WireGuard for Windows or configure a Windows VPN profile.";
    }
    box.appendChild(info);

    if (vpn.profiles.length > 0) {
      let sel = doc.createElementNS(XHTML_NS, "select");
      sel.className = "atom-pop-select-full";
      for (let p of vpn.profiles) {
        let opt = doc.createElementNS(XHTML_NS, "option");
        opt.value = p.id;
        opt.textContent = `${p.name} (${p.serverLabel})`;
        if (p.id === vpn.activeProfileId) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.addEventListener("change", () => {
        AtomVpn.selectProfile(sel.value);
      });
      box.appendChild(sel);

      let toggleBtn = doc.createElementNS(XHTML_NS, "button");
      toggleBtn.type = "button";
      toggleBtn.className = "atom-pop-pill-btn atom-pop-pill-accent";
      toggleBtn.textContent = vpn.status === "connected" ? "Disconnect VPN" : "Connect VPN";
      toggleBtn.addEventListener("click", async () => {
        toggleBtn.disabled = true;
        if (vpn.status === "connected") {
          await AtomVpn.disconnect();
        } else {
          await AtomVpn.connect(sel.value);
        }
        panel.hidePopup();
        this._refreshAllVpnButtons();
      });
      box.appendChild(toggleBtn);
    }

    let cfgBtn = doc.createElementNS(XHTML_NS, "button");
    cfgBtn.type = "button";
    cfgBtn.className = "atom-pop-pill-btn";
    cfgBtn.textContent = "Configure VPN";
    cfgBtn.addEventListener("click", () => {
      panel.hidePopup();
      this._openAboutPage(win, "about:atom-settings#vpn");
    });
    box.appendChild(cfgBtn);

    panel.appendChild(box);
    let popupset = doc.getElementById("mainPopupSet") || doc.documentElement;
    popupset.appendChild(panel);
    panel.openPopup(anchor, "bottomright topright", 0, 8, false, false);
  },

  _registerWidgets() {
    const { CustomizableUI } = lazy;

    if (CustomizableUI.getWidget("atom-shield-button")?.provider !== CustomizableUI.PROVIDER_API) {
      CustomizableUI.createWidget({
        id: "atom-shield-button",
        type: "button",
        defaultArea: CustomizableUI.AREA_NAVBAR,
        label: "ATOM Shield",
        tooltiptext: "ATOM Privacy Shield",
        onCreated: node => {
          node.classList.add("badged-button", "chromeclass-toolbar-additional");
        },
        onCommand: ev => {
          this._buildShieldPopover(getChromeWindow(ev), ev.target);
        },
      });
    }

    if (CustomizableUI.getWidget("atom-vpn-button")?.provider !== CustomizableUI.PROVIDER_API) {
      CustomizableUI.createWidget({
        id: "atom-vpn-button",
        type: "button",
        defaultArea: CustomizableUI.AREA_NAVBAR,
        label: "VPN off",
        tooltiptext: "ATOM Integrated VPN",
        onCreated: node => {
          node.classList.add("chromeclass-toolbar-additional", "atom-vpn-pill");
        },
        onCommand: ev => {
          this._buildVpnPopover(getChromeWindow(ev), ev.target);
        },
      });
    }

    if (CustomizableUI.getWidget("atom-layout-button")?.provider !== CustomizableUI.PROVIDER_API) {
      CustomizableUI.createWidget({
        id: "atom-layout-button",
        type: "button",
        defaultArea: CustomizableUI.AREA_NAVBAR,
        label: "Layout",
        tooltiptext: "Toggle Horizontal / Vertical Sidebar (Ctrl+Shift+V)",
        onCreated: node => {
          node.classList.add("chromeclass-toolbar-additional");
        },
        onCommand: () => this.toggleLayoutMode(),
      });
    }

    if (
      CustomizableUI.getWidget("atom-extensions-button")?.provider !== CustomizableUI.PROVIDER_API
    ) {
      CustomizableUI.createWidget({
        id: "atom-extensions-button",
        type: "button",
        defaultArea: CustomizableUI.AREA_NAVBAR,
        label: "Extensions",
        tooltiptext: "ATOM Extensions Manager",
        onCreated: node => {
          node.classList.add("chromeclass-toolbar-additional");
        },
        onCommand: ev => {
          this._openAboutPage(getChromeWindow(ev), "about:atom-extensions");
        },
      });
    }

    if (CustomizableUI.getWidget("atom-settings-button")?.provider !== CustomizableUI.PROVIDER_API) {
      CustomizableUI.createWidget({
        id: "atom-settings-button",
        type: "button",
        defaultArea: CustomizableUI.AREA_NAVBAR,
        label: "ATOM Settings",
        tooltiptext: "ATOM Settings & Privacy",
        onCreated: node => {
          node.classList.add("chromeclass-toolbar-additional");
        },
        onCommand: ev => {
          this._openAboutPage(getChromeWindow(ev), "about:atom-settings");
        },
      });
    }
  },
};
