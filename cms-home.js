/* PharmacyCareers - homepage content blocks (Career Hub "Latest" and Learning Hub cards).
   Reads only PUBLISHED content from Supabase using the public (publishable) key.
   If anything fails or there is no content yet, the original static homepage stays exactly as it is. */
(function () {
  "use strict";

  var CAREER_TYPES = ["career-pathway", "career-guide", "industry-knowledge"];
  var LEARNING_TYPES = ["technical-article", "interview-preparation", "learning-resource", "educational-article", "practical-exercise"];
  var TYPE_LABEL = {
    "career-pathway": "CAREER PATHWAY", "technical-article": "TECHNICAL ARTICLE", "career-guide": "CAREER GUIDE",
    "interview-preparation": "INTERVIEW PREPARATION", "industry-knowledge": "INDUSTRY KNOWLEDGE",
    "learning-resource": "LEARNING RESOURCE", "educational-article": "EDUCATIONAL ARTICLE", "practical-exercise": "PRACTICAL EXERCISE"
  };
  var ART_CLASS = { "career-pathway": "art-career", "career-guide": "art-career", "industry-knowledge": "art-career",
    "technical-article": "art-skills", "learning-resource": "art-skills", "educational-article": "art-skills",
    "practical-exercise": "art-skills", "interview-preparation": "art-interview" };

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function isHttps(u) { return typeof u === "string" && /^https:\/\//i.test(u); }
  function pathFor(row) {
    var prefix = CAREER_TYPES.indexOf(row.content_type) > -1 ? "/career-guides/" : "/learning/";
    return prefix + encodeURIComponent(row.slug) + "/";
  }
  function fmtDate(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d)) return "";
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  }
  function loadConfig() {
    if (window.PC_CONFIG) return Promise.resolve();
    return new Promise(function (resolve) {
      var s = document.createElement("script");
      s.src = "/config.js"; s.onload = resolve; s.onerror = resolve;
      document.head.appendChild(s);
    });
  }
  function fetchLatest(types, limit) {
    var cfg = window.PC_CONFIG || {};
    if (!cfg.SUPABASE_URL || !cfg.SUPABASE_PUBLISHABLE_KEY) return Promise.resolve([]);
    var url = cfg.SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/content" +
      "?select=id,title,slug,content_type,department_slug,summary,thumbnail_url,published_at" +
      "&status=eq.published&content_type=in.(" + types.join(",") + ")" +
      "&order=published_at.desc&limit=" + limit;
    return fetch(url, { headers: { apikey: cfg.SUPABASE_PUBLISHABLE_KEY, Accept: "application/json" } })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (rows) { return Array.isArray(rows) ? rows : []; });
  }
  function thumb(row, extra) {
    var cls = ART_CLASS[row.content_type] || "art-skills";
    if (isHttps(row.thumbnail_url)) {
      return '<div class="learning-art cms-thumb"><img src="' + esc(row.thumbnail_url) + '" alt="" loading="lazy" decoding="async"></div>';
    }
    return '<div class="learning-art ' + cls + '"><span class="art-label">' + esc(TYPE_LABEL[row.content_type] || "ARTICLE") +
      '</span><div class="art-lines"><i></i><i></i><i></i></div></div>';
  }
  function card(row, feature) {
    var d = fmtDate(row.published_at);
    return '<a class="learning-card' + (feature ? " learning-feature" : "") + '" href="' + esc(pathFor(row)) + '">' +
      thumb(row) +
      '<div class="learning-card-body"><span class="content-type">' + esc(TYPE_LABEL[row.content_type] || "ARTICLE") + '</span>' +
      "<h3>" + esc(row.title) + "</h3>" +
      "<p>" + esc(row.summary || "") + "</p>" +
      (d ? '<span class="cms-date">' + esc(d) + "</span>" : "") +
      '<span class="card-link">Read more <b>→</b></span></div></a>';
  }

  function renderLearning(rows) {
    var grid = document.getElementById("learning-grid");
    if (!grid || !rows.length) return;
    var staticCards = Array.prototype.slice.call(grid.children);
    var html = rows.slice(0, 3).map(function (r, i) { return card(r, i === 0); }).join("");
    // fill remaining slots with the original static cards (never leave the grid short)
    var need = 3 - Math.min(rows.length, 3);
    var keep = staticCards.slice(staticCards.length - need).map(function (el) {
      el.classList.remove("learning-feature");
      return el.outerHTML;
    });
    grid.innerHTML = html + keep.join("");
  }

  function renderCareer(rows) {
    var box = document.getElementById("cms-career-latest");
    if (!box || !rows.length) return;
    var d = rows.slice(0, 3).map(function (r) { return card(r, false); }).join("");
    box.innerHTML = '<div class="cms-latest-head"><h3>Latest from the Career Hub</h3><a class="text-link" href="/career-hub/">View all career content →</a></div>' +
      '<div class="cms-latest-grid">' + d + "</div>";
    box.hidden = false;
    box.classList.remove("hidden");
  }

  function init() {
    loadConfig().then(function () {
      fetchLatest(LEARNING_TYPES, 3).then(renderLearning).catch(function () {});
      fetchLatest(CAREER_TYPES, 3).then(renderCareer).catch(function () {});
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
