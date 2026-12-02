// Document-start script for every page in the main webview (plan D9): marks
// <html data-desktop="<version>"> before page scripts run, so the site's CSS
// can switch to desktop chrome with no flash.
//
// The mark must also survive the page: when Next raises not-found after
// streaming has started, React re-renders <html> and drops attributes it did
// not render, which would take the desktop title bar (the only way to drag or
// close the window) with it. So the attribute is watched and put back, and a
// replaced <html> element is marked again.
(function () {
  var version = "__VAULT_DESKTOP_VERSION__";
  var ATTR = "data-desktop";
  var watched = null;

  // Writes only when the value differs: an attribute write queues a mutation
  // record even for an identical value, so this check is what stops a loop.
  function apply(root) {
    if (root.getAttribute(ATTR) !== version) root.setAttribute(ATTR, version);
  }

  function mark() {
    var root = document.documentElement;
    if (!root) return;
    apply(root);
    if (watched === root) return;
    watched = root;
    new MutationObserver(function () {
      apply(root);
    }).observe(root, { attributes: true, attributeFilter: [ATTR] });
  }

  mark();
  // This early, <html> may not exist yet; and React may replace it later.
  // Only direct children of the document are observed, so this stays cheap.
  new MutationObserver(mark).observe(document, { childList: true });
})();
