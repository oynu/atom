/* ATOM Native Cookie Consent Auto-Reject Child Actor */

const CMP_SELECTORS = [
  { cmp: "OneTrust", sel: "#onetrust-reject-all-handler, .ot-pc-refuse-all-handler" },
  { cmp: "Cookiebot", sel: "#CybotCookiebotDialogBodyButtonDecline" },
  { cmp: "Didomi", sel: "#didomi-notice-disagree-button, .didomi-continue-without-agreeing" },
  {
    cmp: "Quantcast",
    sel: 'button.qc-cmp2-summary-buttons[mode="secondary"], .qc-cmp2-summary-buttons > button:first-child, .sp_choice_type_13',
  },
  { cmp: "Sourcepoint", sel: 'button[title*="Reject" i], button[aria-label*="Reject" i].sp_choice_type_13' },
  { cmp: "TrustArc", sel: "a.required, .truste-button2, #truste-consent-required" },
  { cmp: "CookieYes", sel: ".cky-btn-reject" },
  { cmp: "Complianz", sel: ".cmplz-deny" },
  { cmp: "Klaro", sel: ".cn-decline" },
  { cmp: "Osano", sel: ".osano-cm-denyAll" },
  { cmp: "Borlabs", sel: "a._brlbs-refuse-btn" },
  { cmp: "ConsentManager", sel: "#cmpbntnotxt, .cmpboxbtnno" },
  { cmp: "Iubenda", sel: ".iubenda-cs-reject-btn" },
  { cmp: "CookieFirst", sel: 'button[data-cookiefirst-action="reject"]' },
  { cmp: "CookieInformation", sel: "#coi-banner-decline, .coi-banner__decline" },
  { cmp: "Axeptio", sel: "#axeptio_btn_dismiss" },
  { cmp: "Termly", sel: 'button[data-tid="banner-decline"]' },
  { cmp: "Civic", sel: "#ccc-reject-settings, .ccc-reject-button" },
  { cmp: "Google Consent", sel: 'form[action*="consent"] button[aria-label*="Reject"], button[jsname="tWT92d"]' },
  { cmp: "Microsoft", sel: 'button[data-id="consent-reject"], #wcpConsentBannerCtrl button:nth-child(2)' },
  { cmp: "Amazon", sel: "#sp-cc-rejectall-link" },
  { cmp: "Reddit", sel: 'shreddit-cookie-banner button[slot="reject-button"]' },
];

const REJECT_TEXT_PATTERNS = new Set([
  "reject all",
  "reject",
  "reject optional",
  "reject non-essential",
  "reject optional cookies",
  "decline all",
  "decline",
  "decline optional cookies",
  "deny all",
  "deny",
  "refuse all",
  "only essential",
  "essential only",
  "necessary only",
  "only necessary",
  "use necessary cookies only",
  "essential cookies only",
  "continue without accepting",
  "do not accept",
  "rechazar todo",
  "rechazar",
  "solo esenciales",
  "tout refuser",
  "continuer sans accepter",
  "alle ablehnen",
  "nur notwendige",
  "rifiuta tutto",
]);

function isElementVisible(el) {
  if (!el || !el.isConnected) return false;
  if (typeof el.checkVisibility === "function") {
    try {
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
        return false;
      }
    } catch (_) {}
  }
  let win = el.ownerDocument?.defaultView;
  if (win) {
    let style = win.getComputedStyle(el);
    if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return false;
    }
  }
  let rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export class AtomConsentChild extends JSWindowActorChild {
  constructor() {
    super();
    this._handledDocs = new WeakSet();
    this._reportedUnresolved = new WeakSet();
    this._observers = new WeakMap();
  }

  didDestroy() {
    this._disconnectObserver();
  }

  _disconnectObserver() {
    try {
      let doc = this.document;
      let obs = doc && this._observers.get(doc);
      if (obs) {
        obs.disconnect();
        this._observers.delete(doc);
      }
    } catch (_) {}
  }

  async handleEvent(event) {
    if (event.type !== "DOMContentLoaded" && event.type !== "load") return;
    let doc = this.document;
    if (!doc || !doc.body || this._handledDocs.has(doc)) return;

    let uri = doc.documentURI || "";
    if (!uri.startsWith("http://") && !uri.startsWith("https://")) return;

    let allowed = false;
    try {
      allowed = await this.sendQuery("AtomConsent:ShouldRun", {
        host: this.contentWindow?.location?.hostname || "",
      });
    } catch (_) {
      return;
    }
    if (!allowed || this._handledDocs.has(doc)) return;

    if (this._tryReject(doc)) return;

    if (event.type === "DOMContentLoaded" && !this._observers.has(doc)) {
      let win = this.contentWindow;
      let obs = new win.MutationObserver(() => {
        if (this._handledDocs.has(doc)) {
          this._disconnectObserver();
          return;
        }
        this._tryReject(doc);
      });
      obs.observe(doc.body, { childList: true, subtree: true });
      this._observers.set(doc, obs);

      win.setTimeout(() => this._tryReject(doc), 800);
      win.setTimeout(() => {
        if (!this._tryReject(doc)) {
          this._detectUnresolvedBanner(doc);
        }
      }, 1300);
      win.setTimeout(() => {
        if (!this._tryReject(doc)) {
          this._detectUnresolvedBanner(doc);
        }
        this._disconnectObserver();
      }, 2600);
    }
  }

  _clickAndReport(doc, el, cmpName) {
    this._handledDocs.add(doc);
    this._disconnectObserver();
    try {
      el.click();
    } catch (_) {
      return false;
    }
    try {
      this.sendAsyncMessage("AtomConsent:Handled", {
        host: this.contentWindow?.location?.hostname || "",
        cmp: cmpName,
      });
    } catch (_) {}
    return true;
  }

  _tryReject(doc) {
    if (!doc || this._handledDocs.has(doc)) return true;

    for (let { cmp, sel } of CMP_SELECTORS) {
      let match = null;
      try {
        match = doc.querySelector(sel);
      } catch (_) {}
      if (match && isElementVisible(match)) {
        return this._clickAndReport(doc, match, cmp);
      }
    }

    // Shadow DOM CMP checks (Usercentrics, Ketch, Transcend)
    try {
      let ucHost = doc.getElementById("usercentrics-root");
      let ucBtn = ucHost?.shadowRoot?.querySelector('button[data-testid="uc-deny-all-button"]');
      if (ucBtn && isElementVisible(ucBtn)) {
        return this._clickAndReport(doc, ucBtn, "Usercentrics");
      }
      let ketchHost = doc.getElementById("ketch-banner") || doc.querySelector("ketch-banner");
      let ketchBtn = ketchHost?.shadowRoot?.querySelector('button[id*="reject" i], button[aria-label*="Reject" i]');
      if (ketchBtn && isElementVisible(ketchBtn)) {
        return this._clickAndReport(doc, ketchBtn, "Ketch");
      }
    } catch (_) {}

    // Semantic fallback ONLY inside visible cookie/consent dialog containers
    try {
      let containers = doc.querySelectorAll(
        '[role="dialog"], [class*="cookie" i], [id*="cookie" i], [class*="consent" i], [id*="consent" i]'
      );
      for (let container of containers) {
        if (!isElementVisible(container)) continue;
        let btns = container.querySelectorAll('button, a[role="button"], input[type="button"]');
        for (let btn of btns) {
          if (!isElementVisible(btn)) continue;
          let txt = (
            btn.innerText ||
            btn.textContent ||
            btn.getAttribute("aria-label") ||
            btn.value ||
            ""
          )
            .replace(/\s+/g, " ")
            .trim()
            .toLowerCase();
          if (REJECT_TEXT_PATTERNS.has(txt)) {
            return this._clickAndReport(doc, btn, "Consent Dialog");
          }
        }
      }
    } catch (_) {}

    return false;
  }

  _detectUnresolvedBanner(doc) {
    if (!doc || this._handledDocs.has(doc) || this._reportedUnresolved.has(doc)) return;
    try {
      let containers = doc.querySelectorAll(
        '#onetrust-banner-sdk, #CybotCookiebotDialog, #didomi-host, [class*="cookie-banner" i], [id*="cookie-banner" i], [class*="consent-banner" i], [id*="consent-banner" i]'
      );
      for (let el of containers) {
        if (isElementVisible(el)) {
          let txt = (el.textContent || "").toLowerCase();
          if (txt.includes("cookie") || txt.includes("consent")) {
            this._reportedUnresolved.add(doc);
            this.sendAsyncMessage("AtomConsent:Unresolved", {
              host: this.contentWindow?.location?.hostname || "",
              cmp: "Banner without automatic reject",
            });
            return;
          }
        }
      }
    } catch (_) {}
  }
}
