/*
 * PharmacyCareers - shared code for the public CMS pages (Cloudflare Pages Functions).
 *
 * Only PUBLISHED content is ever requested. The database (Supabase RLS) enforces this too,
 * so drafts, unpublished and archived content can never be returned to the public.
 * Only the public (publishable) key is used. No private key is needed or used here.
 */

export const SITE = "https://www.pharmacycareers.in";

// Public values, identical to /config.js. Used only if the Cloudflare variables
// SUPABASE_URL / SUPABASE_ANON_KEY (already used by the payment functions) are not set.
const FALLBACK_URL = "https://ovcnnzovfblhleuvdfit.supabase.co";
const FALLBACK_KEY = "sb_publishable__eZqeemzL9wUj6jf9t4AXA_1H-ik2nF";

/* ------------------------------------------------------------------ content model */

// Which public section each content type belongs to.
export const TYPE_INFO = {
  "career-pathway":        { label: "Career Pathway",        hub: "career" },
  "career-guide":          { label: "Career Guide",          hub: "career" },
  "industry-knowledge":    { label: "Industry Knowledge",    hub: "career" },
  "technical-article":     { label: "Technical Article",     hub: "learning" },
  "interview-preparation": { label: "Interview Preparation", hub: "learning" },
  "learning-resource":     { label: "Learning Resource",     hub: "learning" },
  "educational-article":   { label: "Educational Article",   hub: "learning" },
  "practical-exercise":    { label: "Practical Exercise",    hub: "learning" }
};

export const HUBS = {
  career:   { name: "Career Hub",   index: "/career-hub/", articleBase: "/career-guides/" },
  learning: { name: "Learning Hub", index: "/learning/",   articleBase: "/learning/" }
};

export const TYPES_BY_HUB = {
  career:   Object.keys(TYPE_INFO).filter(t => TYPE_INFO[t].hub === "career"),
  learning: Object.keys(TYPE_INFO).filter(t => TYPE_INFO[t].hub === "learning")
};

export function articlePath(row) {
  const info = TYPE_INFO[row.content_type];
  return (info ? HUBS[info.hub].articleBase : "/learning/") + row.slug + "/";
}

// Short descriptions for the three priority departments (same wording as the homepage).
const DEPT_INTRO = {
  "pharmacovigilance": "Explore drug safety, adverse event reporting, signal management and the roles that support patient safety.",
  "medical-writing": "Understand scientific communication, medical content development, evidence-based writing and related career paths.",
  "clinical-research": "Discover clinical trial operations, research coordination, data and the functions supporting clinical studies."
};

// Job Hub categories that belong to each department (jobs.category is free text in the existing form).
const JOB_CATEGORIES = {
  "production-and-manufacturing": ["Production and Manufacturing", "Production"],
  "biotechnology": ["Biotechnology", "Research & Development"]
};

// Existing hand-written guides, listed on the Learning Hub page so they stay easy to find.
const LEGACY_GUIDES = [
  ["/resources/pharmacy-career-pathways-india/", "Pharmacy Career Pathways in India", "Explore career options after D.Pharm, B.Pharm, M.Pharm and Pharm.D across pharmaceutical industry, hospitals, research and healthcare services."],
  ["/resources/build-strong-pharmacy-resume/", "Build a Strong Pharmacy Resume", "Create a clear, ATS-readable pharmacy resume that presents education, projects, skills, internships and experience accurately."],
  ["/resources/pharmacovigilance-interview-questions/", "Pharmacovigilance Interview Questions", "Review core pharmacovigilance concepts covering ICSR processing, seriousness, expectedness, causality, literature and signal management."],
  ["/resources/starting-medical-writing-career/", "Starting a Medical Writing Career", "Explore medical and scientific writing roles, common document types, essential skills and ways to build a credible portfolio."],
  ["/resources/pharma-interview-preparation/", "Pharma Interview Preparation", "Prepare for interviews in QA, QC, production, regulatory affairs, clinical research and other pharmaceutical functions."],
  ["/resources/pharmaceutical-industry-insights/", "Pharmaceutical Industry Insights", "Explore pharmaceutical functions, evolving skills, technology themes and regulatory developments relevant to career planning."]
];

/* ------------------------------------------------------------------ small helpers */

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const isSlug = s => typeof s === "string" && s.length > 0 && s.length <= 120 && SLUG_RE.test(s);

export function esc(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function isHttps(value) {
  try { return new URL(String(value)).protocol === "https:"; } catch (e) { return false; }
}

function isLinkedInUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && (url.hostname === "linkedin.com" || url.hostname.endsWith(".linkedin.com"));
  } catch (e) { return false; }
}

function isHttpsOrSitePath(value) {
  const v = String(value || "");
  return isHttps(v) || /^\/(?!\/)/.test(v);
}

export function fmtDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

function plainText(s, max) {
  const t = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
}

function jsonLd(obj) {
  // "<" is escaped so the data can never close the script tag.
  return `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, "\\u003c")}</script>`;
}

/* ------------------------------------------------------------------ database access (public, read-only) */

async function rest(env, table, params, opts) {
  const base = (env.SUPABASE_URL || FALLBACK_URL).replace(/\/$/, "");
  const key = env.SUPABASE_ANON_KEY || FALLBACK_KEY;
  const headers = { apikey: key, Accept: "application/json" };
  if (opts && opts.count) headers.Prefer = "count=exact";
  const res = await fetch(`${base}/rest/v1/${table}?${new URLSearchParams(params)}`, { headers });
  if (!res.ok) throw new Error(`Supabase request failed (${res.status})`);
  const data = await res.json();
  let total = null;
  const range = res.headers.get("content-range");
  if (range && range.includes("/")) {
    const n = Number(range.split("/")[1]);
    if (!isNaN(n)) total = n;
  }
  return { data, total };
}

const LIST_COLUMNS = "id,title,slug,content_type,department_slug,summary,thumbnail_url,author,published_at,updated_at";

export async function getCategories(env) {
  const { data } = await rest(env, "content_categories", { select: "category_name,slug,sort_order", order: "sort_order.asc" });
  return data;
}

export async function getArticle(env, slug) {
  const { data } = await rest(env, "content", { select: "*", slug: "eq." + slug, status: "eq.published", limit: "1" });
  return data[0] || null;
}

export async function getReferences(env, contentId) {
  const { data } = await rest(env, "content_references", {
    select: "reference_title,source_name,publication_year,source_url", content_id: "eq." + contentId, order: "sort_order.asc"
  });
  return data;
}

export async function listContent(env, o) {
  const params = { select: LIST_COLUMNS, status: "eq.published", order: "published_at.desc", limit: String(o.limit || 12) };
  if (o.offset) params.offset = String(o.offset);
  if (o.types && o.types.length) params.content_type = "in.(" + o.types.join(",") + ")";
  if (o.dept) params.department_slug = "eq." + o.dept;
  if (o.excludeId) params.id = "neq." + o.excludeId;
  const { data, total } = await rest(env, "content", params, { count: true });
  return { rows: data, total: total == null ? data.length : total };
}

export async function getJobs(env, deptSlug, deptName, limit) {
  const cats = JOB_CATEGORIES[deptSlug] || (deptName ? [deptName] : []);
  const today = new Date().toISOString().slice(0, 10);
  const params = {
    select: "id,job_title,company_name,location,application_deadline,application_url,description,posted_at",
    status: "eq.approved", application_deadline: "gte." + today, order: "posted_at.desc", limit: String(limit || 3)
  };
  if (cats.length) params.category = "in.(" + cats.map(c => '"' + c.replace(/"/g, "") + '"').join(",") + ")";
  else if (deptSlug) return [];
  const { data } = await rest(env, "jobs", params);
  return data;
}

/* ------------------------------------------------------------------ safe HTML for article bodies */

const ALLOWED_TAGS = new Set(["h2", "h3", "h4", "p", "br", "hr", "strong", "b", "em", "i", "u", "s", "sub", "sup", "code",
  "ul", "ol", "li", "blockquote", "a", "img", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption"]);
const DROP_WITH_CONTENT = new Set(["script", "style", "iframe", "object", "embed", "svg", "math", "form", "template", "noscript",
  "textarea", "select", "option", "button", "input", "link", "meta", "base", "title", "head", "audio", "video", "source",
  "canvas", "frame", "frameset", "applet", "portal"]);
const ALLOWED_ATTRS = { a: ["href"], img: ["src", "alt"], td: ["colspan", "rowspan"], th: ["colspan", "rowspan"] };
const ALIGNABLE_TAGS = new Set(["p", "h2", "h3", "h4", "blockquote", "td", "th"]);
const SAFE_HREF = /^(?:https:|mailto:|tel:|\/(?!\/)|#)/i;

/**
 * Second line of defence: the editor already sanitises on save; this strips anything outside
 * a short allow-list again before the HTML reaches a visitor.
 */
export async function sanitizeBody(html) {
  const input = String(html == null ? "" : html);
  const rewriter = new HTMLRewriter()
    .on("*", {
      element(el) {
        let tag = el.tagName.toLowerCase();
        if (DROP_WITH_CONTENT.has(tag)) { el.remove(); return; }
        if (tag === "h1") { el.tagName = "h2"; tag = "h2"; }
        else if (tag === "h5" || tag === "h6") { el.tagName = "h4"; tag = "h4"; }
        if (!ALLOWED_TAGS.has(tag)) { el.removeAndKeepContent(); return; }

        const keep = (ALLOWED_ATTRS[tag] || []).slice();
        if (ALIGNABLE_TAGS.has(tag)) keep.push("align");
        const classes = el.getAttribute("class") || "";
        const alignmentClass = classes.match(/(?:^|\s)ql-align-(left|center|right|justify)(?:\s|$)/);
        if (alignmentClass && ALIGNABLE_TAGS.has(tag) && !el.getAttribute("align")) el.setAttribute("align", alignmentClass[1]);
        for (const [name] of [...el.attributes]) {
          if (!keep.includes(name.toLowerCase())) el.removeAttribute(name);
        }
        if (el.hasAttribute("align") && !/^(left|center|right|justify)$/.test(el.getAttribute("align"))) el.removeAttribute("align");

        if (tag === "a") {
          const href = (el.getAttribute("href") || "").replace(/[\u0000-\u001f\u007f\s]+/g, "");
          if (!SAFE_HREF.test(href)) { el.removeAndKeepContent(); return; }
          el.setAttribute("href", href);
          el.setAttribute("rel", "noopener noreferrer");
          if (/^https:/i.test(href)) el.setAttribute("target", "_blank");
        } else if (tag === "img") {
          const src = (el.getAttribute("src") || "").trim();
          if (!/^https:\/\//i.test(src)) { el.remove(); return; }
          el.setAttribute("src", src);
          el.setAttribute("loading", "lazy");
          el.setAttribute("decoding", "async");
        } else if (tag === "table") {
          el.before('<div class="pc-table-scroll">', { html: true });
          el.after("</div>", { html: true });
        }
      },
      comments(c) { c.remove(); }
    });
  return await rewriter.transform(new Response(input)).text();
}

/* ------------------------------------------------------------------ page shell */

const SITE_NAME = "PharmacyCareers";

function header() {
  return `<a class="skip-link" href="#main">Skip to content</a>
  <header class="site-header">
    <div class="container nav-wrap">
      <a class="brand" href="/" aria-label="PharmacyCareers home"><img src="/pharmacycareers-logo.webp" alt="PharmacyCareers"></a>
      <button class="menu-toggle" type="button" aria-expanded="false" aria-controls="primary-nav" aria-label="Open navigation"><span></span><span></span><span></span></button>
      <nav class="primary-nav" id="primary-nav" aria-label="Primary navigation">
        <a href="/career-hub/">Career Hub</a>
        <a href="/jobs/">Explore Jobs</a>
        <a href="/learning/">Learning Hub</a>
        <a href="/#employers">For Employers</a>
        <a class="nav-post-job" href="/post-job/">Post a Job</a>
        <a href="/#about">About</a>
        <a class="nav-cta" href="/jobs/">Find Opportunities <span aria-hidden="true">↗</span></a>
      </nav>
    </div>
  </header>`;
}

function footer() {
  return `<footer class="site-footer" id="contact">
    <div class="container footer-main">
      <div class="footer-brand"><a href="/" aria-label="PharmacyCareers home"><img src="/pharmacycareers-logo.webp" alt="PharmacyCareers"></a><p>Discover Opportunities. Build Skills. Advance Your Career.</p><a class="footer-email" href="mailto:hr@pharmacycareers.in">hr@pharmacycareers.in</a></div>
      <div class="footer-column"><h3>Explore</h3><a href="/career-hub/">Career Hub</a><a href="/jobs/">Explore Jobs</a><a href="/learning/">Learning Hub</a></div>
      <div class="footer-column"><h3>Information</h3><a href="/about/">About Us</a><a href="/#contact">Contact</a><a href="/privacy-policy/">Privacy Policy</a><a href="/terms/">Terms &amp; Conditions</a><a href="/disclaimer/">Disclaimer</a></div>
    </div>
    <div class="container footer-bottom"><span>© <span id="current-year">${new Date().getFullYear()}</span> PharmacyCareers. All rights reserved.</span><span>Independent platform for pharmacy &amp; life sciences careers in India.</span></div>
  </footer>`;
}

export function page(o) {
  const title = o.title.includes(SITE_NAME) ? o.title : `${o.title} | ${SITE_NAME}`;
  const desc = plainText(o.description || "Pharma & life sciences career information, jobs and learning resources for India.", 300);
  const canonical = SITE + o.path;
  const image = isHttps(o.image) ? o.image : SITE + "/pharmacycareers-logo.webp";
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(desc)}">
  <meta name="robots" content="${o.noindex ? "noindex,follow" : "index,follow"}">
  <meta name="theme-color" content="#12304a">
  <link rel="canonical" href="${esc(canonical)}">
  <link rel="icon" type="image/webp" href="/pharmacycareers-mark.webp">
  <meta property="og:site_name" content="${SITE_NAME}">
  <meta property="og:type" content="${o.ogType || "website"}">
  <meta property="og:title" content="${esc(o.title)}">
  <meta property="og:description" content="${esc(desc)}">
  <meta property="og:url" content="${esc(canonical)}">
  <meta property="og:image" content="${esc(image)}">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="stylesheet" href="/styles.css">
  <link rel="stylesheet" href="/cms-public.css">
  ${(o.jsonld || []).map(jsonLd).join("\n  ")}
</head>
<body class="pc-inner">
  ${header()}
  <main id="main">
${o.main}
  </main>
  ${footer()}
  <script src="/app.js" defer></script>
</body>
</html>`;
  return new Response(html, {
    status: o.status || 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": o.status && o.status !== 200 ? "no-store" : "public, max-age=60" }
  });
}

export function redirect(path, status) {
  return new Response(null, { status: status || 301, headers: { location: SITE + path, "cache-control": "public, max-age=300" } });
}

export function notFoundPage(message) {
  return page({
    title: "Page not found", path: "/", noindex: true, status: 404,
    main: `<div class="container pc-narrow pc-empty-page"><p class="pc-kicker">404</p><h1>This page is not available</h1><p>${esc(message || "The page may have been moved, unpublished or never existed.")}</p><p><a class="button button-primary" href="/learning/">Visit the Learning Hub</a> <a class="button button-secondary" href="/career-hub/">Visit the Career Hub</a></p></div>`
  });
}

export function errorPage() {
  return page({
    title: "Temporarily unavailable", path: "/", noindex: true, status: 503,
    main: `<div class="container pc-narrow pc-empty-page"><p class="pc-kicker">Please try again</p><h1>Content is temporarily unavailable</h1><p>We could not load this page right now. Please try again in a few minutes.</p><p><a class="button button-primary" href="/">Return to the homepage</a></p></div>`
  });
}

/* ------------------------------------------------------------------ building blocks */

function categoryMap(categories) {
  return Object.fromEntries((categories || []).map(c => [c.slug, c.category_name]));
}

function breadcrumb(items) {
  return `<nav class="pc-breadcrumb" aria-label="Breadcrumb">${items.map((it, i) =>
    it.href && i < items.length - 1 ? `<a href="${esc(it.href)}">${esc(it.name)}</a>` : `<span aria-current="page">${esc(it.name)}</span>`
  ).join('<span class="pc-sep" aria-hidden="true">›</span>')}</nav>`;
}

function breadcrumbLd(items) {
  return {
    "@context": "https://schema.org", "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, item: SITE + (it.href || it.path) }))
  };
}

function cardHTML(row, deptNames) {
  const info = TYPE_INFO[row.content_type] || { label: "Article" };
  const dept = row.department_slug ? (deptNames[row.department_slug] || "") : "";
  const media = isHttps(row.thumbnail_url)
    ? `<img src="${esc(row.thumbnail_url)}" alt="" loading="lazy" decoding="async">`
    : `<span class="pc-card-ph">${esc(info.label.toUpperCase())}</span>`;
  return `<a class="pc-card" href="${esc(articlePath(row))}">
      <div class="pc-card-media">${media}</div>
      <div class="pc-card-body"><span class="pc-chip">${esc(info.label)}</span><h3>${esc(row.title)}</h3><p>${esc(plainText(row.summary, 150))}</p>
      <span class="pc-card-meta">${esc([dept, fmtDate(row.published_at)].filter(Boolean).join(" · "))}</span></div></a>`;
}

function cardGrid(rows, deptNames) {
  return `<div class="pc-grid">${rows.map(r => cardHTML(r, deptNames)).join("")}</div>`;
}

function jobsBlock(jobs, heading, allLink) {
  if (!jobs || !jobs.length) return "";
  return `<section class="pc-section" aria-labelledby="pc-jobs-h">
    <div class="pc-section-head"><h2 id="pc-jobs-h">${esc(heading)}</h2><a class="text-link" href="${esc(allLink || "/jobs/")}">View all opportunities →</a></div>
    <div class="pc-jobs">${jobs.map(j => {
      const external = /external opportunity/i.test(j.description || "");
      return `<article class="pc-job">
        <span class="pc-job-label">${external ? "EXTERNAL OPPORTUNITY" : "APPROVED OPPORTUNITY"}</span>
        <h3>${esc(j.job_title)}</h3>
        <div class="pc-job-company">${esc(j.company_name)}</div>
        <div class="pc-job-meta">${esc(j.location || "")}${j.application_deadline ? " · Closes " + esc(fmtDate(j.application_deadline)) : ""}</div>
        ${isHttps(j.application_url) ? `<a class="pc-job-apply" href="${esc(j.application_url)}" target="_blank" rel="noopener noreferrer">Apply Now →</a>` : ""}
      </article>`;
    }).join("")}</div>
    <p class="pc-job-note">Always review the employer, eligibility criteria and original application destination before applying.</p>
  </section>`;
}

function pager(basePath, params, pageNo, totalPages) {
  if (totalPages <= 1) return "";
  const link = (n, label, cls) => {
    const p = new URLSearchParams(params);
    if (n > 1) p.set("page", String(n)); else p.delete("page");
    const qs = p.toString();
    return `<a class="${cls}" href="${basePath}${qs ? "?" + qs : ""}">${label}</a>`;
  };
  return `<nav class="pc-pager" aria-label="Pagination">${pageNo > 1 ? link(pageNo - 1, "← Newer", "button button-secondary") : "<span></span>"}<span>Page ${pageNo} of ${totalPages}</span>${pageNo < totalPages ? link(pageNo + 1, "Older →", "button button-secondary") : "<span></span>"}</nav>`;
}

/* ------------------------------------------------------------------ article page */

export async function renderArticle(env, slug, expectedHub) {
  const row = await getArticle(env, slug);
  if (!row) return notFoundPage("This article is not available. It may have been unpublished or the address may be incorrect.");
  const info = TYPE_INFO[row.content_type];
  if (!info) return notFoundPage();
  if (info.hub !== expectedHub) return redirect(articlePath(row), 301);

  const [categories, refs, body] = await Promise.all([
    getCategories(env).catch(() => []),
    getReferences(env, row.id).catch(() => []),
    sanitizeBody(row.body)
  ]);
  const deptNames = categoryMap(categories);
  const deptName = row.department_slug ? deptNames[row.department_slug] : "";

  // Related articles: same department first, then the same section.
  let related = [];
  try {
    if (row.department_slug) related = (await listContent(env, { dept: row.department_slug, excludeId: row.id, limit: 3 })).rows;
    if (related.length < 3) {
      const more = (await listContent(env, { types: TYPES_BY_HUB[info.hub], excludeId: row.id, limit: 6 })).rows;
      for (const m of more) if (related.length < 3 && !related.some(r => r.id === m.id)) related.push(m);
    }
  } catch (e) { related = []; }
  let jobs = [];
  try { jobs = row.department_slug ? await getJobs(env, row.department_slug, deptName, 3) : await getJobs(env, "", "", 3); } catch (e) { jobs = []; }

  const hub = HUBS[info.hub];
  const crumbs = [{ name: "Home", href: "/" }, { name: hub.name, href: hub.index }];
  if (row.department_slug && deptName) crumbs.push({ name: deptName, href: `/career-hub/${row.department_slug}/` });
  crumbs.push({ name: row.title, href: articlePath(row) });

  const cta = row.cta_text && row.cta_url && isHttpsOrSitePath(row.cta_url)
    ? `<p class="pc-cta-wrap"><a class="button button-primary pc-cta" href="${esc(row.cta_url)}"${/^https:/i.test(row.cta_url) ? ' target="_blank" rel="noopener noreferrer"' : ""}>${esc(row.cta_text)} <span aria-hidden="true">→</span></a></p>` : "";

  const refItems = refs.map(r => {
    const bits = [esc(r.reference_title)];
    const src = [r.source_name ? esc(r.source_name) : "", r.publication_year ? "(" + esc(r.publication_year) + ")" : ""].filter(Boolean).join(" ");
    if (src) bits.push(src);
    let line = bits.join(". ");
    if (isHttps(r.source_url)) line += ` <a href="${esc(r.source_url)}" target="_blank" rel="noopener noreferrer">${esc(r.source_url)}</a>`;
    return `<li>${line}</li>`;
  }).join("");

  const updated = row.updated_at && row.published_at && fmtDate(row.updated_at) !== fmtDate(row.published_at) ? fmtDate(row.updated_at) : "";
  const authorImage = isHttps(row.author_image_url)
    ? `<img class="pc-author-image" src="${esc(row.author_image_url)}" alt="${esc(row.author)}" loading="lazy" decoding="async">`
    : "";
  const authorBio = row.author_bio ? `<p>${esc(row.author_bio)}</p>` : "";
  const authorLinkedIn = isLinkedInUrl(row.author_linkedin_url)
    ? `<a href="${esc(row.author_linkedin_url)}" target="_blank" rel="noopener noreferrer">LinkedIn profile</a>`
    : "";
  const author = row.author
    ? `<aside class="pc-author" aria-label="About the author">${authorImage}<div><span>Written by</span><strong>${esc(row.author)}</strong>${authorBio}${authorLinkedIn}</div></aside>`
    : "";

  const main = `<div class="container pc-article-wrap">
    ${breadcrumb(crumbs)}
    <article class="pc-article">
      <header class="pc-article-head">
        <p class="pc-kicker">${esc(info.label)}${deptName ? ` · <a href="/career-hub/${esc(row.department_slug)}/">${esc(deptName)}</a>` : ""}</p>
        <h1>${esc(row.title)}</h1>
        <p class="pc-summary">${esc(row.summary)}</p>
        ${author}
        <p class="pc-meta">Published <time datetime="${esc(row.published_at)}">${esc(fmtDate(row.published_at))}</time>${updated ? ` · Last updated <time datetime="${esc(row.updated_at)}">${esc(updated)}</time>` : ""}</p>
      </header>
      ${isHttps(row.thumbnail_url) ? `<img class="pc-hero" src="${esc(row.thumbnail_url)}" alt="" decoding="async">` : ""}
      <div class="pc-body">${body}</div>
      ${cta}
      ${refItems ? `<section class="pc-refs" aria-labelledby="pc-refs-h"><h2 id="pc-refs-h">References</h2><ol>${refItems}</ol></section>` : ""}
      <p class="pc-note"><strong>Important:</strong> This content is for general career education. Eligibility, registration and regulatory requirements can vary, so confirm current requirements with the relevant employer or official authority.</p>
    </article>
    ${related.length ? `<section class="pc-section" aria-labelledby="pc-rel-h"><div class="pc-section-head"><h2 id="pc-rel-h">Related articles</h2><a class="text-link" href="${hub.index}">More in the ${esc(hub.name)} →</a></div>${cardGrid(related, deptNames)}</section>` : ""}
    ${jobsBlock(jobs, "Related career opportunities", "/jobs/")}
  </div>`;

  const ld = [{
    "@context": "https://schema.org", "@type": "Article",
    headline: row.title, description: plainText(row.summary, 300),
    datePublished: row.published_at, dateModified: row.updated_at || row.published_at,
    ...(row.author ? { author: {
      "@type": "Person", name: row.author,
      ...(isHttps(row.author_image_url) ? { image: row.author_image_url } : {}),
      ...(row.author_bio ? { description: plainText(row.author_bio, 300) } : {}),
      ...(isLinkedInUrl(row.author_linkedin_url) ? { sameAs: [row.author_linkedin_url] } : {})
    } } : {}),
    ...(isHttps(row.thumbnail_url) ? { image: [row.thumbnail_url] } : {}),
    publisher: { "@type": "Organization", name: SITE_NAME, logo: { "@type": "ImageObject", url: SITE + "/pharmacycareers-logo.webp" } },
    mainEntityOfPage: SITE + articlePath(row)
  }, breadcrumbLd(crumbs.map(c => ({ name: c.name, path: c.href })))];

  return page({
    title: row.title, description: row.summary, path: articlePath(row),
    image: row.thumbnail_url, ogType: "article", jsonld: ld, main
  });
}

/* ------------------------------------------------------------------ hub pages (/learning/, /career-hub/) */

function chips(basePath, current, items, paramName, allLabel, others) {
  const href = value => {
    const p = new URLSearchParams(others);
    if (value) p.set(paramName, value);
    const qs = p.toString();
    return basePath + (qs ? "?" + qs : "");
  };
  return `<div class="pc-chips" role="group" aria-label="${esc(allLabel)}">
    <a class="pc-filter${!current ? " is-active" : ""}" href="${esc(href(""))}">${esc(allLabel)}</a>
    ${items.map(([v, l]) => `<a class="pc-filter${current === v ? " is-active" : ""}" href="${esc(href(v))}"${current === v ? ' aria-current="true"' : ""}>${esc(l)}</a>`).join("")}</div>`;
}

export async function renderHub(env, hubKey, url) {
  const hub = HUBS[hubKey];
  const q = url.searchParams;
  const typeParam = TYPES_BY_HUB[hubKey].includes(q.get("type")) ? q.get("type") : "";
  const categories = await getCategories(env).catch(() => []);
  const deptNames = categoryMap(categories);
  const deptParam = deptNames[q.get("dept")] ? q.get("dept") : "";
  const pageNo = Math.max(1, Math.min(500, parseInt(q.get("page") || "1", 10) || 1));
  const PAGE = 12;

  const { rows, total } = await listContent(env, {
    types: typeParam ? [typeParam] : TYPES_BY_HUB[hubKey], dept: deptParam, limit: PAGE, offset: (pageNo - 1) * PAGE
  });
  const totalPages = Math.max(1, Math.ceil(total / PAGE));
  const filtered = Boolean(typeParam || deptParam || pageNo > 1);

  const typeChips = chips(hub.index, typeParam, TYPES_BY_HUB[hubKey].map(t => [t, TYPE_INFO[t].label]), "type", "All types", deptParam ? { dept: deptParam } : {});
  const deptChips = chips(hub.index, deptParam, categories.map(c => [c.slug, c.category_name]), "dept", "All departments", typeParam ? { type: typeParam } : {});

  const intro = hubKey === "learning"
    ? "Practical, free career resources to understand pharmaceutical functions, prepare for opportunities and develop professional skills."
    : "Career pathways, department guides and industry knowledge to help you understand roles, skills and progression in pharma and life sciences.";

  const deptLinks = hubKey === "career" && !filtered ? `<section class="pc-section" aria-labelledby="pc-dept-h">
      <div class="pc-section-head"><h2 id="pc-dept-h">Explore by department</h2></div>
      <div class="pc-dept-grid">${categories.map(c => `<a class="pc-dept" href="/career-hub/${esc(c.slug)}/"><strong>${esc(c.category_name)}</strong><span>Explore →</span></a>`).join("")}</div>
    </section>` : "";

  const legacy = hubKey === "learning" && !filtered ? `<section class="pc-section" aria-labelledby="pc-legacy-h">
      <div class="pc-section-head"><h2 id="pc-legacy-h">Career guides and resources</h2></div>
      <div class="pc-legacy">${LEGACY_GUIDES.map(([href, t, d]) => `<a class="pc-legacy-item" href="${href}"><strong>${esc(t)}</strong><span>${esc(d)}</span></a>`).join("")}</div>
    </section>` : "";

  const listing = rows.length
    ? cardGrid(rows, deptNames)
    : `<div class="pc-empty"><strong>${filtered ? "No articles match these filters yet." : "New articles are being prepared."}</strong><p>${filtered ? "Try another type or department." : "Published articles will appear here."}</p></div>`;

  const baseParams = {}; if (typeParam) baseParams.type = typeParam; if (deptParam) baseParams.dept = deptParam;

  const main = `<div class="pc-hub-hero"><div class="container">
      ${breadcrumb([{ name: "Home", href: "/" }, { name: hub.name, href: hub.index }])}
      <p class="pc-kicker">${esc(hub.name)}</p><h1>${hubKey === "learning" ? "Knowledge for your career journey" : "Find your direction in pharma &amp; life sciences"}</h1><p class="pc-hero-intro">${esc(intro)}</p>
    </div></div>
    <div class="container pc-hub-wrap">
      ${deptLinks}
      <section class="pc-section" aria-labelledby="pc-latest-h">
        <div class="pc-section-head"><h2 id="pc-latest-h">${filtered ? "Filtered articles" : "Latest articles"}</h2><span class="pc-count">${total} ${total === 1 ? "article" : "articles"}</span></div>
        ${typeChips}${deptChips}
        ${listing}
        ${pager(hub.index, baseParams, pageNo, totalPages)}
      </section>
      ${legacy}
    </div>`;

  return page({
    title: hubKey === "learning" ? "Learning Hub: Pharma & Life Sciences Career Resources" : "Career Hub: Pharma & Life Sciences Career Pathways",
    description: intro, path: hub.index, noindex: filtered, main,
    jsonld: [breadcrumbLd([{ name: "Home", path: "/" }, { name: hub.name, path: hub.index }])]
  });
}

/* ------------------------------------------------------------------ department page (/career-hub/<department>/) */

export async function renderDepartment(env, deptSlug) {
  const categories = await getCategories(env);
  const dept = categories.find(c => c.slug === deptSlug);
  if (!dept) return notFoundPage("We could not find that department.");
  const deptNames = categoryMap(categories);

  const [careerList, learningList, jobs] = await Promise.all([
    listContent(env, { dept: deptSlug, types: TYPES_BY_HUB.career, limit: 12 }),
    listContent(env, { dept: deptSlug, types: TYPES_BY_HUB.learning, limit: 12 }),
    getJobs(env, deptSlug, dept.category_name, 3).catch(() => [])
  ]);
  const hasContent = careerList.rows.length + learningList.rows.length > 0;
  const intro = DEPT_INTRO[deptSlug] || `Career information, learning resources and opportunities in ${dept.category_name}.`;
  const path = `/career-hub/${deptSlug}/`;

  const section = (id, heading, list, moreLink) => list.rows.length
    ? `<section class="pc-section" aria-labelledby="${id}"><div class="pc-section-head"><h2 id="${id}">${esc(heading)}</h2>${list.total > list.rows.length ? `<a class="text-link" href="${moreLink}">View all ${list.total} →</a>` : ""}</div>${cardGrid(list.rows, deptNames)}</section>` : "";

  const main = `<div class="pc-hub-hero"><div class="container">
      ${breadcrumb([{ name: "Home", href: "/" }, { name: "Career Hub", href: "/career-hub/" }, { name: dept.category_name, href: path }])}
      <p class="pc-kicker">Career Hub · Department</p><h1>${esc(dept.category_name)}</h1><p class="pc-hero-intro">${esc(intro)}</p>
    </div></div>
    <div class="container pc-hub-wrap">
      ${section("pc-career-h", "Career pathways and guides", careerList, `/career-hub/?dept=${encodeURIComponent(deptSlug)}`)}
      ${section("pc-learning-h", "Learning resources", learningList, `/learning/?dept=${encodeURIComponent(deptSlug)}`)}
      ${hasContent ? "" : `<div class="pc-empty"><strong>Content for ${esc(dept.category_name)} is being prepared.</strong><p>Published guides and learning resources for this department will appear here.</p></div>`}
      ${jobsBlock(jobs, `${dept.category_name} opportunities`, "/jobs/")}
      <p class="pc-back"><a class="text-link" href="/career-hub/">← All departments</a></p>
    </div>`;

  return page({
    title: `${dept.category_name} Careers: Pathways, Guides and Learning`,
    description: intro, path, noindex: !hasContent, main,
    jsonld: [breadcrumbLd([{ name: "Home", path: "/" }, { name: "Career Hub", path: "/career-hub/" }, { name: dept.category_name, path }])]
  });
}

/* ------------------------------------------------------------------ sitemap of published content */

export async function renderSitemap(env) {
  const xml = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const { data } = await rest(env, "content", {
    select: "slug,content_type,department_slug,updated_at", status: "eq.published", order: "published_at.desc", limit: "1000"
  });
  const urls = [
    { loc: "/learning/" }, { loc: "/career-hub/" }
  ];
  const depts = new Set();
  for (const r of data) {
    if (r.department_slug) depts.add(r.department_slug);
    urls.push({ loc: articlePath(r), lastmod: (r.updated_at || "").slice(0, 10) });
  }
  depts.forEach(d => urls.push({ loc: `/career-hub/${d}/` }));
  const body = urls.map(u => `  <url><loc>${xml(SITE + u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ""}</url>`).join("\n");
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`, {
    headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=300" }
  });
}
