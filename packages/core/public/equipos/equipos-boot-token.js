/* global location, localStorage, document -- classic browser script, runs before the app. */
// Saves a ?t= program token from the link before the app loads. A file, not an inline
// <script>, so the page's CSP can drop 'unsafe-inline' from script-src.
(function () {
  try {
    var m = /[?&]t=([^&]+)/.exec(location.search);
    if (!m) return;
    var t = decodeURIComponent(m[1]);
    localStorage.setItem('rpc-equipos-token', t);
    var secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie =
      'rpc-equipos-token=' + encodeURIComponent(t) +
      '; path=/; max-age=31536000; SameSite=Lax' + secure;
  } catch {
    // Storage blocked (private mode): the app still reads the link itself.
  }
})();
