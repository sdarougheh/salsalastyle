// Hero — content comes from _data/copy.yml via window.COPY

function HeroFullbleed() {
  const c = window.COPY && window.COPY.hero || {};
  const photo = c.photo ? "/" + c.photo.replace(/^\//, "") : "/assets/images/photo-class-1.webp";
  return /*#__PURE__*/React.createElement("header", {
    className: "hero hero-fullbleed",
    id: "top"
  }, /*#__PURE__*/React.createElement("div", {
    className: "hero-photo"
  }, /*#__PURE__*/React.createElement("img", {
    src: photo,
    alt: "Salsa class at DWM Studios"
  }), /*#__PURE__*/React.createElement("div", {
    className: "hero-photo-veil"
  })), /*#__PURE__*/React.createElement(Nav, null), /*#__PURE__*/React.createElement("div", {
    className: "hero-fullbleed-body"
  }, /*#__PURE__*/React.createElement("h1", {
    className: "hero-title"
  }, /*#__PURE__*/React.createElement("span", {
    className: "hero-title-line",
    dangerouslySetInnerHTML: {
      __html: c.title_line_1 || ""
    }
  }), " ", /*#__PURE__*/React.createElement("span", {
    className: "hero-title-line hero-title-accent",
    dangerouslySetInnerHTML: {
      __html: c.title_line_2 || ""
    }
  })), /*#__PURE__*/React.createElement("p", {
    className: "hero-lede",
    dangerouslySetInnerHTML: {
      __html: c.lede || ""
    }
  }), /*#__PURE__*/React.createElement("div", {
    className: "hero-cta-row"
  }, /*#__PURE__*/React.createElement(Button, {
    href: (c.cta_primary || {}).href,
    variant: "primary"
  }, (c.cta_primary || {}).label), c.cta_secondary && /*#__PURE__*/React.createElement(Button, {
    href: c.cta_secondary.href,
    variant: "ghost-light"
  }, c.cta_secondary.label), /*#__PURE__*/React.createElement(Button, {
    href: "/#events",
    variant: "ghost-light",
    className: "hero-cta-events"
  }, "Events"))));
}

// An ad can pick the headline /beginner shows with ?h=<key>, so the page says
// what the ad said. Unknown or missing keys get the default.
const BEGINNER_HEADLINES = {
  newyear: ["2027: the year", "you learn to dance"],
  friends: ["Salsa is better", "with friends"],
  winter: ["Dark January?", "Go dancing."]
};

// Dedicated landing hero for /beginner — same full-bleed look + nav + footer.
function BeginnerLanding() {
  const photo = "/assets/images/photo-class-1.webp";
  const location = ((window.COPY || {}).location || {}).address || "";
  const single = (window.PRICING || []).filter(function (p) {
    return /single/i.test(p.pkg);
  })[0];
  const labels = window.PRICE_LABELS || {};
  const priceText = single ? single.student + " " + (labels.student || "under 30").toLowerCase() + " · " + single.regular + " " + (labels.regular || "30+") + (labels.regular_note ? " (" + labels.regular_note + ")" : "") : "";
  const instagram = (((window.COPY || {}).footer || {}).social || {}).instagram || "https://instagram.com/salsalastyle";
  // Direct-message deep link derived from the profile handle (ig.me/m/<handle>).
  const igHandle = instagram.replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/\/.*$/, "");
  const instagramDM = igHandle ? "https://ig.me/m/" + igHandle : instagram;

  // The dates line, derived rather than typed. `weeks` counts every occurrence
  // including the breaks, so what is taught is what is left once the exdates
  // come out - the same arithmetic _config.yml documents. One fewer sentence
  // to remember to rewrite in November.
  const season = window.SEASON || {};
  const exdates = season.exdates || [];
  const taught = (season.weeks || 0) - exdates.length;
  const prettyDate = function (iso) {
    const d = new Date(iso + "T00:00:00");
    return isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long"
    });
  };
  // The beginners class is on Thursdays, which can be a day after the season's
  // first class day (a Wednesday), so start from the first Thursday on or after it.
  const firstThursday = function (iso) {
    const d = new Date(iso + "T00:00:00");
    if (isNaN(d.getTime())) return iso;
    d.setDate(d.getDate() + (4 - d.getDay() + 7) % 7);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  };
  const datesText = [taught && season.first_class ? taught + " weeks from " + prettyDate(firstThursday(season.first_class)) : season.dates, exdates.length ? "no class on " + exdates.map(prettyDate).join(" and ") : null].filter(Boolean).join(" — ");

  // Bring-a-friend discount — Beginners class only, so it is offered here and
  // nowhere else. Config lives in _config.yml (friend_discount).
  const fd = window.FRIEND_DISCOUNT || {};
  // Over after fd.last_day. Everything about it carries data-last-day, so a page
  // built earlier drops it too (see scripts/prerender.js).
  const friendOn = !!(fd.enabled && fd.base && fd.percent && !(fd.last_day && localToday() > fd.last_day));
  // The discount comes off each person's own price, which depends on age
  // (30+ prices include VAT), so there are two per-person figures.
  const friendEach = friendOn ? Math.round(fd.base * (100 - fd.percent) / 100) : 0;
  const friendEachYoung = friendOn ? Math.round((fd.base_young || fd.base) * (100 - fd.percent) / 100) : 0;

  // What one class costs: the course price spread over its weeks. Shown next
  // to the full price, because "100 DKK a class" is easier to say yes to.
  const perClass = function (amount) {
    return taught ? Math.round(amount / taught) : 0;
  };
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
    const onScroll = function () {
      setStuck(window.scrollY > 520);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, {
      passive: true
    });
    return function () {
      window.removeEventListener("scroll", onScroll);
    };
  }, []);
  const FIRST_CLASS = [{
    t: "Walk in as you are",
    d: "DWM Studios, 2nd floor. Comfortable clothes and clean sneakers are all you need."
  }, {
    t: "Start on your own",
    d: "We begin with the rhythm and the basic step, everyone together. No partner yet, nobody watching."
  }, {
    t: "Dance with everyone",
    d: "Then we pair up and rotate every few minutes, so you never need to bring a partner and you meet the whole class."
  }, {
    t: "Go home dancing",
    d: "After one hour you can dance the basic step to music with a partner. Next week builds on it."
  }];
  const LEARN = [{
    t: "Rhythm and the basic step",
    d: "Hearing the beat and moving to it. This is the part everyone worries about, and the part we spend the most time on."
  }, {
    t: "Leading and following",
    d: "How two people who have never met can dance together without talking: the connection that makes salsa a partner dance."
  }, {
    t: "Your first turns, to music",
    d: "Simple turns and combinations, put together so you can dance a whole song at a social."
  }];
  return /*#__PURE__*/React.createElement("div", {
    className: "app"
  }, /*#__PURE__*/React.createElement("header", {
    className: "hero hero-fullbleed hero-beginner",
    id: "top"
  }, /*#__PURE__*/React.createElement("div", {
    className: "hero-photo"
  }, /*#__PURE__*/React.createElement("img", {
    src: photo,
    alt: "Salsa class in Copenhagen"
  }), /*#__PURE__*/React.createElement("div", {
    className: "hero-photo-veil"
  })), /*#__PURE__*/React.createElement(Nav, null), /*#__PURE__*/React.createElement("div", {
    className: "hero-fullbleed-body"
  }, /*#__PURE__*/React.createElement("h1", {
    className: "hero-title"
  }, /*#__PURE__*/React.createElement("span", {
    className: "hero-title-line"
  }, headline[0]), " ", /*#__PURE__*/React.createElement("span", {
    className: "hero-title-line hero-title-accent"
  }, headline[1])), /*#__PURE__*/React.createElement("p", {
    className: "hero-lede"
  }, "Our Beginners class is built for absolute first-timers.", " ", /*#__PURE__*/React.createElement("strong", null, "No experience needed. No partner needed."), " ", "Come as you are and start dancing with us!"), /*#__PURE__*/React.createElement("ul", {
    className: "hero-facts"
  }, /*#__PURE__*/React.createElement("li", null, /*#__PURE__*/React.createElement("span", {
    className: "hero-facts-label"
  }, "When"), /*#__PURE__*/React.createElement("span", null, "Thursdays, 19:00\u201320:00")), /*#__PURE__*/React.createElement("li", null, /*#__PURE__*/React.createElement("span", {
    className: "hero-facts-label"
  }, "Where"), /*#__PURE__*/React.createElement("span", null, location)), /*#__PURE__*/React.createElement("li", null, /*#__PURE__*/React.createElement("span", {
    className: "hero-facts-label"
  }, "Dates"), /*#__PURE__*/React.createElement("span", null, datesText)), /*#__PURE__*/React.createElement("li", null, /*#__PURE__*/React.createElement("span", {
    className: "hero-facts-label"
  }, "Price"), /*#__PURE__*/React.createElement("span", null, priceText, perClassOn && /*#__PURE__*/React.createElement("strong", {
    className: "hero-facts-per"
  }, " That is ", classYoung, " DKK per class under 30, ", class30, " DKK for 30+."))), friendOn && /*#__PURE__*/React.createElement("li", {
    "data-last-day": fd.last_day
  }, /*#__PURE__*/React.createElement("span", {
    className: "hero-facts-label"
  }, "With a friend"), /*#__PURE__*/React.createElement("span", null, friendEachYoung, " DKK each under 30 \xB7 ", friendEach, " DKK each 30+ \u2014 ", fd.percent, "% off when two of you sign up together", fd.last_day ? " by " + fd.last_day_text : "", perClassOn && " (" + perClass(friendEachYoung) + " / " + perClass(friendEach) + " DKK per class)"))), /*#__PURE__*/React.createElement("div", {
    className: "hero-cta-row"
  }, /*#__PURE__*/React.createElement(Button, {
    href: SIGNUP,
    variant: "primary"
  }, "Sign up"), friendOn && /*#__PURE__*/React.createElement(Button, {
    href: "/registration_friend",
    variant: "ghost-light",
    lastDay: fd.last_day
  }, "With a friend \u2014 ", fd.percent, "% off"), /*#__PURE__*/React.createElement(Button, {
    href: instagram,
    variant: "ghost-light",
    target: "_blank",
    arrow: false
  }, /*#__PURE__*/React.createElement("svg", {
    className: "btn-icon",
    viewBox: "0 0 24 24",
    width: "17",
    height: "17",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "1.8",
    strokeLinecap: "round",
    strokeLinejoin: "round",
    role: "img",
    "aria-label": "Instagram"
  }, /*#__PURE__*/React.createElement("rect", {
    x: "3",
    y: "3",
    width: "18",
    height: "18",
    rx: "5"
  }), /*#__PURE__*/React.createElement("circle", {
    cx: "12",
    cy: "12",
    r: "4"
  }), /*#__PURE__*/React.createElement("circle", {
    cx: "17.5",
    cy: "6.5",
    r: "1",
    fill: "currentColor",
    stroke: "none"
  })), "See a class on Instagram")), /*#__PURE__*/React.createElement("p", {
    className: "hero-cta-note"
  }, perClassOn && taught + " weeks, one hour a week, from " + classYoung + " DKK per class. ", "Name and email, one minute."))), /*#__PURE__*/React.createElement(Reviews, null), /*#__PURE__*/React.createElement("section", {
    className: "beginner-steps",
    id: "first-class"
  }, /*#__PURE__*/React.createElement("div", {
    className: "beginner-wide"
  }, /*#__PURE__*/React.createElement("h2", {
    className: "beginner-h2"
  }, "Your first class"), /*#__PURE__*/React.createElement("ol", {
    className: "beginner-steps-list"
  }, FIRST_CLASS.map(function (x, i) {
    return /*#__PURE__*/React.createElement("li", {
      key: i
    }, /*#__PURE__*/React.createElement("span", {
      className: "beginner-steps-n"
    }, i + 1), /*#__PURE__*/React.createElement("h3", null, x.t), /*#__PURE__*/React.createElement("p", null, x.d));
  })))), /*#__PURE__*/React.createElement("section", {
    className: "beginner-learn",
    id: "what-you-learn"
  }, /*#__PURE__*/React.createElement("div", {
    className: "beginner-wide beginner-learn-grid"
  }, /*#__PURE__*/React.createElement("div", {
    className: "beginner-learn-photo"
  }, /*#__PURE__*/React.createElement("img", {
    src: "/assets/images/photo-social-1.jpg",
    alt: "A couple dancing salsa at an outdoor social in Copenhagen",
    loading: "lazy"
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("h2", {
    className: "beginner-h2"
  }, "What you learn in ", taught || 6, " weeks"), /*#__PURE__*/React.createElement("ul", {
    className: "beginner-learn-list"
  }, LEARN.map(function (x, i) {
    return /*#__PURE__*/React.createElement("li", {
      key: i
    }, /*#__PURE__*/React.createElement("h3", null, x.t), /*#__PURE__*/React.createElement("p", null, x.d));
  })), /*#__PURE__*/React.createElement("div", {
    className: "hero-cta-row"
  }, /*#__PURE__*/React.createElement(Button, {
    href: SIGNUP,
    variant: "primary"
  }, "Sign up"))))), friendOn && /*#__PURE__*/React.createElement("section", {
    className: "beginner-friend",
    id: "bring-a-friend",
    "data-last-day": fd.last_day
  }, /*#__PURE__*/React.createElement("div", {
    className: "beginner-friend-inner"
  }, /*#__PURE__*/React.createElement("div", {
    className: "beginner-friend-badge"
  }, "\u2212", fd.percent, "%"), /*#__PURE__*/React.createElement("div", {
    className: "beginner-friend-body"
  }, /*#__PURE__*/React.createElement("h2", {
    className: "beginner-friend-title"
  }, "Bring a friend, both save ", fd.percent, "%"), /*#__PURE__*/React.createElement("p", null, "Sign up together and both of you get a ", fd.percent, "% discount! This is valid for the beginners class only", fd.last_day ? ", if you sign up by " + fd.last_day_text : "", "."), /*#__PURE__*/React.createElement("div", {
    className: "hero-cta-row"
  }, /*#__PURE__*/React.createElement(Button, {
    href: "/registration_friend",
    variant: "primary"
  }, "Sign up with a friend"))))), giftOn && /*#__PURE__*/React.createElement("section", {
    className: "beginner-gift",
    id: "gift",
    "data-last-day": "2026-12-24"
  }, /*#__PURE__*/React.createElement("div", {
    className: "beginner-friend-inner"
  }, /*#__PURE__*/React.createElement("svg", {
    className: "beginner-gift-icon",
    viewBox: "0 0 24 24",
    "aria-hidden": "true",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "1.8",
    strokeLinecap: "round",
    strokeLinejoin: "round"
  }, /*#__PURE__*/React.createElement("rect", {
    x: "3",
    y: "8",
    width: "18",
    height: "4",
    rx: "1"
  }), /*#__PURE__*/React.createElement("path", {
    d: "M5 12v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8"
  }), /*#__PURE__*/React.createElement("path", {
    d: "M12 8v13"
  }), /*#__PURE__*/React.createElement("path", {
    d: "M12 8C10.5 4 6.5 3.5 6.5 6S10 8 12 8z"
  }), /*#__PURE__*/React.createElement("path", {
    d: "M12 8c1.5-4 5.5-4.5 5.5-2S14 8 12 8z"
  })), /*#__PURE__*/React.createElement("div", {
    className: "beginner-friend-body"
  }, /*#__PURE__*/React.createElement("h2", {
    className: "beginner-friend-title"
  }, "Give it for Christmas"), /*#__PURE__*/React.createElement("p", null, "A present for two: sign up yourself and a friend (or special someone), keep it a surprise, and print a gift card to hand over on the 24th."), /*#__PURE__*/React.createElement("div", {
    className: "hero-cta-row"
  }, /*#__PURE__*/React.createElement(Button, {
    href: "/gift/",
    variant: "ghost"
  }, "Give the course"))))), /*#__PURE__*/React.createElement("section", {
    className: "beginner-faq",
    id: "faq"
  }, /*#__PURE__*/React.createElement("div", {
    className: "beginner-faq-inner"
  }, /*#__PURE__*/React.createElement("h2", {
    className: "beginner-faq-title"
  }, "Good to know"), (window.FAQ || []).filter(function (item) {
    return !item.hide_on_beginner;
  }).map(function (item, i) {
    return /*#__PURE__*/React.createElement("details", {
      className: "beginner-faq-item",
      key: i
    }, /*#__PURE__*/React.createElement("summary", null, item.q), /*#__PURE__*/React.createElement("p", null, item.a));
  }), /*#__PURE__*/React.createElement("p", {
    className: "beginner-faq-more"
  }, "Any other questions? ", /*#__PURE__*/React.createElement("a", {
    href: "https://ig.me/m/salsalastyle",
    target: "_blank",
    rel: "noreferrer"
  }, "Message us on Instagram"), " \u2014 we're happy to help."))), /*#__PURE__*/React.createElement("section", {
    className: "beginner-final"
  }, /*#__PURE__*/React.createElement("div", {
    className: "beginner-final-inner"
  }, /*#__PURE__*/React.createElement("h2", {
    className: "beginner-h2"
  }, "Thursdays at 19:00. ", datesText, "."), /*#__PURE__*/React.createElement("p", null, location, ". ", priceText, "."), perClassOn && /*#__PURE__*/React.createElement("p", {
    className: "beginner-final-per"
  }, taught, " one-hour classes: ", classYoung, " DKK per class under 30, ", class30, " DKK for 30+."), /*#__PURE__*/React.createElement("div", {
    className: "hero-cta-row hero-cta-center"
  }, /*#__PURE__*/React.createElement(Button, {
    href: SIGNUP,
    variant: "primary"
  }, "Sign up"), friendOn && /*#__PURE__*/React.createElement(Button, {
    href: "/registration_friend",
    variant: "ghost-light",
    lastDay: fd.last_day
  }, "With a friend \u2014 ", fd.percent, "% off")))), /*#__PURE__*/React.createElement(Footer, null), /*#__PURE__*/React.createElement("div", {
    className: "beginner-sticky" + (stuck ? " is-on" : "")
  }, /*#__PURE__*/React.createElement("span", null, "Beginners \xB7 Thursdays 19:00"), /*#__PURE__*/React.createElement(Button, {
    href: SIGNUP,
    variant: "primary"
  }, "Sign up")));
}

// The Christmas gift landing page (/gift): the With a Friend pair price, sold
// as a present. Light and festive rather than the photo hero, built around the
// ribbon drawing from the printable gift card.
function GiftLanding() {
  const fd = window.FRIEND_DISCOUNT || {};
  const season = window.SEASON || {};
  const location = ((window.COPY || {}).location || {}).address || "";
  const weeks = (season.weeks || 6) - (season.exdates || []).length;
  const each = Math.round((fd.base || 0) * (100 - (fd.percent || 0)) / 100);
  const eachYoung = Math.round((fd.base_young || fd.base || 0) * (100 - (fd.percent || 0)) / 100);
  const perClass = function (amount) {
    return weeks ? Math.round(amount / weeks) : 0;
  };
  const GIVE = "/registration_friend?gift=1";
  const instagram = (((window.COPY || {}).footer || {}).social || {}).instagram || "https://instagram.com/salsalastyle";
  const [stuck, setStuck] = React.useState(false);
  React.useEffect(function () {
    const onScroll = function () {
      setStuck(window.scrollY > 520);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, {
      passive: true
    });
    return function () {
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  // One Google review, picked once per page load (same data as the strip on
  // the home page; quotes are shown word for word).
  const rv = window.REVIEWS || {};
  const quotes = rv.quotes || [];
  const [pick] = React.useState(function () {
    return Math.floor(Math.random() * quotes.length);
  });
  const review = rv.url && quotes.length ? quotes[pick] : null;
  const HOW = [{
    t: "Sign up both of you",
    d: "One short form for the two of you. Tick “This is a gift (surprise)”."
  }, {
    t: "Only you hear from us",
    d: "The confirmation goes to you alone. The person you are giving it to gets no email."
  }, {
    t: "Print the gift card",
    d: "You get a card to print and fold, with the dates and the place, and room for your names."
  }, {
    t: "Dance together in January",
    d: "Six Thursday evenings, starting 7 January. No experience needed, for either of you."
  }];
  const stars = function (n) {
    return Array.from({
      length: n
    }).map(function (_, i) {
      return /*#__PURE__*/React.createElement("span", {
        key: i,
        className: "gift-star gift-star-" + (i + 1),
        "aria-hidden": "true"
      }, "\u2726");
    });
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "app gift-app"
  }, /*#__PURE__*/React.createElement("header", {
    className: "gift-hero",
    id: "top"
  }, /*#__PURE__*/React.createElement(Nav, null), /*#__PURE__*/React.createElement("div", {
    className: "gift-hero-body"
  }, /*#__PURE__*/React.createElement("div", {
    className: "gift-hero-text"
  }, /*#__PURE__*/React.createElement("p", {
    className: "gift-kicker"
  }, "\u2726 A Christmas present for two"), /*#__PURE__*/React.createElement("h1", {
    className: "hero-title gift-title"
  }, /*#__PURE__*/React.createElement("span", {
    className: "hero-title-line"
  }, "Give salsa"), /*#__PURE__*/React.createElement("span", {
    className: "hero-title-line gift-title-accent"
  }, "for Christmas")), /*#__PURE__*/React.createElement("p", {
    className: "gift-hero-lede"
  }, "A gift you open together: six Thursday evenings learning to dance salsa, you and a friend (or special someone)."), /*#__PURE__*/React.createElement("p", {
    className: "gift-quick"
  }, weeks, " Thursday evenings from 7 January \xB7 from ", eachYoung, " DKK each"), /*#__PURE__*/React.createElement("ul", {
    className: "hero-facts gift-facts"
  }, /*#__PURE__*/React.createElement("li", null, /*#__PURE__*/React.createElement("span", {
    className: "hero-facts-label"
  }, "What"), /*#__PURE__*/React.createElement("span", null, "Beginners salsa course for two, ", weeks, " weeks, one hour a week")), /*#__PURE__*/React.createElement("li", null, /*#__PURE__*/React.createElement("span", {
    className: "hero-facts-label"
  }, "When"), /*#__PURE__*/React.createElement("span", null, "Thursdays 19:00\u201320:00, from 7 January")), /*#__PURE__*/React.createElement("li", null, /*#__PURE__*/React.createElement("span", {
    className: "hero-facts-label"
  }, "Where"), /*#__PURE__*/React.createElement("span", null, location)), /*#__PURE__*/React.createElement("li", null, /*#__PURE__*/React.createElement("span", {
    className: "hero-facts-label"
  }, "Price"), /*#__PURE__*/React.createElement("span", null, "Prices are ", fd.percent, "% off for both of you! ", eachYoung, " DKK per person under 30 (instead of ", fd.base_young || fd.base, "), and ", each, " DKK per person 30+ (instead of ", fd.base, "), incl. VAT.", /*#__PURE__*/React.createElement("strong", {
    className: "gift-per"
  }, " That is ", perClass(eachYoung), " DKK per class under 30, ", perClass(each), " DKK for 30+.")))), /*#__PURE__*/React.createElement("div", {
    className: "hero-cta-row"
  }, /*#__PURE__*/React.createElement(Button, {
    href: GIVE,
    variant: "primary"
  }, "Give the course"), /*#__PURE__*/React.createElement(Button, {
    href: "#class",
    variant: "ghost",
    arrow: false
  }, "See a class")), /*#__PURE__*/React.createElement("p", {
    className: "gift-cta-note"
  }, "No experience and no dance shoes needed. Partners rotate in class, so you dance with everyone, and with each other.")), /*#__PURE__*/React.createElement("div", {
    className: "gift-hero-art"
  }, stars(5), /*#__PURE__*/React.createElement("img", {
    src: "/assets/gift/ribbon-dancers.webp",
    alt: "A gift ribbon unwinding into a couple dancing salsa above a wrapped present"
  })))), /*#__PURE__*/React.createElement("section", {
    className: "gift-proof",
    id: "class"
  }, /*#__PURE__*/React.createElement("div", {
    className: "beginner-wide gift-proof-grid"
  }, /*#__PURE__*/React.createElement("figure", {
    className: "gift-proof-video"
  }, /*#__PURE__*/React.createElement("video", {
    controls: true,
    muted: true,
    playsInline: true,
    preload: "none",
    poster: "/assets/video/intro-to-salsa-class.jpg"
  }, /*#__PURE__*/React.createElement("source", {
    src: "/assets/video/intro-to-salsa-class.mp4",
    type: "video/mp4"
  })), /*#__PURE__*/React.createElement("figcaption", null, "15 seconds from one of our classes.")), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("h2", {
    className: "beginner-h2"
  }, "This is what you\u2019ll be doing"), /*#__PURE__*/React.createElement("p", {
    className: "gift-card-text"
  }, "A moment from one of our classes at DWM Studios. The beginners course is taught by Saman and Nuria and starts from the very first step."), review && /*#__PURE__*/React.createElement("blockquote", {
    className: "gift-review"
  }, /*#__PURE__*/React.createElement("span", {
    className: "reviews-stars",
    role: "img",
    "aria-label": rv.rating + " out of 5 stars"
  }, "\u2605\u2605\u2605\u2605\u2605"), /*#__PURE__*/React.createElement("p", null, /*#__PURE__*/React.createElement("q", null, review.text)), /*#__PURE__*/React.createElement("cite", null, review.name, review.translated && /*#__PURE__*/React.createElement("span", {
    className: "reviews-translated"
  }, " \xB7 translated from Danish"), " · ", /*#__PURE__*/React.createElement("a", {
    href: rv.url,
    target: "_blank",
    rel: "noopener"
  }, "all ", rv.count, " reviews on Google"))), /*#__PURE__*/React.createElement("div", {
    className: "hero-cta-row"
  }, /*#__PURE__*/React.createElement(Button, {
    href: GIVE,
    variant: "primary"
  }, "Give the course"), /*#__PURE__*/React.createElement(Button, {
    href: instagram,
    variant: "ghost",
    target: "_blank",
    arrow: false
  }, "More videos on Instagram"))))), /*#__PURE__*/React.createElement("section", {
    className: "beginner-steps gift-how",
    id: "how"
  }, /*#__PURE__*/React.createElement("div", {
    className: "beginner-wide"
  }, /*#__PURE__*/React.createElement("h2", {
    className: "beginner-h2"
  }, "How the gift works"), /*#__PURE__*/React.createElement("ol", {
    className: "beginner-steps-list"
  }, HOW.map(function (x, i) {
    return /*#__PURE__*/React.createElement("li", {
      key: i
    }, /*#__PURE__*/React.createElement("span", {
      className: "beginner-steps-n"
    }, i + 1), /*#__PURE__*/React.createElement("h3", null, x.t), /*#__PURE__*/React.createElement("p", null, x.d));
  })))), /*#__PURE__*/React.createElement("section", {
    className: "gift-card-section",
    id: "card"
  }, /*#__PURE__*/React.createElement("div", {
    className: "beginner-wide beginner-learn-grid"
  }, /*#__PURE__*/React.createElement("div", {
    className: "gift-card-shot"
  }, /*#__PURE__*/React.createElement("img", {
    src: "/assets/gift/gift-card-preview.jpg",
    alt: "The printable gift card: a folded card with the ribbon dancers on the front and the course dates inside",
    loading: "lazy"
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("h2", {
    className: "beginner-h2"
  }, "Something to put under the tree"), /*#__PURE__*/React.createElement("p", {
    className: "gift-card-text"
  }, "Right after you sign up you can download the gift card. Print it on one sheet of A4, fold it in half, and write your names on the back. It has the dates, the time and the place, and no price."), /*#__PURE__*/React.createElement("div", {
    className: "hero-cta-row"
  }, /*#__PURE__*/React.createElement(Button, {
    href: GIVE,
    variant: "primary"
  }, "Give the course"))))), /*#__PURE__*/React.createElement("section", {
    className: "beginner-final gift-final"
  }, stars(4), /*#__PURE__*/React.createElement("div", {
    className: "beginner-final-inner"
  }, /*#__PURE__*/React.createElement("h2", {
    className: "beginner-h2"
  }, "Merry Christmas. You\u2019re going dancing."), /*#__PURE__*/React.createElement("p", null, "Thursdays at 19:00, ", weeks, " weeks from 7 January. ", location, "."), /*#__PURE__*/React.createElement("div", {
    className: "hero-cta-row hero-cta-center"
  }, /*#__PURE__*/React.createElement(Button, {
    href: GIVE,
    variant: "primary"
  }, "Give the course")))), /*#__PURE__*/React.createElement(Footer, null), /*#__PURE__*/React.createElement("div", {
    className: "beginner-sticky" + (stuck ? " is-on" : "")
  }, /*#__PURE__*/React.createElement("span", null, "Salsa for two \xB7 from 7 January"), /*#__PURE__*/React.createElement(Button, {
    href: GIVE,
    variant: "primary"
  }, "Give the course")));
}
Object.assign(window, {
  BEGINNER_HEADLINES,
  HeroFullbleed,
  BeginnerLanding,
  GiftLanding
});