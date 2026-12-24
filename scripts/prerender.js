// Fills the empty <div id="root"> of the homepage and /beginner/ with the HTML
// that React would build there, so search engines and AI assistants that do not
// run scripts can read the page. Runs on the finished Jekyll build:
//
//   node scripts/prerender.js _site
//
// The browser then takes over the same markup (hydrateRoot in app.jsx). If this
// script does not run, the root stays empty and the page works as it always did.
//
// It uses the built data.js and the compiled components as they are, so there
// is no second copy of any text to keep up to date.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

// Dates on the page (past events, the gift offer) follow Copenhagen time.
process.env.TZ = "Europe/Copenhagen";

const React = require("react");
const { renderToString } = require("react-dom/server");

const site = path.resolve(process.argv[2] || "_site");
const PAGES = [
  { file: "index.html", url: "/" },
  { file: "beginner/index.html", url: "/beginner/" },
];
const SCRIPTS = ["data.js", "theme.js", "nav.js", "hero.js", "sections.js", "tweaks.js", "app.js"];
const EMPTY_ROOT = '<div id="root"></div>';

const json = (v) => JSON.stringify(v).replace(/</g, "\\u003c");

// What differs from visit to visit is set by this small inline script, before
// the page is painted and before React starts: a past event or offer goes, one
// review is picked at random, and an ad's ?h= headline is put in.
function adjust(d) {
  var root = document.getElementById("root");
  var now = new Date();
  var today = now.getFullYear() + "-" + ("0" + (now.getMonth() + 1)).slice(-2) + "-" + ("0" + now.getDate()).slice(-2);
  Array.prototype.forEach.call(root.querySelectorAll("[data-last-day]"), function (el) {
    if (el.getAttribute("data-last-day") < today) el.parentNode.removeChild(el);
  });

  var box = root.querySelector(".reviews-quote");
  if (box && d.quotes.length) {
    var pick = Math.floor(Math.random() * d.quotes.length);
    var q = d.quotes[pick];
    window.SLS_REVIEW_PICK = pick;
    box.querySelector("q").textContent = q.text;
    var cite = box.querySelector("cite");
    cite.textContent = q.name;
    if (q.translated) {
      var s = document.createElement("span");
      s.className = "reviews-translated";
      s.textContent = " · translated from Danish";
      cite.appendChild(s);
    }
  }

  var h = d.headlines && d.headlines[(new URLSearchParams(location.search).get("h") || "").toLowerCase()];
  if (h) {
    var lines = root.querySelectorAll(".hero-title-line");
    lines[0].textContent = h[0];
    lines[1].textContent = h[1];
  }
}

function render(url) {
  let element = null;
  const vars = {};
  const window = {
    React,
    ReactDOM: {
      createRoot: () => ({ render: (el) => { element = el; } }),
      hydrateRoot: (_node, el) => { element = el; },
    },
    location: { pathname: url, search: "", href: "https://www.salsalastyle.dk" + url },
    localStorage: { getItem: () => null, setItem: () => {} },
    document: {
      getElementById: () => ({ firstElementChild: null }),
      documentElement: { style: { setProperty: (k, v) => { vars[k] = v; } } },
    },
    SLS_REVIEW_PICK: 0,
    URLSearchParams,
    console,
  };
  window.window = window;
  vm.createContext(window);
  for (const name of SCRIPTS) {
    const file = path.join(site, "assets/js", name);
    vm.runInContext(fs.readFileSync(file, "utf8"), window, { filename: file });
  }
  window.applyTheme(null, null, false);
  const html = renderToString(element);
  const data = {
    quotes: (window.REVIEWS || {}).quotes || [],
    headlines: url === "/beginner/" ? window.BEGINNER_HEADLINES : null,
  };
  return { html, vars, data };
}

for (const { file, url } of PAGES) {
  const target = path.join(site, file);
  const page = fs.readFileSync(target, "utf8");
  if (page.split(EMPTY_ROOT).length !== 2) throw new Error(file + ": expected exactly one empty root");
  const { html, vars, data } = render(url);
  const words = html.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length;
  if (words < 200) throw new Error(file + ": only " + words + " words rendered");

  // The colours and fonts normally set by theme.js, so nothing changes colour
  // when the scripts start.
  const css = Object.entries(vars).map(([k, v]) => k + ":" + v).join(";");
  const out = page
    .replace("</head>", () => "  <style>:root{" + css + "}</style>\n</head>")
    .replace(EMPTY_ROOT, () => '<div id="root">' + html + "</div>\n    <script>(" + adjust + ")(" + json(data) + ");</script>");
  fs.writeFileSync(target, out);
  console.log(file + ": " + words + " words");
}
