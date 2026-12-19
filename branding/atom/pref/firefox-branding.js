/* ATOM Browser Branding & Privacy-First Defaults */

// Eliminate Mozilla promotional/welcome URLs & onboarding clutter
pref("startup.homepage_override_url", "");
pref("startup.homepage_welcome_url", "");
pref("startup.homepage_welcome_url.additional", "");
pref("browser.startup.homepage_override.mstone", "ignore");
pref("browser.aboutwelcome.enabled", false);
pref("trailhead.firstrun.didSeeAboutWelcome", true);
pref("browser.newtabpage.activity-stream.asrouter.userprefs.cfr.addons", false);
pref("browser.newtabpage.activity-stream.asrouter.userprefs.cfr.features", false);
pref("browser.messaging-system.whatsNewPanel.enabled", false);
pref("messaging-system.rsexperimentloader.enabled", false);

// Disable Firefox Accounts, AI features, Form Autofill, and IP Protection clutter
pref("identity.fxaccounts.enabled", false);
pref("browser.ml.enable", false);
pref("browser.ml.chat.enabled", false);
pref("browser.ml.chat.sidebar", false);
pref("browser.ml.chat.menu", false);
pref("browser.ml.chat.page", false);
pref("browser.ml.chat.shortcuts", false);
pref("browser.ml.linkPreview.enabled", false);
pref("browser.tabs.groups.smart.enabled", false);
pref("browser.aiwindow.enabled", false);
pref("browser.ipProtection.enabled", false);
pref("extensions.formautofill.available", "off");
pref("sidebar.main.tools", "");
pref("atom.ai.enabled", false);

// Update behavior
pref("app.update.interval", 86400);
pref("app.update.promptWaitTime", 86400);
pref("app.update.url.manual", "about:atom-settings#about");
pref("app.update.url.details", "about:atom-settings#about");
pref("app.update.checkInstallTime.days", 2);
pref("app.update.badgeWaitTime", 0);

// Strict zero-telemetry & zero-unnecessary-pings policy
pref("toolkit.telemetry.enabled", false);
pref("toolkit.telemetry.unified", false);
pref("toolkit.telemetry.server", "");
pref("toolkit.telemetry.archive.enabled", false);
pref("toolkit.telemetry.newProfilePing.enabled", false);
pref("toolkit.telemetry.shutdownPingSender.enabled", false);
pref("toolkit.telemetry.updatePing.enabled", false);
pref("toolkit.telemetry.bhrPing.enabled", false);
pref("toolkit.telemetry.firstShutdownPing.enabled", false);
pref("datareporting.healthreport.uploadEnabled", false);
pref("datareporting.policy.dataSubmissionEnabled", false);
pref("datareporting.usage.uploadEnabled", false);
pref("browser.ping-centre.telemetry", false);
pref("browser.search.serpEventTelemetry.enabled", false);
pref("app.shield.optoutstudies.enabled", false);
pref("app.normandy.enabled", false);
pref("app.normandy.api_url", "");
pref("browser.discovery.enabled", false);
pref("extensions.pocket.enabled", false);
pref("extensions.getAddons.cache.enabled", false);
pref("browser.newtabpage.activity-stream.feeds.telemetry", false);
pref("browser.newtabpage.activity-stream.telemetry", false);
pref("browser.newtabpage.activity-stream.feeds.section.topstories", false);
pref("browser.newtabpage.activity-stream.section.highlights.includePocket", false);
pref("browser.newtabpage.activity-stream.showSponsored", false);
pref("browser.newtabpage.activity-stream.showSponsoredTopSites", false);
pref("browser.urlbar.suggest.quicksuggest.all", false);
pref("browser.urlbar.suggest.quicksuggest.sponsored", false);
pref("browser.urlbar.suggest.quicksuggest.nonsponsored", false);
pref("browser.urlbar.quicksuggest.online.enabled", false);
pref("browser.urlbar.merino.endpointURL", "");
pref("browser.urlbar.suggest.trending", false);
pref("browser.urlbar.suggest.weather", false);
pref("network.captive-portal-service.enabled", false);
pref("network.connectivity-service.enabled", false);
pref("captivedetect.canonicalURL", "");
pref("browser.region.network.url", "");
pref("browser.region.network.scan", false);
pref("signon.management.page.breach-alerts.enabled", false);

// Address bar search & suggestions (never send keystrokes externally by default)
pref("browser.urlbar.scotchBonnet.enableOverride", false);
pref("browser.urlbar.unifiedSearchButton.always", false);
pref("browser.urlbar.suggest.searches", false);
pref("browser.search.suggest.enabled", false);
pref("browser.urlbar.suggest.history", true);
pref("browser.urlbar.suggest.bookmark", true);
pref("browser.urlbar.suggest.openpage", true);
pref("browser.urlbar.suggest.topsites", false);

// Comprehensive Gecko privacy, cookie consent rejection, popup & threat protection defaults
pref("browser.contentblocking.category", "strict");
pref("network.cookie.cookieBehavior", 5);
pref("cookiebanners.service.mode", 1); // MODE_REJECT only (never accept)
pref("cookiebanners.service.mode.privateBrowsing", 1);
pref("cookiebanners.service.enableGlobalRules", true);
pref("cookiebanners.service.enableGlobalRules.subFrames", true);
pref("cookiebanners.cookieInjector.enabled", true);
pref("privacy.bounceTrackingProtection.mode", 1);
pref("permissions.default.desktop-notification", 2); // Block notifications by default
pref("dom.disable_open_during_load", true);
pref("dom.popup_maximum", 3);
pref("dom.security.https_only_mode", true);
pref("dom.security.https_only_mode_pbm", true);
pref("privacy.fingerprintingProtection", true);
pref("privacy.globalprivacycontrol.enabled", true);
pref("privacy.query_stripping.enabled", true);
pref("privacy.query_stripping.enabled.pbmode", true);
pref("privacy.trackingprotection.enabled", true);
pref("privacy.trackingprotection.socialtracking.enabled", true);
pref("privacy.trackingprotection.cryptomining.enabled", true);
pref("privacy.trackingprotection.fingerprinting.enabled", true);
pref("privacy.trackingprotection.emailtracking.enabled", true);
pref("browser.safebrowsing.malware.enabled", true);
pref("browser.safebrowsing.phishing.enabled", true);
pref("browser.safebrowsing.downloads.enabled", true);
pref("browser.safebrowsing.downloads.remote.enabled", true);
pref("browser.safebrowsing.downloads.remote.block_potentially_unwanted", true);
pref("browser.safebrowsing.downloads.remote.block_uncommon", true);
pref("extensions.getAddons.showPane", false);
pref("extensions.htmlaboutaddons.recommendations.enabled", false);

// ATOM native Shield, Consent, VPN & Tab Suspender defaults
pref("atom.shield.enabled", true);
pref("atom.shield.level", "standard");
pref("atom.shield.blockAds", true);
pref("atom.shield.blockTrackers", true);
pref("atom.shield.blockMalware", true);
pref("atom.shield.stripParams", true);
pref("atom.shield.cosmeticEnabled", true);
pref("atom.shield.autoUpdateFilters", true);
pref("atom.shield.recordDetailedHistory", true);
pref("atom.consent.autoReject", true);
pref("atom.vpn.killSwitch", false);
pref("atom.vpn.autoConnect", false);
pref("atom.tabs.suspendEnabled", true);
pref("atom.tabs.suspendMinutes", 15);

// ATOM Cosmic Minimalism customization defaults
pref("atom.ui.theme", "dark");
pref("atom.ui.monochrome", false);
pref("atom.ui.accentColor", "monochrome");
pref("atom.ui.density", "balanced");
pref("atom.ui.compactTabs", false);
pref("atom.ui.glassStyle", "acrylic");
pref("atom.ui.transparency", 78);
pref("atom.ui.reducedEffects", false);
pref("atom.ui.reducedMotion", false);
pref("atom.ui.layoutMode", "horizontal");
pref("atom.ui.sidebarWidth", 240);
pref("atom.ui.startBg", "nebula-obsidian");
pref("atom.ui.startBgBrightness", 100);
pref("atom.ui.startBgBlur", 0);
pref("atom.ui.startShowLogo", true);
pref("atom.ui.startShowSearch", true);
pref("atom.ui.startShowShortcuts", true);
pref("atom.ui.startMinimal", false);
pref("atom.ui.toolbar.vpn", true);
pref("atom.ui.toolbar.shield", true);
pref("atom.ui.toolbar.downloads", true);
pref("atom.ui.toolbar.layout", false);
pref("atom.ui.toolbar.extensions", false);
pref("atom.ui.toolbar.settings", false);
pref("atom.ui.toolbar.home", false);
pref("atom.ui.toolbarVersion", 3);

// Performance & memory efficiency defaults (preserving Fission site isolation)
pref("browser.sessionstore.restore_on_demand", true);
pref("browser.sessionstore.restore_pinned_tabs_on_demand", true);
pref("browser.tabs.unloadOnLowMemory", true);
pref("browser.newtab.preload", false);
pref("browser.pagethumbnails.capturing_disabled", true);
pref("browser.places.speculativeConnect.enabled", false);
pref("browser.urlbar.speculativeConnect.enabled", false);
pref("dom.ipc.processPrelaunch.fission.number", 0);
pref("browser.sessionhistory.max_total_viewers", 2);
pref("browser.cache.memory.capacity", 32768);
pref("browser.prefetch-next", false);
pref("network.dns.disablePrefetch", true);
pref("network.predictor.enabled", false);
pref("network.http.speculative-parallel-limit", 0);

// Native Windows 11 Liquid Glass, Downloads & Layout defaults
pref("browser.download.autohideButton", false);
pref("browser.tabs.groups.enabled", true);
pref("widget.windows.mica", true);
pref("widget.windows.mica.popups", 2);
pref("widget.windows.mica.toplevel-backdrop", 2);
pref("browser.tabs.inTitlebar", 1);
pref("sidebar.revamp", true);
pref("sidebar.verticalTabs", false);
pref("sidebar.visibility", "hide-sidebar");
pref("sidebar.verticalTabs.dragToPinPromo.dismissed", true);
pref("browser.toolbars.bookmarks.visibility", "never");
pref("browser.shell.checkDefaultBrowser", false);
pref("browser.aboutConfig.showWarning", false);
pref("devtools.selfxss.count", 5);
