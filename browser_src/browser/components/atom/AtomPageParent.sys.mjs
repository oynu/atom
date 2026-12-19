/* ATOM Parent Actor handling Start Page queries in privilegedabout */

import { AtomShield } from "moz-src:///browser/components/atom/AtomShield.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  SearchService: "moz-src:///toolkit/components/search/SearchService.sys.mjs",
});

const DEFAULT_SHORTCUTS = [
  { title: "YouTube", url: "https://www.youtube.com" },
  { title: "GitHub", url: "https://github.com" },
  { title: "Wikipedia", url: "https://www.wikipedia.org" },
];

const ACCENT_MAP = {
  monochrome: { dark: "#D7D9DE", darkInk: "#08090C", light: "#141518", lightInk: "#F5F5F7" },
  silver: { dark: "#D7D9DE", darkInk: "#08090C", light: "#52525B", lightInk: "#FFFFFF" },
  slate: { dark: "#94A3B8", darkInk: "#08090C", light: "#334155", lightInk: "#FFFFFF" },
  graphite: { dark: "#A1A1AA", darkInk: "#08090C", light: "#27272A", lightInk: "#FFFFFF" },
  emerald: { dark: "#34D399", darkInk: "#052E16", light: "#059669", lightInk: "#FFFFFF" },
  amber: { dark: "#FBBF24", darkInk: "#271400", light: "#B45309", lightInk: "#FFFFFF" },
};

function getShortcuts() {
  try {
    let raw = Services.prefs.getStringPref("atom.start.shortcuts", "");
    if (raw) {
      let arr = JSON.parse(raw);
      if (Array.isArray(arr)) return arr;
    }
  } catch (_) {}
  return DEFAULT_SHORTCUTS;
}

async function readStartBgData(startBg) {
  if (startBg !== "custom") return "";
  try {
    let p = PathUtils.join(PathUtils.profileDir, "atom-start-bg.dat");
    if (await IOUtils.exists(p)) {
      return await IOUtils.readUTF8(p);
    }
  } catch (_) {}
  return "";
}

function getBrowserWindow(actor) {
  let browser = actor.browsingContext?.top?.embedderElement;
  return (
    browser?.ownerDocument?.defaultView ||
    browser?.documentGlobal ||
    Services.wm.getMostRecentWindow("navigator:browser")
  );
}

export class AtomPageParent extends JSWindowActorParent {
  async receiveMessage(message) {
    switch (message.name) {
      case "Atom:GetStartState": {
        await lazy.SearchService.init();
        let def = await lazy.SearchService.getDefault();
        let snap = AtomShield.getSnapshot();
        let startBg = Services.prefs.getStringPref("atom.ui.startBg", "nebula-obsidian");
        let startBgData = await readStartBgData(startBg);
        let today = snap.stats?.today || {};
        let todayBlocked =
          (today.ads_blocked || 0) +
          (today.trackers_blocked || 0) +
          (today.malware_blocked || 0) +
          (today.popups_blocked || 0) +
          (today.cookies_blocked || 0) +
          (today.consent_banners || 0);

        return {
          theme: Services.prefs.getStringPref("atom.ui.theme", "dark"),
          monochrome: Services.prefs.getBoolPref("atom.ui.monochrome", false),
          accentColor: Services.prefs.getStringPref("atom.ui.accentColor", "monochrome"),
          accentMap: ACCENT_MAP,
          transparency: Services.prefs.getIntPref("atom.ui.transparency", 78),
          reducedEffects: Services.prefs.getBoolPref("atom.ui.reducedEffects", false),
          reducedMotion: Services.prefs.getBoolPref("atom.ui.reducedMotion", false),
          startBg,
          startBgData,
          startBgBrightness: Services.prefs.getIntPref("atom.ui.startBgBrightness", 100),
          startBgBlur: Services.prefs.getIntPref("atom.ui.startBgBlur", 0),
          showLogo: Services.prefs.getBoolPref("atom.ui.startShowLogo", true),
          showSearch: Services.prefs.getBoolPref("atom.ui.startShowSearch", true),
          showShortcuts: Services.prefs.getBoolPref("atom.ui.startShowShortcuts", true),
          minimalMode: Services.prefs.getBoolPref("atom.ui.startMinimal", false),
          defaultEngine: def ? def.name : "Search",
          shortcuts: getShortcuts(),
          shield: {
            enabled: snap.enabled,
            todayBlocked,
          },
        };
      }

      case "Atom:Search": {
        let { query } = message.data || {};
        await lazy.SearchService.init();
        let chosen = (await lazy.SearchService.getDefault()) || (await lazy.SearchService.getEngines())[0];
        if (!chosen) return null;
        return chosen.getSubmission(String(query || "")).uri.spec;
      }

      case "Atom:SaveShortcuts": {
        let list = Array.isArray(message.data?.shortcuts) ? message.data.shortcuts : [];
        Services.prefs.setStringPref("atom.start.shortcuts", JSON.stringify(list));
        return true;
      }

      case "Atom:SaveStartPrefs": {
        let d = message.data || {};
        if (typeof d.startBg === "string") {
          Services.prefs.setStringPref("atom.ui.startBg", d.startBg);
        }
        if (typeof d.startBgBrightness === "number") {
          Services.prefs.setIntPref(
            "atom.ui.startBgBrightness",
            Math.max(20, Math.min(140, Math.round(d.startBgBrightness)))
          );
        }
        if (typeof d.startBgBlur === "number") {
          Services.prefs.setIntPref(
            "atom.ui.startBgBlur",
            Math.max(0, Math.min(24, Math.round(d.startBgBlur)))
          );
        }
        if (typeof d.showLogo === "boolean") {
          Services.prefs.setBoolPref("atom.ui.startShowLogo", d.showLogo);
        }
        if (typeof d.showSearch === "boolean") {
          Services.prefs.setBoolPref("atom.ui.startShowSearch", d.showSearch);
        }
        if (typeof d.showShortcuts === "boolean") {
          Services.prefs.setBoolPref("atom.ui.startShowShortcuts", d.showShortcuts);
        }
        if (typeof d.minimalMode === "boolean") {
          Services.prefs.setBoolPref("atom.ui.startMinimal", d.minimalMode);
        }
        if (typeof d.customBgData === "string" && d.customBgData.startsWith("data:image/")) {
          let dest = PathUtils.join(PathUtils.profileDir, "atom-start-bg.dat");
          await IOUtils.writeUTF8(dest, d.customBgData);
          Services.prefs.setStringPref("atom.ui.startBg", "custom");
        }
        return true;
      }

      case "Atom:OpenAbout": {
        let url = String(message.data?.url || "");
        let allowed = [
          "about:atom-privacy",
          "about:atom-settings",
          "about:atom-extensions",
          "about:atom-downloads",
        ];
        let base = url.split("#")[0];
        if (allowed.includes(base)) {
          let win = getBrowserWindow(this);
          if (win?.gBrowser) {
            win.gBrowser.selectedTab = win.gBrowser.addTrustedTab(url);
          }
        }
        return true;
      }
    }
    return null;
  }
}
