/* ATOM Native Cookie Consent Auto-Reject Parent Actor */

import { AtomShield } from "moz-src:///browser/components/atom/AtomShield.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
});

function getBrowserContext(actor) {
  let browser = actor.browsingContext?.top?.embedderElement;
  let win = browser?.ownerDocument?.defaultView || browser?.documentGlobal || null;
  let tab = win?.gBrowser?.getTabForBrowser?.(browser) || null;
  let isPrivate = browser ? lazy.PrivateBrowsingUtils.isBrowserPrivate(browser) : false;
  return { browser, win, tab, isPrivate };
}

export class AtomConsentParent extends JSWindowActorParent {
  receiveMessage(message) {
    let host = String(message.data?.host || "").trim().toLowerCase();
    if (host.startsWith("www.")) host = host.slice(4);

    if (message.name === "AtomConsent:ShouldRun") {
      if (!Services.prefs.getBoolPref("atom.shield.enabled", true)) return false;
      if (!Services.prefs.getBoolPref("atom.consent.autoReject", true)) return false;
      if (host && AtomShield.isSiteAllowlisted(host)) return false;
      return true;
    }

    if (message.name === "AtomConsent:Handled") {
      let cmp = String(message.data?.cmp || "Cookie Consent");
      let { browser, tab, isPrivate } = getBrowserContext(this);

      let topHost = host;
      try {
        let uriHost = browser?.currentURI?.host?.toLowerCase();
        if (uriHost) topHost = uriHost.startsWith("www.") ? uriHost.slice(4) : uriHost;
      } catch (_) {}

      AtomShield.recordConsentBanner(topHost || host, cmp, tab, isPrivate);

      if (topHost) {
        try {
          let uri = Services.io.newURI("https://" + topHost);
          Services.cookieBanners.setDomainPref(
            uri,
            Ci.nsICookieBannerService.MODE_REJECT,
            isPrivate
          );
        } catch (_) {}
      }
      return true;
    }

    if (message.name === "AtomConsent:Unresolved") {
      let cmp = String(message.data?.cmp || "Cookie Consent");
      let { browser, tab } = getBrowserContext(this);
      let topHost = host;
      try {
        let uriHost = browser?.currentURI?.host?.toLowerCase();
        if (uriHost) topHost = uriHost.startsWith("www.") ? uriHost.slice(4) : uriHost;
      } catch (_) {}
      AtomShield.recordConsentUnresolved(topHost || host, cmp, tab);
      return true;
    }

    return null;
  }
}
