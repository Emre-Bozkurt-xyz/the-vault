// The shell's only local page: paint at once, check that Vault is reachable,
// then hand the window over to the site. No framework, no build step.
(function () {
  "use strict";

  var HEALTH_TIMEOUT_MS = 6000;
  var root = document.querySelector(".splash");
  var target = null;

  function setState(state) {
    root.dataset.state = state;
  }

  function openVault() {
    if (!target) return;
    // replace(): the splash never stays in the webview's history.
    location.replace(target + "/workspace");
  }

  // An opaque (no-cors) response is enough: it proves the server answered.
  // Only a network failure or the timeout counts as unreachable.
  function isReachable() {
    var controller = new AbortController();
    var timer = setTimeout(function () {
      controller.abort();
    }, HEALTH_TIMEOUT_MS);
    return fetch(target + "/api/health", {
      mode: "no-cors",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(
        function () {
          return true;
        },
        function () {
          return false;
        },
      )
      .finally(function () {
        clearTimeout(timer);
      });
  }

  function check() {
    if (!target) {
      location.reload();
      return;
    }
    setState("opening");
    isReachable().then(function (ok) {
      if (ok) {
        openVault();
      } else {
        setState("offline");
        document.getElementById("retry").focus();
      }
    });
  }

  document.getElementById("retry").addEventListener("click", check);
  document.getElementById("open-cached").addEventListener("click", function () {
    // The site's service worker serves whatever it has cached.
    openVault();
  });

  window.__TAURI__.core.invoke("app_info").then(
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
