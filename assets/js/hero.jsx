// Hero — content comes from _data/copy.yml via window.COPY

function HeroFullbleed() {
  const c = (window.COPY && window.COPY.hero) || {};
  const photo = c.photo ? "/" + c.photo.replace(/^\//, "") : "/assets/images/photo-class-1.png";
  return (
    <header className="hero hero-fullbleed" id="top">
      <div className="hero-photo">
        <img src={photo} alt="Salsa class at Inflow Studio" />
        <div className="hero-photo-veil" />
      </div>
      <Nav />
      <div className="hero-fullbleed-body">
        <h1 className="hero-title">
          <span className="hero-title-line" dangerouslySetInnerHTML={{ __html: c.title_line_1 || "" }} />
          <span className="hero-title-line hero-title-accent" dangerouslySetInnerHTML={{ __html: c.title_line_2 || "" }} />
        </h1>
        <p className="hero-lede" dangerouslySetInnerHTML={{ __html: c.lede || "" }} />
        <div className="hero-cta-row">
          <Button href={(c.cta_primary   || {}).href} variant="primary">
            {(c.cta_primary   || {}).label}
          </Button>
          {c.cta_secondary && (
            <Button href={c.cta_secondary.href} variant="ghost-light">
              {c.cta_secondary.label}
            </Button>
          )}
          {/* The nav's Events link is hidden below 900px, so mobile has no way
              to reach the events section from the hero. Surface it as a
              full-width second row here; desktop keeps using the nav. */}
          <Button href="/#events" variant="ghost-light" className="hero-cta-events">
            Events
          </Button>
        </div>
      </div>
    </header>
  );
}

// Dedicated landing hero for /beginner — same full-bleed look + nav + footer.
function BeginnerLanding() {
  const photo = "/assets/images/photo-class-1.png";
  const location = ((window.COPY || {}).location || {}).address || "";
  const single = (window.PRICING || []).filter(function (p) { return /single/i.test(p.pkg); })[0];
  const labels = window.PRICE_LABELS || {};
  const priceText = single
    ? (single.student + " " + (labels.student || "under 30").toLowerCase() + " · " +
       single.regular + " " + (labels.regular || "30+") + (labels.regular_note ? " (" + labels.regular_note + ")" : ""))
    : "";

  const instagram =
    (((window.COPY || {}).footer || {}).social || {}).instagram ||
    "https://instagram.com/salsalastyle";
  // Direct-message deep link derived from the profile handle (ig.me/m/<handle>).
  const igHandle = instagram.replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/\/.*$/, "");
  const instagramDM = igHandle ? ("https://ig.me/m/" + igHandle) : instagram;

  // The dates line, derived rather than typed. `weeks` counts every occurrence
  // including the breaks, so what is taught is what is left once the exdates
  // come out - the same arithmetic _config.yml documents. One fewer sentence
  // to remember to rewrite in November.
  const season = window.SEASON || {};
  const exdates = season.exdates || [];
  const taught = (season.weeks || 0) - exdates.length;
  const prettyDate = function (iso) {
    const d = new Date(iso + "T00:00:00");
    return isNaN(d.getTime())
      ? iso
      : d.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  };
  // The beginners class is on Thursdays, which can be a day after the season's
  // first class day (a Wednesday), so start from the first Thursday on or after it.
  const firstThursday = function (iso) {
    const d = new Date(iso + "T00:00:00");
    if (isNaN(d.getTime())) return iso;
    d.setDate(d.getDate() + ((4 - d.getDay() + 7) % 7));
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  };
  const datesText = [
    taught && season.first_class
      ? taught + " weeks from " + prettyDate(firstThursday(season.first_class))
      : season.dates,
    exdates.length ? "no class on " + exdates.map(prettyDate).join(" and ") : null,
  ].filter(Boolean).join(" — ");

  // Bring-a-friend discount — Beginners class only, so it is offered here and
  // nowhere else. Config lives in _config.yml (friend_discount).
  const fd = window.FRIEND_DISCOUNT || {};
  const friendOn = !!(fd.enabled && fd.base && fd.percent);
  // The discount comes off each person's own price, which depends on age
  // (30+ prices include VAT), so there are two per-person figures.
  const friendEach = friendOn ? Math.round((fd.base * (100 - fd.percent)) / 100) : 0;
  const friendEachYoung = friendOn ? Math.round(((fd.base_young || fd.base) * (100 - fd.percent)) / 100) : 0;

  return (
    <div className="app">
      <header className="hero hero-fullbleed hero-beginner" id="top">
        <div className="hero-photo">
          <img src={photo} alt="Salsa class in Copenhagen" />
          <div className="hero-photo-veil" />
        </div>
        <Nav />
        <div className="hero-fullbleed-body">
          <h1 className="hero-title">
            <span className="hero-title-line">Salsa for</span>
            <span className="hero-title-line hero-title-accent">beginners</span>
          </h1>
          <p className="hero-lede">
            Our Beginners class is built for absolute first-timers.{" "}
            <strong>No experience needed. No partner needed.</strong>{" "}
            Come as you are and start dancing with us!
          </p>

          <ul className="hero-facts">
            <li>
              <span className="hero-facts-label">When</span>
              <span>Thursdays, 19:00–20:00</span>
            </li>
            <li>
              <span className="hero-facts-label">Where</span>
              <span>{location}</span>
            </li>
            <li>
              <span className="hero-facts-label">Dates</span>
              <span>{datesText}</span>
            </li>
            <li>
              <span className="hero-facts-label">Price</span>
              <span>{priceText}</span>
            </li>
            {friendOn && (
              <li>
                <span className="hero-facts-label">With a friend</span>
                <span>
                  {friendEachYoung} DKK each under 30 · {friendEach} DKK each 30+ — {fd.percent}% off when two of you sign up together
                </span>
              </li>
            )}
          </ul>

          <div className="hero-cta-row">
            {friendOn && (
              <Button href="/registration_friend" variant="ghost-light">
                Sign up with a friend — {fd.percent}% off
              </Button>
            )}
            <Button href={instagram} variant="ghost-light" target="_blank" arrow={false}>
              <svg className="btn-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Instagram">
                <rect x="3" y="3" width="18" height="18" rx="5" />
                <circle cx="12" cy="12" r="4" />
                <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
              </svg>
              Impressions from previous classes
            </Button>
            <Button href={instagramDM} variant="ghost-light" target="_blank" arrow={false}>
              <svg className="btn-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Message">
                <path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 21l2.1-5.7A8.4 8.4 0 1 1 21 11.5z" />
              </svg>
              Message us
            </Button>
          </div>
        </div>
      </header>

      {friendOn && (
        <section className="beginner-friend" id="bring-a-friend">
          <div className="beginner-friend-inner">
            <div className="beginner-friend-badge">−{fd.percent}%</div>
            <div className="beginner-friend-body">
              <h2 className="beginner-friend-title">Bring a friend, both save {fd.percent}%</h2>
              <p>
                Sign up together and you each pay {fd.percent}% less:{" "}
                <strong>{friendEachYoung} DKK</strong> instead of {fd.base_young} if you are under 30,{" "}
                <strong>{friendEach} DKK</strong> instead of {fd.base} if you are 30+. Beginners class only.
              </p>
              <div className="hero-cta-row">
                <Button href="/registration_friend" variant="primary">
                  Sign up with a friend
                </Button>
              </div>
            </div>
          </div>
        </section>
      )}

      <section className="beginner-faq" id="faq">
        <div className="beginner-faq-inner">
          <h2 className="beginner-faq-title">Good to know</h2>
          {(window.FAQ || []).filter(function (item) { return !item.hide_on_beginner; }).map(function (item, i) {
            return (
              <details className="beginner-faq-item" key={i}>
                <summary>{item.q}</summary>
                <p>{item.a}</p>
              </details>
            );
          })}
          <p className="beginner-faq-more">
            Any other questions? <a href="https://ig.me/m/salsalastyle" target="_blank" rel="noreferrer">Message us on Instagram</a> — we're happy to help.
          </p>
        </div>
      </section>

      <Footer />
    </div>
  );
}

Object.assign(window, { HeroFullbleed, BeginnerLanding });
