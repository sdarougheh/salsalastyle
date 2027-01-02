// Capture a campaign / postcard referral from the URL and remember it, so it
// can be attached to a later registration (internal attribution). Google
// Analytics captures the utm_* params on its own; this is only for our own
// records + a convenience GA event.
(function () {
  "use strict";

  function param(name) {
    var m = new RegExp("[?&]" + name + "=([^&]*)").exec(window.location.search);
    return m ? decodeURIComponent(m[1].replace(/\+/g, " ")) : null;
  }

  function readStore() {
    try { return localStorage.getItem("sls_ref"); } catch (e) { return null; }
  }
  function writeStore(v) {
    try { localStorage.setItem("sls_ref", v); } catch (e) {}
    // Cookie fallback (90 days) in case localStorage is unavailable.
    try {
      var d = new Date(); d.setTime(d.getTime() + 90 * 864e5);
      document.cookie = "sls_ref=" + encodeURIComponent(v) + ";expires=" + d.toUTCString() + ";path=/;SameSite=Lax";
    } catch (e) {}
  }

  // A card id can arrive as utm_source (preferred) or a short ?c= param.
  var source = param("c") || param("utm_source");
  // Google Ads adds its own click id to the link instead of utm tags. Record
  // only that the visit came from an ad ("google-ads"), never the id itself.
  if (!source && (param("gclid") || param("gbraid") || param("wbraid"))) source = "google-ads";
  var medium = param("utm_medium");
  var campaign = param("utm_campaign");

  // What to attribute this visit to:
  //  - a specific card id (utm_source / ?c=) always wins, latest scan first;
  //  - if only utm_medium survives (some QR apps and in-app browsers strip
  //    utm_source before we ever see it), fall back to the medium (e.g. "qr")
  //    so the visit is still tied to the print campaign — but never let that
  //    generic fallback clobber a specific card id we already captured.
  var incoming = source || (medium && !readStore() ? medium : null);
  // Keep which campaign it was: "meta:beginners_jan2027", not just "meta".
  if (incoming && campaign) {
    var name = campaign.replace(/[^\w.-]+/g, "_").slice(0, 60);
    if (name) incoming += ":" + name;
  }
  // Unpaid Google visits (search results, Maps, the Business Profile) carry no
  // tag, only the referring address. Like the medium fallback, this never
  // replaces a source we already know. Gmail, Calendar etc. don't count.
  if (!incoming && !readStore() &&
      /^(https?:\/\/((www|maps)\.)?google\.[a-z]{2,3}(\.[a-z]{2})?(\/|$)|android-app:\/\/com\.google\.android\.googlequicksearchbox)/i.test(document.referrer || "")) {
    incoming = "google-search";
  }
  // Facebook and Instagram visits without a tag: ordinary posts, groups, events
  // and messages (our ads and the Instagram profile link carry utm tags). Known
  // by the referring address or, as the apps often hide that, by the app's own
  // browser or the fbclid Meta adds to links. Only the platform is recorded,
  // never the fbclid. Never replaces a source we already know.
  if (!incoming && !readStore()) {
    var from = document.referrer || "";
    var agent = navigator.userAgent || "";
    if (/^(https?:\/\/([a-z0-9-]+\.)*instagram\.com(\/|$)|android-app:\/\/com\.instagram\.)/i.test(from)) incoming = "instagram";
    else if (/^(https?:\/\/([a-z0-9-]+\.)*(facebook\.com|messenger\.com|fb\.com|fb\.me)(\/|$)|android-app:\/\/com\.facebook\.)/i.test(from)) incoming = "facebook";
    else if (/\bInstagram\b/.test(agent)) incoming = "instagram";
    else if (/\bFB(AN|AV|_IAB)\b/.test(agent) || param("fbclid")) incoming = "facebook";
  }

  if (incoming) {
    writeStore(incoming);                 // latest specific scan wins
    try {
      if (window.gtag) window.gtag("event", "referral_visit", {
        ref: incoming,
        medium: medium || "",
        campaign: campaign || ""
      });
    } catch (e) {}
  }

  // Exposed for the registration form to include in its submission.
  window.SLSReferral = readStore() || "";

  // Refer a friend: a student's personal link carries ?invite=CODE. Kept for
  // 90 days so the friend can sign up later; the registration form fills its
  // "Invited by a friend?" field from it.
  var invite = param("invite");
  if (invite && /^[A-Za-z2-9]{6}$/.test(invite)) {
    try { localStorage.setItem("sls_invite", JSON.stringify({ code: invite.toUpperCase(), at: Date.now() })); } catch (e) {}
  }
  window.SLSInvite = (function () {
    try {
      var v = JSON.parse(localStorage.getItem("sls_invite") || "null");
      return v && Date.now() - v.at < 90 * 864e5 ? v.code : "";
    } catch (e) { return ""; }
  })();

  // Offers: a personal link (?offer=TOKEN, 8 characters) for a chosen group,
  // e.g. this season's Improver students retaking Beginners at half price.
  // Kept for 30 days so the person can come back to the form; the Beginners
  // form shows the offer and sends the token. The server decides if it applies.
  var offer = param("offer");
  if (offer && /^[A-Za-z2-9]{8}$/.test(offer)) {
    try { localStorage.setItem("sls_offer", JSON.stringify({ token: offer.toUpperCase(), at: Date.now() })); } catch (e) {}
  }
  window.SLSOffer = (function () {
    try {
      var v = JSON.parse(localStorage.getItem("sls_offer") || "null");
      return v && Date.now() - v.at < 30 * 864e5 ? v.token : "";
    } catch (e) { return ""; }
  })();
})();
