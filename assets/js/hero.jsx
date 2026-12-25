// Hero — content comes from _data/copy.yml via window.COPY

function HeroFullbleed() {
  const c = (window.COPY && window.COPY.hero) || {};
  const photo = c.photo ? "/" + c.photo.replace(/^\//, "") : "/assets/images/photo-class-1.webp";
  return (
    <header className="hero hero-fullbleed" id="top">
      <div className="hero-photo">
        <img src={photo} alt="Salsa class at DWM Studios" />
        <div className="hero-photo-veil" />
      </div>
      <Nav />
      <div className="hero-fullbleed-body">
        <h1 className="hero-title">
          <span className="hero-title-line" dangerouslySetInnerHTML={{ __html: c.title_line_1 || "" }} />{" "}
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

// An ad can pick the headline /beginner shows with ?h=<key>, so the page says
// what the ad said. Unknown or missing keys get the default.
const BEGINNER_HEADLINES = {
  newyear: ["2027: the year", "you learn to dance"],
  friends: ["Salsa is better", "with friends"],
  winter:  ["Dark January?", "Go dancing."],
};

// Dedicated landing hero for /beginner — same full-bleed look + nav + footer.
function BeginnerLanding() {
  const photo = "/assets/images/photo-class-1.webp";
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
  // Over after fd.last_day. Everything about it carries data-last-day, so a page
  // built earlier drops it too (see scripts/prerender.js).
  const friendOn = !!(fd.enabled && fd.base && fd.percent && !(fd.last_day && localToday() > fd.last_day));
  // The discount comes off each person's own price, which depends on age
  // (30+ prices include VAT), so there are two per-person figures.
  const friendEach = friendOn ? Math.round((fd.base * (100 - fd.percent)) / 100) : 0;
  const friendEachYoung = friendOn ? Math.round(((fd.base_young || fd.base) * (100 - fd.percent)) / 100) : 0;

  // What one class costs: the course price spread over its weeks. Shown next
  // to the full price, because "100 DKK a class" is easier to say yes to.
  const perClass = function (amount) { return taught ? Math.round(amount / taught) : 0; };
  const classYoung = single ? perClass(parseInt(single.student, 10)) : 0;
  const class30 = single ? perClass(parseInt(single.regular, 10)) : 0;
  const perClassOn = classYoung > 0 && class30 > 0;

  const hKey = (new URLSearchParams(window.location.search).get("h") || "").toLowerCase();
  const headline = BEGINNER_HEADLINES[hKey] || ["Salsa for", "beginners"];

  const SIGNUP = "/registration_beginner";

  // The Christmas gift offer (see /gift) is only worth showing until the 24th.
  const giftOn = friendOn && new Date() < new Date("2026-12-25T00:00:00");

  // Phone: once the hero's own button has scrolled away, keep one within reach.
  const [stuck, setStuck] = React.useState(false);
  React.useEffect(function () {
    const onScroll = function () { setStuck(window.scrollY > 520); };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return function () { window.removeEventListener("scroll", onScroll); };
  }, []);

  const FIRST_CLASS = [
    { t: "Walk in as you are", d: "DWM Studios, 2nd floor. Comfortable clothes and clean sneakers are all you need." },
    { t: "Start on your own", d: "We begin with the rhythm and the basic step, everyone together. No partner yet, nobody watching." },
    { t: "Dance with everyone", d: "Then we pair up and rotate every few minutes, so you never need to bring a partner and you meet the whole class." },
    { t: "Go home dancing", d: "After one hour you can dance the basic step to music with a partner. Next week builds on it." },
  ];
  const LEARN = [
    { t: "Rhythm and the basic step", d: "Hearing the beat and moving to it. This is the part everyone worries about, and the part we spend the most time on." },
    { t: "Leading and following", d: "How two people who have never met can dance together without talking: the connection that makes salsa a partner dance." },
    { t: "Your first turns, to music", d: "Simple turns and combinations, put together so you can dance a whole song at a social." },
  ];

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
            <span className="hero-title-line">{headline[0]}</span>{" "}
            <span className="hero-title-line hero-title-accent">{headline[1]}</span>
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
              <span>
                {priceText}
                {perClassOn && (
                  <strong className="hero-facts-per"> That is {classYoung} DKK per class under 30, {class30} DKK for 30+.</strong>
                )}
              </span>
            </li>
            {friendOn && (
              <li data-last-day={fd.last_day}>
                <span className="hero-facts-label">With a friend</span>
                <span>
                  {friendEachYoung} DKK each under 30 · {friendEach} DKK each 30+ — {fd.percent}% off when two of you sign up together{fd.last_day ? " by " + fd.last_day_text : ""}
                  {perClassOn && (" (" + perClass(friendEachYoung) + " / " + perClass(friendEach) + " DKK per class)")}
                </span>
              </li>
            )}
          </ul>

          <div className="hero-cta-row">
            <Button href={SIGNUP} variant="primary">
              Sign up
            </Button>
            {friendOn && (
              <Button href="/registration_friend" variant="ghost-light" lastDay={fd.last_day}>
                With a friend — {fd.percent}% off
              </Button>
            )}
            <Button href={instagram} variant="ghost-light" target="_blank" arrow={false}>
              <svg className="btn-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Instagram">
                <rect x="3" y="3" width="18" height="18" rx="5" />
                <circle cx="12" cy="12" r="4" />
                <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
              </svg>
              See a class on Instagram
            </Button>
          </div>
          <p className="hero-cta-note">
            {perClassOn && (taught + " weeks, one hour a week, from " + classYoung + " DKK per class. ")}
            Name and email, one minute.
          </p>
        </div>
      </header>

      <Reviews />

      <section className="beginner-steps" id="first-class">
        <div className="beginner-wide">
          <h2 className="beginner-h2">Your first class</h2>
          <ol className="beginner-steps-list">
            {FIRST_CLASS.map(function (x, i) {
              return (
                <li key={i}>
                  <span className="beginner-steps-n">{i + 1}</span>
                  <h3>{x.t}</h3>
                  <p>{x.d}</p>
                </li>
              );
            })}
          </ol>
        </div>
      </section>

      <section className="beginner-learn" id="what-you-learn">
        <div className="beginner-wide beginner-learn-grid">
          <div className="beginner-learn-photo">
            <img src="/assets/images/photo-social-1.jpg" alt="A couple dancing salsa at an outdoor social in Copenhagen" loading="lazy" />
          </div>
          <div>
            <h2 className="beginner-h2">What you learn in {taught || 6} weeks</h2>
            <ul className="beginner-learn-list">
              {LEARN.map(function (x, i) {
                return (
                  <li key={i}>
                    <h3>{x.t}</h3>
                    <p>{x.d}</p>
                  </li>
                );
              })}
            </ul>
            <div className="hero-cta-row">
              <Button href={SIGNUP} variant="primary">Sign up</Button>
            </div>
          </div>
        </div>
      </section>

      {friendOn && (
        <section className="beginner-friend" id="bring-a-friend" data-last-day={fd.last_day}>
          <div className="beginner-friend-inner">
            <div className="beginner-friend-badge">−{fd.percent}%</div>
            <div className="beginner-friend-body">
              <h2 className="beginner-friend-title">Bring a friend, both save {fd.percent}%</h2>
              <p>
                Sign up together and both of you get a {fd.percent}% discount! This is valid for the beginners class only{fd.last_day ? ", if you sign up by " + fd.last_day_text : ""}.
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

      {giftOn && (
        <section className="beginner-gift" id="gift" data-last-day="2026-12-24">
          <div className="beginner-friend-inner">
            <svg className="beginner-gift-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="8" width="18" height="4" rx="1" />
              <path d="M5 12v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8" />
              <path d="M12 8v13" />
              <path d="M12 8C10.5 4 6.5 3.5 6.5 6S10 8 12 8z" />
              <path d="M12 8c1.5-4 5.5-4.5 5.5-2S14 8 12 8z" />
            </svg>
            <div className="beginner-friend-body">
              <h2 className="beginner-friend-title">Give it for Christmas</h2>
              <p>
                A present for two: sign up yourself and a friend (or special someone), keep it a surprise,
                and print a gift card to hand over on the 24th.
              </p>
              <div className="hero-cta-row">
                <Button href="/gift/" variant="ghost">Give the course</Button>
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

      <section className="beginner-final">
        <div className="beginner-final-inner">
          <h2 className="beginner-h2">Thursdays at 19:00. {datesText}.</h2>
          <p>{location}. {priceText}.</p>
          {perClassOn && (
            <p className="beginner-final-per">
              {taught} one-hour classes: {classYoung} DKK per class under 30, {class30} DKK for 30+.
            </p>
          )}
          <div className="hero-cta-row hero-cta-center">
            <Button href={SIGNUP} variant="primary">Sign up</Button>
            {friendOn && (
              <Button href="/registration_friend" variant="ghost-light" lastDay={fd.last_day}>With a friend — {fd.percent}% off</Button>
            )}
          </div>
        </div>
      </section>

      <Footer />

      <div className={"beginner-sticky" + (stuck ? " is-on" : "")}>
        <span>Beginners · Thursdays 19:00</span>
        <Button href={SIGNUP} variant="primary">Sign up</Button>
      </div>
    </div>
  );
}

// The Christmas gift landing page (/gift): the With a Friend pair price, sold
// as a present. Light and festive rather than the photo hero, built around the
// ribbon drawing from the printable gift card.
function GiftLanding() {
  const fd = window.FRIEND_DISCOUNT || {};
  const season = window.SEASON || {};
  const location = ((window.COPY || {}).location || {}).address || "";
  const weeks = (season.weeks || 6) - (season.exdates || []).length;
  const each = Math.round(((fd.base || 0) * (100 - (fd.percent || 0))) / 100);
  const eachYoung = Math.round((((fd.base_young || fd.base) || 0) * (100 - (fd.percent || 0))) / 100);
  const perClass = function (amount) { return weeks ? Math.round(amount / weeks) : 0; };
  const GIVE = "/registration_friend?gift=1";
  const instagram =
    (((window.COPY || {}).footer || {}).social || {}).instagram ||
    "https://instagram.com/salsalastyle";

  const [stuck, setStuck] = React.useState(false);
  React.useEffect(function () {
    const onScroll = function () { setStuck(window.scrollY > 520); };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return function () { window.removeEventListener("scroll", onScroll); };
  }, []);

  // One Google review, picked once per page load (same data as the strip on
  // the home page; quotes are shown word for word).
  const rv = window.REVIEWS || {};
  const quotes = rv.quotes || [];
  const [pick] = React.useState(function () { return Math.floor(Math.random() * quotes.length); });
  const review = rv.url && quotes.length ? quotes[pick] : null;

  const HOW = [
    { t: "Sign up both of you", d: "One short form for the two of you. Tick “This is a gift (surprise)”." },
    { t: "Only you hear from us", d: "The confirmation goes to you alone. The person you are giving it to gets no email." },
    { t: "Print the gift card", d: "You get a card to print and fold, with the dates and the place, and room for your names." },
    { t: "Dance together in January", d: "Six Thursday evenings, starting 7 January. No experience needed, for either of you." },
  ];
  const stars = function (n) {
    return Array.from({ length: n }).map(function (_, i) {
      return <span key={i} className={"gift-star gift-star-" + (i + 1)} aria-hidden="true">✦</span>;
    });
  };

  return (
    <div className="app gift-app">
      <header className="gift-hero" id="top">
        <Nav />
        <div className="gift-hero-body">
          <div className="gift-hero-text">
            <p className="gift-kicker">✦ A Christmas present for two</p>
            <h1 className="hero-title gift-title">
              <span className="hero-title-line">Give salsa</span>
              <span className="hero-title-line gift-title-accent">for Christmas</span>
            </h1>
            <p className="gift-hero-lede">
              A gift you open together: six Thursday evenings learning to dance salsa,
              you and a friend (or special someone).
            </p>
            {/* Phones only: the offer in one line, so the button can follow at once. */}
            <p className="gift-quick">{weeks} Thursday evenings from 7 January · from {eachYoung} DKK each</p>
            <ul className="hero-facts gift-facts">
              <li><span className="hero-facts-label">What</span><span>Beginners salsa course for two, {weeks} weeks, one hour a week</span></li>
              <li><span className="hero-facts-label">When</span><span>Thursdays 19:00–20:00, from 7 January</span></li>
              <li><span className="hero-facts-label">Where</span><span>{location}</span></li>
              <li>
                <span className="hero-facts-label">Price</span>
                <span>
                  Prices are {fd.percent}% off for both of you! {eachYoung} DKK per person under 30 (instead of {fd.base_young || fd.base}), and {each} DKK per person 30+ (instead of {fd.base}), incl. VAT.
                  <strong className="gift-per"> That is {perClass(eachYoung)} DKK per class under 30, {perClass(each)} DKK for 30+.</strong>
                </span>
              </li>
            </ul>
            <div className="hero-cta-row">
              <Button href={GIVE} variant="primary">Give the course</Button>
              <Button href="#class" variant="ghost" arrow={false}>See a class</Button>
            </div>
            <p className="gift-cta-note">No experience and no dance shoes needed. Partners rotate in class, so you dance with everyone, and with each other.</p>
          </div>
          <div className="gift-hero-art">
            {stars(5)}
            <img src="/assets/gift/ribbon-dancers.webp" alt="A gift ribbon unwinding into a couple dancing salsa above a wrapped present" />
          </div>
        </div>
      </header>

      <section className="gift-proof" id="class">
        <div className="beginner-wide gift-proof-grid">
          <figure className="gift-proof-video">
            <video controls muted playsInline preload="none" poster="/assets/video/intro-to-salsa-class.jpg">
              <source src="/assets/video/intro-to-salsa-class.mp4" type="video/mp4" />
            </video>
            <figcaption>15 seconds from one of our classes.</figcaption>
          </figure>
          <div>
            <h2 className="beginner-h2">This is what you’ll be doing</h2>
            <p className="gift-card-text">
              A moment from one of our classes at DWM Studios. The beginners course is taught by
              Saman and Nuria and starts from the very first step.
            </p>
            {review && (
              <blockquote className="gift-review">
                <span className="reviews-stars" role="img" aria-label={rv.rating + " out of 5 stars"}>★★★★★</span>
                <p><q>{review.text}</q></p>
                <cite>
                  {review.name}
                  {review.translated && <span className="reviews-translated"> · translated from Danish</span>}
                  {" · "}
                  <a href={rv.url} target="_blank" rel="noopener">all {rv.count} reviews on Google</a>
                </cite>
              </blockquote>
            )}
            <div className="hero-cta-row">
              <Button href={GIVE} variant="primary">Give the course</Button>
              <Button href={instagram} variant="ghost" target="_blank" arrow={false}>More videos on Instagram</Button>
            </div>
          </div>
        </div>
      </section>

      <section className="beginner-steps gift-how" id="how">
        <div className="beginner-wide">
          <h2 className="beginner-h2">How the gift works</h2>
          <ol className="beginner-steps-list">
            {HOW.map(function (x, i) {
              return (
                <li key={i}>
                  <span className="beginner-steps-n">{i + 1}</span>
                  <h3>{x.t}</h3>
                  <p>{x.d}</p>
                </li>
              );
            })}
          </ol>
        </div>
      </section>

      <section className="gift-card-section" id="card">
        <div className="beginner-wide beginner-learn-grid">
          <div className="gift-card-shot">
            <img src="/assets/gift/gift-card-preview.jpg" alt="The printable gift card: a folded card with the ribbon dancers on the front and the course dates inside" loading="lazy" />
          </div>
          <div>
            <h2 className="beginner-h2">Something to put under the tree</h2>
            <p className="gift-card-text">
              Right after you sign up you can download the gift card. Print it on one sheet of A4,
              fold it in half, and write your names on the back. It has the dates, the time and the place,
              and no price.
            </p>
            <div className="hero-cta-row">
              <Button href={GIVE} variant="primary">Give the course</Button>
            </div>
          </div>
        </div>
      </section>

      <section className="beginner-final gift-final">
        {stars(4)}
        <div className="beginner-final-inner">
          <h2 className="beginner-h2">Merry Christmas. You’re going dancing.</h2>
          <p>Thursdays at 19:00, {weeks} weeks from 7 January. {location}.</p>
          <div className="hero-cta-row hero-cta-center">
            <Button href={GIVE} variant="primary">Give the course</Button>
          </div>
        </div>
      </section>

      <Footer />

      <div className={"beginner-sticky" + (stuck ? " is-on" : "")}>
        <span>Salsa for two · from 7 January</span>
        <Button href={GIVE} variant="primary">Give the course</Button>
      </div>
    </div>
  );
}

Object.assign(window, { BEGINNER_HEADLINES, HeroFullbleed, BeginnerLanding, GiftLanding });
