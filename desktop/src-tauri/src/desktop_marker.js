// Document-start script for every page in the main webview (plan D9): marks
// <html data-desktop="<version>"> before page scripts run, so the site's CSS
// can switch to desktop chrome with no flash.
(function () {
  var version = "__VAULT_DESKTOP_VERSION__";
  function mark() {
    var root = document.documentElement;
    if (!root) return false;
    root.dataset.desktop = version;
    return true;
  }
  if (mark()) return;
  // This early, <html> may not exist yet; catch the moment the parser inserts it.
  var observer = new MutationObserver(function () {
    if (mark()) observer.disconnect();
  });
  observer.observe(document, { childList: true });
})();
