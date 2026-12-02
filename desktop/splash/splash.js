// The shell's only local page: paint at once, check that Vault is reachable,
// then hand the window over to the site. No framework, no build step.
//
// The site also sends the window back here when a page it loads is a server
// error Vault didn't render (Cloudflare's 502 while the server is down; see
// desktop_marker.js), with `?return=<path>` so it comes back to the same page.
(function () {
  "use strict";

  var HEALTH_TIMEOUT_MS = 6000;
  var RETRY_EVERY_MS = 10000;
  var root = document.querySelector(".splash");
  var target = null;
  var retryTimer = null;

  // Only a same-site path ("/docs/…"), never another origin ("//evil", "https:").
  var returnPath = (function () {
    var value = new URLSearchParams(location.search).get("return");
    return value && value.charAt(0) === "/" && value.charAt(1) !== "/" && value.charAt(1) !== "\\"
      ? value
      : "/workspace";
  })();

  function setState(state) {
    root.dataset.state = state;
  }

  // A page that errors while Vault itself is healthy would bounce between the
  // site and this splash forever. After a bounce (`?return=`), the splash opens
  // the site by itself at most once per 30 seconds; Retry always opens it.
  var bounced = new URLSearchParams(location.search).has("return");
  var BOUNCE_KEY = "vault:splash-returned";
  var BOUNCE_WINDOW_MS = 30000;

  function mayOpen(force) {
    if (!bounced) return true;
    var last = 0;
    try {
      last = Number(sessionStorage.getItem(BOUNCE_KEY)) || 0;
    } catch (error) {
      last = 0;
    }
    if (!force && Date.now() - last < BOUNCE_WINDOW_MS) return false;
    try {
      sessionStorage.setItem(BOUNCE_KEY, String(Date.now()));
    } catch (error) {
      // Without storage the guard is off; the retry delay still spaces it out.
    }
    return true;
  }

  function openVault() {
    if (!target) return;
    // replace(): the splash never stays in the webview's history.
    location.replace(target + returnPath);
  }

  // The server must answer the health check with a success status. Cloudflare's
  // own error page (the server or tunnel is down) is not Vault answering, and
  // the health route lets this page read its status (CORS for the splash's
  // origin), so anything but `ok` counts as unreachable.
  function isReachable() {
    var controller = new AbortController();
    var timer = setTimeout(function () {
      controller.abort();
    }, HEALTH_TIMEOUT_MS);
    return fetch(target + "/api/health", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(
        function (response) {
          return response.ok;
        },
        function () {
          return false;
        },
      )
      .finally(function () {
        clearTimeout(timer);
      });
  }

  function check(force) {
    clearTimeout(retryTimer);
    if (!target) {
      location.reload();
      return;
    }
    if (root.dataset.state !== "offline") setState("opening");
    isReachable().then(function (ok) {
      if (ok && mayOpen(force === true)) {
        openVault();
        return;
      }
      var first = root.dataset.state !== "offline";
      setState("offline");
      if (first) document.getElementById("retry").focus();
      // Keep trying quietly: the server is often just restarting.
      retryTimer = setTimeout(check, RETRY_EVERY_MS);
    });
  }

  document.getElementById("retry").addEventListener("click", function () {
    check(true);
  });
  document.getElementById("open-cached").addEventListener("click", function () {
    // The site's service worker serves whatever it has cached.
    openVault();
  });

  // Title bar: the same window commands and `window-state` event the site uses.
  var tauri = window.__TAURI__;
  var maximizeButton = document.getElementById("caption-maximize");

  function onCaption(id, command) {
    document.getElementById(id).addEventListener("click", function () {
      tauri.core.invoke(command);
    });
  }
  onCaption("caption-minimize", "window_minimize");
  onCaption("caption-maximize", "window_toggle_maximize");
  onCaption("caption-close", "window_close");

  function showWindowState(state) {
    // E923 = restore, E922 = maximize (Segoe Fluent Icons).
    maximizeButton.textContent = state.maximized ? String.fromCharCode(0xe923) : String.fromCharCode(0xe922);
    maximizeButton.setAttribute("aria-label", state.maximized ? "Restore" : "Maximize");
    document.documentElement.dataset.windowFocused = String(state.focused);
  }
  tauri.core.invoke("window_state").then(showWindowState);
  tauri.event.listen("window-state", function (event) {
    showWindowState(event.payload);
  });

  // Hovering maximize opens the Windows 11 snap-layout flyout, as on a native button.
  var snapTimer = null;
  maximizeButton.addEventListener("pointerenter", function () {
    snapTimer = setTimeout(function () {
      tauri.core.invoke("window_snap_layouts");
    }, 500);
  });
  maximizeButton.addEventListener("pointerleave", function () {
    clearTimeout(snapTimer);
  });
  maximizeButton.addEventListener("pointerdown", function () {
    clearTimeout(snapTimer);
  });

  tauri.core.invoke("app_info").then(
    function (info) {
      target = info.targetUrl;
      check();
    },
    function (err) {
      // Cannot happen unless the capability grant is broken; leave a clue.
      console.error("app_info failed", err);
      setState("offline");
    },
  );
})();
