/* ATOM Native Background Tab Suspender */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";
import { AtomShield } from "moz-src:///browser/components/atom/AtomShield.sys.mjs";

const lazy = {};
XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "SUSPEND_ENABLED",
  "atom.tabs.suspendEnabled",
  true
);
XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "SUSPEND_MINUTES",
  "atom.tabs.suspendMinutes",
  15
);

export const AtomTabSuspender = {
  _initialized: false,
  _timer: null,
  _lastActive: new WeakMap(),
  _attachedWindows: new WeakSet(),

  init() {
    if (this._initialized) return;
    this._initialized = true;

    Services.obs.addObserver(this, "quit-application");

    let timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    this._timer = timer;
    timer.initWithCallback(
      () => {
        if (lazy.SUSPEND_ENABLED) {
          this.suspendInactiveTabs(false);
        }
      },
      60000,
      Ci.nsITimer.TYPE_REPEATING_SLACK
    );
  },

  observe(_subject, topic) {
    if (topic === "quit-application") {
      if (this._timer) {
        this._timer.cancel();
        this._timer = null;
      }
      try {
        Services.obs.removeObserver(this, "quit-application");
      } catch (_) {}
    }
  },

  _registerQuitCleanup() {
    if (this._quitCleanupRegistered) return;
    this._quitCleanupRegistered = true;
    this._closeTimes = [];
    this._reclaimTimer = null;
    const quitObs = {
      observe: () => {
        if (this._reclaimTimer) {
          this._reclaimTimer.cancel();
          this._reclaimTimer = null;
        }
        try {
          Services.obs.removeObserver(quitObs, "quit-application");
        } catch {}
      },
    };
    Services.obs.addObserver(quitObs, "quit-application");
  },

  _onTabClosed() {
    if (!this._closeTimes) this._closeTimes = [];
    let now = Date.now();
    this._closeTimes = this._closeTimes.filter(t => now - t <= 10000);
    this._closeTimes.push(now);
    if (this._closeTimes.length < 3) return;
    if (this._reclaimTimer) {
      this._reclaimTimer.cancel();
    }
    let timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    this._reclaimTimer = timer;
    timer.initWithCallback(
      () => {
        this._reclaimTimer = null;
        this._closeTimes = [];
        try {
          Services.obs.notifyObservers(null, "memory-pressure", "heap-minimize");
        } catch {}
      },
      1200,
      Ci.nsITimer.TYPE_ONE_SHOT
    );
  },

  attachWindow(win) {
    if (!win || !win.gBrowser || this._attachedWindows.has(win)) return;
    this._attachedWindows.add(win);
    this._registerQuitCleanup();

    let now = Date.now();
    for (let tab of win.gBrowser.tabs) {
      if (!this._lastActive.has(tab)) {
        this._lastActive.set(tab, now);
      }
    }

    let tc = win.gBrowser.tabContainer;
    tc.addEventListener("TabOpen", ev => {
      if (ev.target) {
        this._lastActive.set(ev.target, Date.now());
      }
    });
    tc.addEventListener("TabSelect", () => {
      if (win.gBrowser?.selectedTab) {
        this._lastActive.set(win.gBrowser.selectedTab, Date.now());
      }
    });
    tc.addEventListener("TabClose", ev => {
      if (ev.target && this._lastActive?.delete) {
        this._lastActive.delete(ev.target);
      }
      this._onTabClosed();
    });
  },

  suspendInactiveTabs(forceAllBackground = false) {
    let suspended = 0;
    let now = Date.now();
    let thresholdMs = Math.max(1, lazy.SUSPEND_MINUTES) * 60 * 1000;

    let enumWins = Services.wm.getEnumerator("navigator:browser");
    while (enumWins.hasMoreElements()) {
      let win = enumWins.getNext();
      if (!win.gBrowser) continue;
      let selected = win.gBrowser.selectedTab;
      for (let tab of Array.from(win.gBrowser.tabs)) {
        if (tab === selected || tab.pinned || tab.soundPlaying || tab.closing) continue;
        if (tab.hasAttribute("pending")) continue;
        let spec = tab.linkedBrowser?.currentURI?.spec || "";
        if (spec.startsWith("about:") || spec.startsWith("chrome:")) continue;

        let last = this._lastActive.get(tab) || 0;
        if (forceAllBackground || (last > 0 && now - last >= thresholdMs)) {
          try {
            let discarded = win.gBrowser.discardBrowser(tab, true);
            if (discarded !== false) suspended += 1;
          } catch (_) {}
        }
      }
    }

    if (suspended > 0) {
      AtomShield.recordSuspendedTabs(suspended);
      try {
        Services.obs.notifyObservers(null, "memory-pressure", "heap-minimize");
      } catch (_) {}
    }
    return suspended;
  },
};
