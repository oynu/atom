"""Idempotently sync ATOM branding, mozconfig, and native source patches into the Firefox ESR tree."""
import argparse
import os
import shutil

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
FF_SRC = os.environ.get(
    "ATOM_FF_SRC", os.path.join(os.path.expanduser("~"), "atom-build", "firefox-153.9.0")
)


def copy_tree_overwrite(src: str, dst: str) -> None:
    for root, _, files in os.walk(src):
        rel = os.path.relpath(root, src)
        target_dir = os.path.join(dst, rel) if rel != "." else dst
        os.makedirs(target_dir, exist_ok=True)
        for f in files:
            src_file = os.path.join(root, f)
            dst_file = os.path.join(target_dir, f)
            shutil.copy2(src_file, dst_file)


def copy_text_lf(src: str, dst: str) -> None:
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with open(src, "r", encoding="utf-8") as f:
        text = f.read().replace("\r\n", "\n")
    with open(dst, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


def patch_file(rel_path: str, replacements: list[tuple[str | tuple[str, ...], str]]) -> None:
    full = os.path.join(FF_SRC, rel_path)
    with open(full, "r", encoding="utf-8") as f:
        content = f.read()
    changed = False
    for olds, new in replacements:
        if new in content:
            continue
        candidates = (olds,) if isinstance(olds, str) else olds
        matched = False
        for old in candidates:
            if old in content:
                content = content.replace(old, new, 1)
                changed = True
                matched = True
                break
        if not matched:
            raise RuntimeError(f"Patch anchor not found in {rel_path}: {candidates[0]!r}")
    if changed:
        with open(full, "w", encoding="utf-8", newline="\n") as f:
            f.write(content)
        print(f"Patched {rel_path}")


def apply_stage1_branding() -> None:
    unofficial = os.path.join(FF_SRC, "browser", "branding", "unofficial")
    atom_brand_dst = os.path.join(FF_SRC, "browser", "branding", "atom")
    atom_brand_src = os.path.join(REPO_ROOT, "branding", "atom")

    if not os.path.isdir(atom_brand_dst):
        shutil.copytree(unofficial, atom_brand_dst)
    copy_tree_overwrite(atom_brand_src, atom_brand_dst)

    copy_text_lf(
        os.path.join(atom_brand_src, "configure.sh"),
        os.path.join(atom_brand_dst, "configure.sh"),
    )
    copy_text_lf(
        os.path.join(REPO_ROOT, "mozconfig"),
        os.path.join(FF_SRC, "mozconfig"),
    )

    patch_file(
        os.path.join("browser", "moz.configure"),
        [
            (
                'imply_option("MOZ_SERVICES_HEALTHREPORT", True)',
                'imply_option("MOZ_SERVICES_HEALTHREPORT", False)',
            ),
            (
                'imply_option("MOZ_NORMANDY", True)',
                'imply_option("MOZ_NORMANDY", False)',
            ),
            (
                'imply_option("MOZ_APP_VENDOR", "Mozilla")\nimply_option("MOZ_APP_ID", "{ec8030f7-c20a-464f-9b0e-13a3a9e97384}")',
                'imply_option("MOZ_APP_VENDOR", "ATOM")\nimply_option("MOZ_APP_PROFILE", "ATOM")\nimply_option("MOZ_APP_ID", "{a703b405-7f8a-4e2c-9a51-4e7f881a7001}")',
            ),
        ],
    )
    print(f"Synced ATOM branding, mozconfig, and browser/moz.configure into {FF_SRC}")


def apply_full_atom_modules() -> None:
    browser_src = os.path.join(REPO_ROOT, "browser_src")
    if not os.path.isdir(browser_src):
        raise SystemExit(f"browser_src not found at {browser_src}")
    copy_tree_overwrite(browser_src, FF_SRC)
    print(f"Copied browser_src into {FF_SRC}")

    # 1. browser/components/moz.build
    patch_file(
        os.path.join("browser", "components", "moz.build"),
        [
            (
                '    "asrouter",\n',
                '    "asrouter",\n    "atom",\n',
            ),
        ],
    )

    # 2. browser/components/about/AboutRedirector.cpp & components.conf
    patch_file(
        os.path.join("browser", "components", "about", "AboutRedirector.cpp"),
        [
            (
                (
                    '    {"atom-extensions", "chrome://browser/content/atom/extensions.xhtml",\n'
                    '     nsIAboutModule::ALLOW_SCRIPT | nsIAboutModule::IS_SECURE_CHROME_UI},\n',
                    '    {"asrouter", "chrome://browser/content/asrouter/asrouter-admin.html",\n',
                ),
                '    {"atom-privacy", "chrome://browser/content/atom/privacy.xhtml",\n'
                '     nsIAboutModule::ALLOW_SCRIPT | nsIAboutModule::IS_SECURE_CHROME_UI},\n'
                '    {"atom-settings", "chrome://browser/content/atom/settings.xhtml",\n'
                '     nsIAboutModule::ALLOW_SCRIPT | nsIAboutModule::IS_SECURE_CHROME_UI},\n'
                '    {"atom-extensions", "chrome://browser/content/atom/extensions.xhtml",\n'
                '     nsIAboutModule::ALLOW_SCRIPT | nsIAboutModule::IS_SECURE_CHROME_UI},\n'
                '    {"atom-downloads", "chrome://browser/content/atom/downloads.xhtml",\n'
                '     nsIAboutModule::ALLOW_SCRIPT | nsIAboutModule::IS_SECURE_CHROME_UI},\n',
            ),
        ],
    )
    # Cleanly remove duplicate atom-* lines if upgrading from v2 patch
    redir_full = os.path.join(FF_SRC, "browser", "components", "about", "AboutRedirector.cpp")
    with open(redir_full, "r", encoding="utf-8") as f:
        r_lines = f.read()
    # Replace v2 block + ensure settings, downloads, protections route to ATOM pages
    dup_v2 = (
        '    {"atom-privacy", "chrome://browser/content/atom/privacy.xhtml",\n'
        '     nsIAboutModule::ALLOW_SCRIPT | nsIAboutModule::IS_SECURE_CHROME_UI},\n'
        '    {"atom-settings", "chrome://browser/content/atom/settings.xhtml",\n'
        '     nsIAboutModule::ALLOW_SCRIPT | nsIAboutModule::IS_SECURE_CHROME_UI},\n'
        '    {"atom-privacy", "chrome://browser/content/atom/privacy.xhtml",'
    )
    if dup_v2 in r_lines:
        r_lines = r_lines.replace(
            '    {"atom-privacy", "chrome://browser/content/atom/privacy.xhtml",\n'
            '     nsIAboutModule::ALLOW_SCRIPT | nsIAboutModule::IS_SECURE_CHROME_UI},\n'
            '    {"atom-settings", "chrome://browser/content/atom/settings.xhtml",\n'
            '     nsIAboutModule::ALLOW_SCRIPT | nsIAboutModule::IS_SECURE_CHROME_UI},\n'
            '    {"atom-privacy",',
            '    {"atom-privacy",',
            1,
        )
        with open(redir_full, "w", encoding="utf-8", newline="\n") as f:
            f.write(r_lines)
    if '    {"asrouter",' not in r_lines:
        patch_file(
            os.path.join("browser", "components", "about", "AboutRedirector.cpp"),
            [
                (
                    '    {"atom-downloads", "chrome://browser/content/atom/downloads.xhtml",\n'
                    '     nsIAboutModule::ALLOW_SCRIPT | nsIAboutModule::IS_SECURE_CHROME_UI},\n',
                    '    {"atom-downloads", "chrome://browser/content/atom/downloads.xhtml",\n'
                    '     nsIAboutModule::ALLOW_SCRIPT | nsIAboutModule::IS_SECURE_CHROME_UI},\n'
                    '    {"asrouter", "chrome://browser/content/asrouter/asrouter-admin.html",\n',
                )
            ],
        )

    patch_file(
        os.path.join("browser", "components", "about", "AboutRedirector.cpp"),
        [
            (
                '    {"settings", "chrome://browser/content/preferences/preferences.xhtml",\n'
                '     nsIAboutModule::ALLOW_SCRIPT | nsIAboutModule::IS_SECURE_CHROME_UI |\n'
                '         nsIAboutModule::HIDE_FROM_ABOUTABOUT},\n',
                '    {"settings", "chrome://browser/content/atom/settings.xhtml",\n'
                '     nsIAboutModule::ALLOW_SCRIPT | nsIAboutModule::IS_SECURE_CHROME_UI |\n'
                '         nsIAboutModule::HIDE_FROM_ABOUTABOUT},\n',
            ),
            (
                '    {"downloads",\n'
                '     "chrome://browser/content/downloads/contentAreaDownloadsView.xhtml",\n'
                '     nsIAboutModule::ALLOW_SCRIPT | nsIAboutModule::IS_SECURE_CHROME_UI},\n',
                '    {"downloads", "chrome://browser/content/atom/downloads.xhtml",\n'
                '     nsIAboutModule::ALLOW_SCRIPT | nsIAboutModule::IS_SECURE_CHROME_UI},\n',
            ),
            (
                '    {"protections", "chrome://browser/content/protections.html",\n'
                '     nsIAboutModule::URI_SAFE_FOR_UNTRUSTED_CONTENT |\n'
                '         nsIAboutModule::URI_MUST_LOAD_IN_CHILD | nsIAboutModule::ALLOW_SCRIPT |\n'
                '         nsIAboutModule::URI_CAN_LOAD_IN_PRIVILEGEDABOUT_PROCESS |\n'
                '         nsIAboutModule::IS_SECURE_CHROME_UI},\n',
                '    {"protections", "chrome://browser/content/atom/privacy.xhtml",\n'
                '     nsIAboutModule::ALLOW_SCRIPT | nsIAboutModule::IS_SECURE_CHROME_UI},\n',
            ),
        ],
    )

    patch_file(
        os.path.join("browser", "components", "about", "components.conf"),
        [
            (
                (
                    "    'atom-extensions',\n",
                    "    'asrouter',\n",
                ),
                "    'atom-extensions',\n    'atom-downloads',\n",
            ),
        ],
    )
    conf_full = os.path.join(FF_SRC, "browser", "components", "about", "components.conf")
    with open(conf_full, "r", encoding="utf-8") as f:
        c_lines = f.read()
    if "'atom-privacy'" not in c_lines:
        patch_file(
            os.path.join("browser", "components", "about", "components.conf"),
            [
                (
                    "    'asrouter',\n",
                    "    'asrouter',\n    'atom-privacy',\n    'atom-settings',\n",
                )
            ],
        )

    # 3. browser/components/BrowserGlue.sys.mjs
    patch_file(
        os.path.join("browser", "components", "BrowserGlue.sys.mjs"),
        [
            (
                '  ASRouterNewTabHook: "resource:///modules/asrouter/ASRouterNewTabHook.sys.mjs",\n',
                '  ASRouterNewTabHook: "resource:///modules/asrouter/ASRouterNewTabHook.sys.mjs",\n'
                '  AtomUIController:\n'
                '    "moz-src:///browser/components/atom/AtomUIController.sys.mjs",\n',
            ),
            (
                '    // handle any UI migration\n    this._migrateUI();\n',
                '    // handle any UI migration\n    this._migrateUI();\n\n'
                '    lazy.AtomUIController.init();\n',
            ),
        ],
    )

    # 4. browser/components/newtab/AboutNewTabRedirector.sys.mjs
    patch_file(
        os.path.join("browser", "components", "newtab", "AboutNewTabRedirector.sys.mjs"),
        [
            (
                (
                    '''  get defaultURL() {
    if (this.remoteRendererEnabled) {
      return "resource://newtab/data/content/remote-renderer-host.html";
    }

    // Generate the desired activity stream resource depending on state, e.g.,
    // "resource://newtab/prerendered/activity-stream.html"
    // "resource://newtab/prerendered/activity-stream-debug.html"
    // "resource://newtab/prerendered/activity-stream-noscripts.html"
    return [
      "resource://newtab/prerendered/",
      "activity-stream",
      this.activityStreamDebug && this.selfLoadingEnabled ? "-debug" : "",
      this.selfLoadingEnabled ? "" : "-noscripts",
      ".html",
    ].join("");
  }''',
                    '''  get defaultURL() {
    return "chrome://browser/content/atom/start.xhtml";
  }''',
                ),
                '''  get defaultURL() {
    return "chrome://browser/content/atom/start.xhtml";
  }''',
            ),
            (
                '''    ChromeUtils.registerWindowActor("AboutNewTab", {
      parent: {
        esModuleURI: "resource:///actors/AboutNewTabParent.sys.mjs",
      },
      child: {
        esModuleURI: "resource:///actors/AboutNewTabChild.sys.mjs",
        events: {
          DOMDocElementInserted: {},
          DOMContentLoaded: { capture: true },
          load: { capture: true },
          unload: { capture: true },
          pageshow: {},
          visibilitychange: {},
        },
        observers: ["intl:l10n-sources-changed"],
      },
      // The wildcard on about:newtab is for the # parameter
      // that is used for the newtab devtools. The wildcard for about:home
      // is similar, and also allows for falling back to loading the
      // about:home document dynamically if an attempt is made to load
      // about:home?jscache from the AboutHomeStartupCache as a top-level
      // load.
      matches: ["about:home*", "about:newtab*"],
      remoteTypes: ["privilegedabout"],
    });''',
                '''    ChromeUtils.registerWindowActor("AtomPage", {
      parent: {
        esModuleURI: "moz-src:///browser/components/atom/AtomPageParent.sys.mjs",
      },
      child: {
        esModuleURI: "moz-src:///browser/components/atom/AtomPageChild.sys.mjs",
        events: {
          DOMDocElementInserted: { capture: true },
        },
      },
      matches: ["about:home*", "about:newtab*"],
      remoteTypes: ["privilegedabout"],
    });''',
            ),
            (
                '''    if (!this.#addonInitialized) {
      return this.#getSuspendedChannel(resultChannel);
    }

    return resultChannel;''',
                '''    return resultChannel;''',
            ),
            (
                '''    if (uri.spec.startsWith("about:home")) {
      let cacheChannel = AboutHomeStartupCacheChild.maybeGetCachedPageChannel(
        uri,
        loadInfo
      );
      if (cacheChannel) {
        return cacheChannel;
      }
      pageURI = Services.io.newURI(this.defaultURL);
    } else {
      // The only other possibility is about:newtab.
      //
      // If about:newtab is being requested, then any subsequent request for
      // about:home should _never_ request the cache (which might be woefully
      // out of date compared to about:newtab), so we disqualify the cache if
      // it still happens to be around.
      AboutHomeStartupCacheChild.disqualifyCache();

      if (lazy.BUILTIN_NEWTAB_ENABLED) {
        pageURI = Services.io.newURI(this.defaultURL);
      } else {
        pageURI = this.getChromeURI(uri);
      }
    }''',
                '''    pageURI = Services.io.newURI(this.defaultURL);''',
            ),
        ],
    )

    # 5. browser/components/customizableui/CustomizableUI.sys.mjs & SidebarManager.sys.mjs & sidebar-main.mjs
    patch_file(
        os.path.join("browser", "components", "customizableui", "CustomizableUI.sys.mjs"),
        [
            (
                (
                    '''    let navbarPlacements = [
      lazy.sidebarRevampEnabled ? "sidebar-button" : null,
      "back-button",
      "forward-button",
      "stop-reload-button",
      Services.policies.isAllowed("removeHomeButtonByDefault")
        ? null
        : "home-button",
      "spring",
      "vertical-spacer",
      "urlbar-container",
      "spring",
      "downloads-button",
      "atom-shield-button",
      "atom-layout-button",
      "atom-settings-button",
      AppConstants.MOZ_DEV_EDITION ? "developer-button" : null,
      lazy.resetPBMToolbarButtonEnabled ? "reset-pbm-toolbar-button" : null,
    ].filter(name => name);''',
                    '''    let navbarPlacements = [
      "back-button",
      "forward-button",
      "stop-reload-button",
      Services.policies.isAllowed("removeHomeButtonByDefault")
        ? null
        : "home-button",
      "spring",
      "urlbar-container",
      "spring",
      "downloads-button",
      "atom-vpn-button",
      "atom-shield-button",
      "atom-layout-button",
      "atom-extensions-button",
      "atom-settings-button",
    ].filter(name => name);''',
                ),
                '''    let navbarPlacements = [
      "back-button",
      "forward-button",
      "stop-reload-button",
      Services.policies.isAllowed("removeHomeButtonByDefault")
        ? null
        : "home-button",
      "spring",
      "urlbar-container",
      "spring",
      "atom-shield-button",
      "atom-vpn-button",
      "downloads-button",
      "atom-layout-button",
      "atom-extensions-button",
      "atom-settings-button",
    ].filter(name => name);''',
            ),
            (
                '''        defaultPlacements: [
          "tabbrowser-tabs",
          "new-tab-button",
          "alltabs-button",
        ],''',
                '''        defaultPlacements: [
          "tabbrowser-tabs",
          "new-tab-button",
        ],''',
            ),
        ],
    )
    patch_file(
        os.path.join("browser", "components", "sidebar", "SidebarManager.sys.mjs"),
        [
            (
                'const DEFAULT_LAUNCHER_TOOLS = "aichat,syncedtabs,history,bookmarks,opentabs";\n',
                'const DEFAULT_LAUNCHER_TOOLS = "";\n',
            ),
        ],
    )
    patch_file(
        os.path.join("browser", "components", "sidebar", "sidebar-main.mjs"),
        [
            (
                '''  setCustomize() {
    const view = "viewCustomizeSidebar";
    const customizeSidebar = window.SidebarController.sidebars.get(view);
    this.bottomActions = [
      {
        l10nId: customizeSidebar.revampL10nId,
        iconUrl: customizeSidebar.iconUrl,
        view,
      },
    ];
  }''',
                '''  setCustomize() {
    this.bottomActions = [];
  }''',
            ),
        ],
    )

    # 6. Route Settings / Add-ons / Downloads & Clean AppMenu + About Dialog
    patch_file(
        os.path.join("browser", "base", "content", "utilityOverlay.js"),
        [
            (
                '''  let preferencesURLSuffix =
    (params ? "?" + params : "") +
    (friendlyCategoryName ? "#" + friendlyCategoryName : "");''',
                '''  if (!extraArgs?.advanced) {
    let sectionMap = {
      general: "general",
      home: "appearance",
      search: "search",
      privacy: "privacy",
      sync: "general",
      containers: "privacy",
      experimental: "advanced",
    };
    let atomHash = sectionMap[friendlyCategoryName] || friendlyCategoryName || "";
    let atomUrl = "about:atom-settings" + (atomHash ? "#" + atomHash : "");
    if (win) {
      win.switchToTabHavingURI(atomUrl, true, {
        ignoreFragment: atomHash ? "whenComparingAndReplace" : "whenComparing",
        triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
      });
      return;
    }
  }
  let preferencesURLSuffix =
    (params ? "?" + params : "") +
    (friendlyCategoryName ? "#" + friendlyCategoryName : "");''',
            ),
        ],
    )

    patch_file(
        os.path.join("browser", "base", "content", "browser-addons.js"),
        [
            (
                '''      if (selectTabByViewId) {
        const target = isBlankPageURL(gBrowser.currentURI.spec)
          ? "current"
          : "tab";
        openTrustedLinkIn("about:addons", target);
      } else {
        // This must be a new load, else the ping/pong would have
        // found the window above.
        switchToTabHavingURI("about:addons", true);
      }''',
                '''      if (!aView) {
        switchToTabHavingURI("about:atom-extensions", true);
        resolve(null);
        return;
      }
      if (selectTabByViewId) {
        const target = isBlankPageURL(gBrowser.currentURI.spec)
          ? "current"
          : "tab";
        openTrustedLinkIn("about:addons", target);
      } else {
        switchToTabHavingURI("about:addons", true);
      }''',
            ),
        ],
    )

    patch_file(
        os.path.join("browser", "base", "content", "browser-commands.js"),
        [
            (
                '''  downloadsUI() {
    if (PrivateBrowsingUtils.isWindowPrivate(window)) {
      openTrustedLinkIn("about:downloads", "tab");
    } else {
      PlacesCommandHook.showPlacesOrganizer("Downloads");
    }
  },''',
                '''  downloadsUI() {
    switchToTabHavingURI("about:atom-downloads", true);
  },''',
            ),
        ],
    )

    patch_file(
        os.path.join("browser", "base", "content", "appmenu-viewcache.inc.xhtml"),
        [
            (
                '''      <toolbarbutton id="appMenu-new-ai-window-button"
                     class="subviewbutton"
                     command="Tools:AIWindow"
                     aria-describedby="appMenu-new-ai-window-badge">
        <label class="toolbarbutton-text" crop="end"
               data-l10n-id="appmenuitem-new-ai-window"/>
        <html:moz-badge id="appMenu-new-ai-window-badge"
                        type="beta"/>
      </toolbarbutton>
      <toolbarbutton id="appMenu-new-classic-window-button"
                     class="subviewbutton"
                     data-l10n-id="appmenuitem-new-classic-window"
                     command="Tools:ClassicWindow"/>''',
                '''      <toolbarbutton id="appMenu-new-ai-window-button" hidden="true"/>
      <toolbarbutton id="appMenu-new-classic-window-button" hidden="true"/>''',
            ),
            (
                '''      <toolbarbutton id="appMenu-chats-history-button"
                     class="subviewbutton"
                     data-l10n-id="menu-history-chats"
                     command="Tools:ChatsHistory"/>''',
                '''      <toolbarbutton id="appMenu-chats-history-button" hidden="true"/>''',
            ),
            (
                '''      <toolbarbutton id="appMenu-settings-button"
                     class="subviewbutton"
                     data-l10n-id="appmenuitem-settings"
#ifdef XP_MACOSX
                     key="key_preferencesCmdMac"
#endif
                     />''',
                '''      <toolbarbutton id="appMenu-atom-privacy-button"
                     class="subviewbutton"
                     label="Privacy Dashboard"/>
      <toolbarbutton id="appMenu-atom-layout-button"
                     class="subviewbutton"
                     label="Toggle Vertical Tabs"/>
      <toolbarbutton id="appMenu-settings-button"
                     class="subviewbutton"
                     data-l10n-id="appmenuitem-settings"
#ifdef XP_MACOSX
                     key="key_preferencesCmdMac"
#endif
                     />''',
            ),
            (
                '''      <toolbarbutton id="appMenu-report-broken-site-button"
                     class="subviewbutton subviewbutton-nav"
                     data-l10n-id="appmenuitem-report-broken-site"
                     closemenu="none"
                     disabled="true"
                     command="cmd_reportBrokenSite"/>''',
                '''      <toolbarbutton id="appMenu-report-broken-site-button" hidden="true"/>''',
            ),
        ],
    )

    patch_file(
        os.path.join("browser", "components", "customizableui", "content", "panelUI.js"),
        [
            (
                '''      case "appMenu-settings-button":
        openPreferences();
        break;''',
                '''      case "appMenu-atom-privacy-button":
        switchToTabHavingURI("about:atom-privacy", true);
        break;
      case "appMenu-atom-layout-button":
        Services.prefs.setBoolPref(
          "sidebar.verticalTabs",
          !Services.prefs.getBoolPref("sidebar.verticalTabs", false)
        );
        break;
      case "appMenu-settings-button":
        switchToTabHavingURI("about:atom-settings", true);
        break;''',
            ),
        ],
    )

    patch_file(
        os.path.join("browser", "base", "content", "aboutDialog.xhtml"),
        [
            (
                '''              <description class="text-blurb">
                <label id="aboutDialogHelpLink" is="text-link" data-l10n-id="aboutdialog-help-user"/>
                <label id="submit-feedback" is="text-link" data-l10n-id="aboutdialog-submit-feedback"/>
              </description>''',
                '''              <description class="text-blurb">
                <label id="aboutDialogSettingsLink" is="text-link" value="Open ATOM Settings"/>
              </description>''',
            ),
            (
                '''          <description class="text-blurb" id="communityDesc" data-l10n-id="community-2">
            <label is="text-link" href="https://www.mozilla.org/?utm_source=firefox-browser&#38;utm_medium=firefox-desktop&#38;utm_campaign=about-dialog" data-l10n-name="community-mozillaLink"/>
            <label is="text-link" useoriginprincipal="true" href="about:credits" data-l10n-name="community-creditsLink"/>
          </description>
          <description class="text-blurb" id="contributeDesc" data-l10n-id="helpus">
            <label is="text-link" href="https://foundation.mozilla.org/?form=firefox-about" data-l10n-name="helpus-donateLink"/>
            <label is="text-link" href="https://www.mozilla.org/contribute/?utm_source=firefox-browser&#38;utm_medium=firefox-desktop&#38;utm_campaign=about-dialog" data-l10n-name="helpus-getInvolvedLink"/>
          </description>''',
                '''          <description class="text-blurb" id="communityDesc">
            Independent privacy-first desktop browser powered by the genuine Mozilla Gecko engine.
            <label is="text-link" useoriginprincipal="true" href="about:credits" value="Contributors"/>
          </description>''',
            ),
            (
                '''      <hbox pack="center">
        <label is="text-link" class="bottom-link" useoriginprincipal="true" href="about:license" data-l10n-id="bottomLinks-license"/>
        <label is="text-link" class="bottom-link" href="https://www.mozilla.org/about/legal/terms/firefox/" data-l10n-id="bottom-links-terms"/>
        <label is="text-link" class="bottom-link" href="https://www.mozilla.org/privacy/firefox/?utm_source=firefox-browser&#38;utm_medium=firefox-desktop&#38;utm_campaign=about-dialog" data-l10n-id="bottom-links-privacy"/>
      </hbox>''',
                '''      <hbox pack="center">
        <label is="text-link" class="bottom-link" useoriginprincipal="true" href="about:license" data-l10n-id="bottomLinks-license"/>
      </hbox>''',
            ),
        ],
    )
    patch_file(
        os.path.join("browser", "base", "content", "aboutDialog.js"),
        [
            (
                '''    document
      .getElementById("aboutDialogHelpLink")
      .addEventListener("click", () => {
        openHelpLink("firefox-help");
      });
    document
      .getElementById("submit-feedback")
      .addEventListener("click", openFeedbackPage);''',
                '''    document
      .getElementById("aboutDialogSettingsLink")
      ?.addEventListener("click", () => {
        let win = Services.wm.getMostRecentWindow("navigator:browser");
        win?.switchToTabHavingURI?.("about:atom-settings#about", true);
        window.close();
      });
    document
      .getElementById("aboutDialogHelpLink")
      ?.addEventListener("click", () => {
        openHelpLink("firefox-help");
      });
    document
      .getElementById("submit-feedback")
      ?.addEventListener("click", openFeedbackPage);''',
            ),
        ],
    )

    # 7. browser/themes/windows/jar.mn & browser/base/content/browser.xhtml
    patch_file(
        os.path.join("browser", "themes", "windows", "jar.mn"),
        [
            (
                "  skin/classic/browser/browser.css\n",
                "  skin/classic/browser/browser.css\n  skin/classic/browser/atom-browser.css\n",
            ),
        ],
    )
    patch_file(
        os.path.join("browser", "base", "content", "browser.xhtml"),
        [
            (
                '    href="chrome://global/content/resistfingerprinting/letterboxing.css"\n  />\n',
                '    href="chrome://global/content/resistfingerprinting/letterboxing.css"\n  />\n'
                '  <link rel="stylesheet" href="chrome://browser/skin/atom-browser.css" />\n',
            ),
        ],
    )

    # 8. Register ATOM AppID in BrowserComponents.manifest, DownloadIntegration, ReaderMode & remote AppInfo
    patch_file(
        os.path.join("browser", "components", "BrowserComponents.manifest"),
        [
            (
                "category app-startup nsBrowserGlue @mozilla.org/browser/browserglue;1 application={ec8030f7-c20a-464f-9b0e-13a3a9e97384} application={aa3c5121-dab2-40e2-81ca-7ea25febc110}\n",
                "category app-startup nsBrowserGlue @mozilla.org/browser/browserglue;1 application={ec8030f7-c20a-464f-9b0e-13a3a9e97384} application={aa3c5121-dab2-40e2-81ca-7ea25febc110} application={a703b405-7f8a-4e2c-9a51-4e7f881a7001}\n",
            ),
        ],
    )
    patch_file(
        os.path.join("toolkit", "components", "downloads", "DownloadIntegration.sys.mjs"),
        [
            (
                "    return Services.appinfo.ID == FIREFOX_ID;\n",
                '    return (\n'
                '      Services.appinfo.ID == FIREFOX_ID ||\n'
                '      Services.appinfo.ID == "{a703b405-7f8a-4e2c-9a51-4e7f881a7001}"\n'
                '    );\n',
            ),
        ],
    )
    patch_file(
        os.path.join("toolkit", "components", "reader", "ReaderMode.sys.mjs"),
        [
            (
                '  Services.appinfo.ID == "{ec8030f7-c20a-464f-9b0e-13a3a9e97384}";\n',
                '  Services.appinfo.ID == "{ec8030f7-c20a-464f-9b0e-13a3a9e97384}" ||\n'
                '  Services.appinfo.ID == "{a703b405-7f8a-4e2c-9a51-4e7f881a7001}";\n',
            ),
        ],
    )
    patch_file(
        os.path.join("remote", "shared", "AppInfo.sys.mjs"),
        [
            (
                'ChromeUtils.defineLazyGetter(AppInfo, "isFirefox", () => {\n  return Services.appinfo.ID == ID_FIREFOX;\n});\n',
                'ChromeUtils.defineLazyGetter(AppInfo, "isFirefox", () => {\n  return (\n    Services.appinfo.ID == ID_FIREFOX ||\n    Services.appinfo.ID == "{a703b405-7f8a-4e2c-9a51-4e7f881a7001}"\n  );\n});\n',
            ),
        ],
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--full", action="store_true", help="Apply Stage 2-4 ATOM native modules")
    args = parser.parse_args()

    if not os.path.isdir(FF_SRC):
        raise SystemExit(f"Firefox source tree not found at {FF_SRC}")

    apply_stage1_branding()
    if args.full:
        apply_full_atom_modules()


if __name__ == "__main__":
    main()
