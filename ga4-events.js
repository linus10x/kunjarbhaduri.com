/* kunjarbhaduri.com GA4 (G-DSEFFP2HEY).
   Settings live here so the pages need no new inline script. Google signals and ad
   personalization stay off. A same-site referrer is reduced to the origin.
   Key events mirrored from the page:
     contact form submit -> generate_lead
     booking link click (Calendly) -> book_click
     door link click to a business site -> door_click
   Only the event name, page path and campaign tags go to GA4, never anything typed.
   The page address sent to GA4 drops every query parameter except the utm tags. */
(function () {
  "use strict";
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  window.gtag = gtag;
  var q;
  try { q = new URLSearchParams(location.search); } catch (e) { q = new URLSearchParams(""); }
  var UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_content"];
  function tag(n) {
    var v = (q.get(n) || "").slice(0, 64);
    return v && /^[A-Za-z0-9._:+-]*$/.test(v) ? v : undefined;
  }
  // The page address sent to GA4 keeps only the path and well formed utm tags,
  // so the lead id on /?lead=<id> after a form submit never reaches Google.
  var clean = [];
  UTM.forEach(function (n) { var v = tag(n); if (v) clean.push(n + "=" + encodeURIComponent(v)); });
  var pageLocation = location.origin + location.pathname + (clean.length ? "?" + clean.join("&") : "");
  // Referrers are reduced to their origin, so no referring path or query reaches Google.
  var r = document.referrer || "";
  try { r = r ? new URL(r).origin + "/" : ""; } catch (e) { r = ""; }
  // Set before js and config: GA4 reads page_location and page_referrer from the set command.
  gtag("set", { page_location: pageLocation, page_referrer: r });
  gtag("js", new Date());
  gtag("config", "G-DSEFFP2HEY", { page_location: pageLocation, page_referrer: r,
    allow_google_signals: false, allow_ad_personalization_signals: false });
  function send(name, extra) {
    try {
      var p = { page_path: location.pathname, utm_source: tag("utm_source"), utm_medium: tag("utm_medium"),
        utm_campaign: tag("utm_campaign"), utm_content: tag("utm_content") };
      for (var k in (extra || {})) p[k] = extra[k];
      gtag("event", name, p);
    } catch (e) {}
  }
  document.addEventListener("submit", function (e) {
    var f = e.target;
    if (f && f.classList && f.classList.contains("lead-form")) send("generate_lead");
  }, true);
  document.addEventListener("click", function (e) {
    var n = e.target;
    while (n && n !== document && !(n.tagName === "A" && n.getAttribute("href"))) n = n.parentNode;
    if (!n || n === document) return;
    var h = n.getAttribute("href") || "";
    var ev = n.getAttribute("data-event") || "";
    if (h.indexOf("tel:") === 0) send("phone_click");
    else if (/^https:\/\/calendly\.com\//.test(h)) send("book_click");
    else if (ev.indexOf("door_") === 0) send("door_click", { door: ev.slice(5, 53) });
  }, true);
})();
