/*
 * PharmacyCareers admin - Content Management module.
 * Loaded after admin/admin.js. It reuses admin.js's Supabase client and administrator
 * session (window.PCAdmin) and starts when admin.js announces "pc:admin-ready".
 * Access is enforced by Supabase RLS (public.is_admin()); nothing here is a security boundary.
 */
(() => {
  "use strict";

  const S = window.PCSanitize;
  const $ = id => document.getElementById(id);
  const esc = S.escapeHTML;

  const TYPES = [
    ["career-pathway", "Career Pathway"],
    ["technical-article", "Technical Article"],
    ["career-guide", "Career Guide"],
    ["interview-preparation", "Interview Preparation"],
    ["industry-knowledge", "Industry Knowledge"],
    ["learning-resource", "Learning Resource"],
    ["educational-article", "Educational Article"],
    ["practical-exercise", "Practical Exercise"]
  ];
  const TYPE_LABEL = Object.fromEntries(TYPES);
  const STATUS_LABEL = { draft: "Draft", published: "Published", unpublished: "Unpublished", archived: "Archived" };

  const BUCKET = "cms-media";
  const PAGE_SIZE = 10;
  const MEDIA_PAGE = 48;
  const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
  const MAX_ORIGINAL_BYTES = 10 * 1024 * 1024;
  const MAX_FINAL_BYTES = 2 * 1024 * 1024;
  const MAX_IMAGE_WIDTH = 1600;
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  let db = null;
  let started = false;
  let suppressHash = false;
  let lastHash = "";
  let categories = [];
  let categoryName = {};

  const list = { page: 1, q: "", type: "", dept: "", status: "", sort: "updated_desc", seq: 0, total: 0 };
  const ed = {
    id: null, row: null, quill: null, refs: [], removedRefIds: [],
    thumb: "", authorImage: "", selectedImageIndex: null, selectedImageNode: null,
    slugTouched: false, dirty: false, busy: false, loading: false, seq: 0, slugSeq: 0
  };
  const media = { offset: 0, done: false, seq: 0 };
  let pickState = null;
  let cropState = null;

  /* ------------------------------------------------------------------ helpers */

  function setMsg(id, text, kind) {
    const el = $(id);
    if (!el) return;
    el.textContent = text || "";
    el.classList.remove("ok", "err");
    if (kind) el.classList.add(kind);
  }

  function fmtDate(iso, withTime) {
    if (!iso) return "–";
    const d = new Date(iso);
    if (isNaN(d)) return "–";
    const o = { day: "2-digit", month: "short", year: "numeric" };
    if (withTime) { o.hour = "2-digit"; o.minute = "2-digit"; }
    return d.toLocaleString("en-IN", o);
  }

  function slugify(s) {
    return String(s || "")
      .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/&/g, " and ")
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
      .slice(0, 100).replace(/-+$/, "");
  }

  function friendlyError(err) {
    const m = (err && err.message) || String(err);
    const code = err && err.code;
    if (code === "23505") return "That URL slug is already used by another item. Please choose a different slug.";
    if (code === "23514") {
      if (/publish_requires/.test(m)) return "Cannot publish yet: summary, main content and author are all required.";
      if (/cta_pair/.test(m)) return "Enter both the CTA button text and the CTA URL, or leave both empty.";
      return "One of the values is not allowed: " + m;
    }
    if (code === "42703" || code === "PGRST204") return "The author profile fields are not in the database yet. Run supabase-author-profile-migration.sql in the Supabase SQL Editor, then try again.";
    if (code === "42501" || /row-level security|permission denied/i.test(m)) return "Permission denied. Your session may have expired - please sign in again.";
    if (code === "42P01" || /does not exist|schema cache/i.test(m)) return "The content tables were not found. Check that the CMS database migration has been applied.";
    if (/Failed to fetch|NetworkError/i.test(m)) return "Network problem. Check your connection and try again.";
    return m;
  }

  function confirmAction(text, okLabel, title, danger) {
    return new Promise(resolve => {
      const d = $("confirmDialog");
      $("confirmText").textContent = text;
      $("confirmTitle").textContent = title || "Please confirm";
      const ok = $("confirmOk");
      ok.textContent = okLabel || "Confirm";
      ok.className = danger === false ? "" : "danger";
      d.returnValue = "";
      d.addEventListener("close", () => resolve(d.returnValue === "ok"), { once: true });
      d.showModal();
    });
  }

  function publicUrl(name) {
    return db.storage.from(BUCKET).getPublicUrl(name).data.publicUrl;
  }

  function isEmptyBody(html) {
    if (!html || !String(html).trim()) return true;
    const t = document.createElement("template");
    t.innerHTML = html;
    return !t.content.textContent.trim() && !t.content.querySelector("img,table");
  }

  function missingForPublish(v) {
    const m = [];
    if (!(v.title || "").trim()) m.push("title");
    if (!v.slug) m.push("URL slug");
    if (!v.content_type) m.push("content type");
    if (!(v.summary || "").trim()) m.push("short summary");
    if (isEmptyBody(v.body)) m.push("main content");
    if (!(v.author || "").trim()) m.push("author");
    return m;
  }

  /* ------------------------------------------------------------------ routing */

  function currentRoute() {
    const p = (location.hash || "").replace(/^#\/?/, "").split("/").filter(Boolean);
    if (!p.length) return { view: "dashboard" };
    if (p[0] === "content") {
      if (p[1] === "new") return { view: "editor", id: null };
      if (p[1] === "edit" && UUID_RE.test(p[2] || "")) return { view: "editor", id: p[2] };
      return { view: "content" };
    }
    if (["dashboard", "jobs", "submissions", "media", "settings"].includes(p[0])) return { view: p[0] };
    return { view: "dashboard" };
  }

  function editorVisible() {
    return !$("view-editor").classList.contains("hidden");
  }

  async function route() {
    if (!started || !db) return;
    const r = currentRoute();
    document.querySelectorAll(".view").forEach(v => v.classList.add("hidden"));
    $("view-" + r.view).classList.remove("hidden");

    const navKey = r.view === "editor" ? "content" : r.view;
    document.querySelectorAll("[data-nav]").forEach(a => {
      const active = a.dataset.nav === navKey;
      a.classList.toggle("active", active);
      if (active) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    window.scrollTo(0, 0);

    if (r.view === "dashboard") loadDashboard();
    else if (r.view === "submissions") loadSubmissions();
    else if (r.view === "content") loadContentList();
    else if (r.view === "editor") openEditor(r.id);
    else if (r.view === "media") loadMedia(true);
    else if (r.view === "settings") renderSettings();
  }

  function onHashChange() {
    if (!started) return;
    if (suppressHash) { suppressHash = false; return; }
    if (ed.dirty && editorVisible()) {
      if (!window.confirm("You have unsaved changes. Leave this page and discard them?")) {
        suppressHash = true;
        location.hash = lastHash;
        return;
      }
      ed.dirty = false;
    }
    lastHash = location.hash;
    route();
  }

  /* ------------------------------------------------------------------ start / stop */

  async function init() {
    if (!window.PCAdmin) return;
    db = window.PCAdmin.getDb();
    $("appMain").classList.add("is-dashboard");

    if (!started) {
      started = true;
      bindContentList();
      bindEditor();
      bindMedia();
      $("refreshSubs").addEventListener("click", loadSubmissions);
      window.addEventListener("hashchange", onHashChange);
      window.addEventListener("beforeunload", e => {
        if (ed.dirty && editorVisible()) { e.preventDefault(); e.returnValue = ""; }
      });
    }
    await loadCategories();
    lastHash = location.hash;
    route();
  }

  function onSignOut() {
    ed.dirty = false;
    $("appMain").classList.remove("is-dashboard");
    try { history.replaceState(null, "", location.pathname); } catch (e) { /* ignore */ }
  }

  document.addEventListener("pc:admin-ready", init);
  document.addEventListener("pc:admin-signout", onSignOut);

  /* ------------------------------------------------------------------ categories */

  async function loadCategories() {
    const { data, error } = await db.from("content_categories").select("category_name,slug,sort_order").order("sort_order", { ascending: true });
    if (error) {
      console.error("Categories error:", error);
      setMsg("dashMsg", "Could not load departments: " + friendlyError(error), "err");
      return;
    }
    categories = data || [];
    categoryName = Object.fromEntries(categories.map(c => [c.slug, c.category_name]));
    const opts = categories.map(c => `<option value="${esc(c.slug)}">${esc(c.category_name)}</option>`).join("");
    $("fDept").innerHTML = '<option value="">All departments</option><option value="__general">General (none)</option>' + opts;
    $("cDept").innerHTML = '<option value="">General (no department)</option>' + opts;
    $("fDept").value = list.dept;
  }

  /* ------------------------------------------------------------------ dashboard / submissions / settings */

  async function loadDashboard() {
    setMsg("dashMsg", "");
    const statuses = ["published", "draft", "unpublished", "archived"];
    const ids = { published: "tilePublished", draft: "tileDraft", unpublished: "tileUnpublished", archived: "tileArchived" };
    try {
      const results = await Promise.all(statuses.map(s => db.from("content").select("id", { count: "exact", head: true }).eq("status", s)));
      results.forEach((res, i) => {
        if (res.error) throw res.error;
        $(ids[statuses[i]]).textContent = String(res.count ?? 0);
      });
    } catch (error) {
      console.error("Dashboard error:", error);
      setMsg("dashMsg", "Could not load content counts: " + friendlyError(error), "err");
    }
    try {
      const { count, error } = await db.from("jobs").select("id", { count: "exact", head: true });
      if (error) throw error;
      $("tileJobs").textContent = String(count ?? 0);
    } catch (error) {
      console.error("Job count error:", error);
      $("tileJobs").textContent = "–";
    }
  }

  async function loadSubmissions() {
    const body = $("submissionRows");
    body.innerHTML = '<tr><td colspan="5">Loading…</td></tr>';
    const { data, error } = await db.from("job_submissions")
      .select("id,job_title,company_name,category,status,submitted_at,application_url")
      .order("submitted_at", { ascending: false }).limit(100);
    if (error) {
      console.error("Submissions error:", error);
      body.innerHTML = `<tr><td colspan="5">${esc(friendlyError(error))}</td></tr>`;
      return;
    }
    if (!data || !data.length) { body.innerHTML = '<tr><td colspan="5">No employer submissions yet.</td></tr>'; return; }
    body.innerHTML = data.map(s => `<tr>
      <td>${esc(fmtDate(s.submitted_at))}</td>
      <td><strong>${esc(s.job_title)}</strong><br>${esc(s.company_name)}</td>
      <td>${esc(s.category)}</td>
      <td>${esc(s.status)}</td>
      <td>${S.isHttpsUrl(s.application_url) ? `<a href="${esc(s.application_url)}" target="_blank" rel="noopener noreferrer">Open link</a>` : "–"}</td>
    </tr>`).join("");
  }

  function renderSettings() {
    const u = window.PCAdmin && window.PCAdmin.getUser();
    $("setEmail").textContent = u ? u.email : "";
    $("setDepts").textContent = categories.map(c => c.category_name).join(" · ") || "No departments found.";
  }

  /* ------------------------------------------------------------------ content list */

  function bindContentList() {
    let timer = null;
    $("fSearch").addEventListener("input", e => {
      clearTimeout(timer);
      timer = setTimeout(() => { list.q = e.target.value; list.page = 1; loadContentList(); }, 300);
    });
    [["fType", "type"], ["fDept", "dept"], ["fStatus", "status"], ["fSort", "sort"]].forEach(([id, key]) => {
      $(id).addEventListener("change", e => { list[key] = e.target.value; list.page = 1; loadContentList(); });
    });
    $("pagePrev").addEventListener("click", () => { if (list.page > 1) { list.page--; loadContentList(); } });
    $("pageNext").addEventListener("click", () => {
      if (list.page * PAGE_SIZE < list.total) { list.page++; loadContentList(); }
    });
    $("contentRows").addEventListener("click", onRowAction);
  }

  async function loadContentList() {
    const body = $("contentRows");
    const seq = ++list.seq;
    body.innerHTML = '<tr><td colspan="8">Loading…</td></tr>';

    let q = db.from("content")
      .select("id,title,slug,content_type,department_slug,author,status,thumbnail_url,updated_at", { count: "exact" });
    if (list.type) q = q.eq("content_type", list.type);
    if (list.dept === "__general") q = q.is("department_slug", null);
    else if (list.dept) q = q.eq("department_slug", list.dept);
    if (list.status) q = q.eq("status", list.status);
    const term = list.q.replace(/[,()%*\\]/g, " ").trim();
    if (term) q = q.or(`title.ilike.%${term}%,slug.ilike.%${term}%,author.ilike.%${term}%`);

    if (list.sort === "updated_asc") q = q.order("updated_at", { ascending: true });
    else if (list.sort === "title_asc") q = q.order("title", { ascending: true });
    else q = q.order("updated_at", { ascending: false });

    const from = (list.page - 1) * PAGE_SIZE;
    const { data, error, count } = await q.range(from, from + PAGE_SIZE - 1);
    if (seq !== list.seq) return; // a newer request replaced this one

    if (error) {
      console.error("Content list error:", error);
      body.innerHTML = `<tr><td colspan="8">${esc(friendlyError(error))}</td></tr>`;
      $("pagerInfo").textContent = "";
      return;
    }

    list.total = count || 0;
    const rows = data || [];
    if (!rows.length) {
      body.innerHTML = `<tr><td colspan="8">${list.total === 0 && !term && !list.type && !list.dept && !list.status
        ? 'No content yet. Click “Create new content” to start.'
        : "No content matches your search or filters."}</td></tr>`;
    } else {
      body.innerHTML = rows.map(rowHTML).join("");
    }
    const pages = Math.max(1, Math.ceil(list.total / PAGE_SIZE));
    $("pagerInfo").textContent = list.total
      ? `Showing ${from + 1}–${from + rows.length} of ${list.total} · Page ${list.page} of ${pages}`
      : "";
    $("pagePrev").disabled = list.page <= 1;
    $("pageNext").disabled = list.page >= pages;
  }

  function rowHTML(r) {
    const thumb = S.isHttpsUrl(r.thumbnail_url)
      ? `<img class="thumb" src="${esc(r.thumbnail_url)}" alt="" loading="lazy">`
      : '<div class="thumb-empty" aria-hidden="true"></div>';
    const id = esc(r.id);
    const isPub = r.status === "published";
    return `<tr>
      <td>${thumb}</td>
      <td class="cell-title"><strong>${esc(r.title)}</strong><small>/${esc(r.slug)}</small></td>
      <td>${esc(TYPE_LABEL[r.content_type] || r.content_type)}</td>
      <td>${esc(r.department_slug ? (categoryName[r.department_slug] || r.department_slug) : "General")}</td>
      <td>${esc(r.author || "–")}</td>
      <td><span class="badge ${esc(r.status)}">${esc(STATUS_LABEL[r.status] || r.status)}</span></td>
      <td>${esc(fmtDate(r.updated_at, true))}</td>
      <td><div class="actions">
        <button type="button" class="secondary btn-sm" data-act="edit" data-id="${id}">Edit</button>
        <button type="button" class="secondary btn-sm" data-act="preview" data-id="${id}">Preview</button>
        ${isPub
          ? `<button type="button" class="secondary btn-sm" data-act="unpublish" data-id="${id}">Unpublish</button>`
          : `<button type="button" class="btn-sm" data-act="publish" data-id="${id}">Publish</button>`}
        ${r.status !== "archived" ? `<button type="button" class="secondary btn-sm" data-act="archive" data-id="${id}">Archive</button>` : ""}
        <button type="button" class="danger btn-sm" data-act="delete" data-id="${id}" data-title="${esc(r.title)}">Delete</button>
      </div></td>
    </tr>`;
  }

  async function fetchFull(id) {
    const [c, r] = await Promise.all([
      db.from("content").select("*").eq("id", id).single(),
      db.from("content_references").select("*").eq("content_id", id).order("sort_order", { ascending: true })
    ]);
    if (c.error) throw c.error;
    if (r.error) throw r.error;
    return { row: c.data, refs: r.data || [] };
  }

  async function setStatus(id, status) {
    const { error } = await db.from("content").update({ status }).eq("id", id).select("id,status").single();
    if (error) throw error;
  }

  async function onRowAction(e) {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const id = btn.dataset.id;
    const act = btn.dataset.act;
    setMsg("listMsg", "");

    if (act === "edit") { location.hash = "#content/edit/" + id; return; }

    btn.disabled = true;
    try {
      if (!await window.PCAdmin.verifyAdmin()) throw new Error("Administrator session expired. Please sign in again.");

      if (act === "preview") {
        const { row, refs } = await fetchFull(id);
        openPreview(row, refs, true);
      } else if (act === "publish") {
        const { row } = await fetchFull(id);
        const missing = missingForPublish(row);
        if (missing.length) {
          setMsg("listMsg", `Cannot publish “${row.title}” yet. Open it in the editor and complete: ${missing.join(", ")}.`, "err");
        } else {
          await setStatus(id, "published");
          setMsg("listMsg", `“${row.title}” is now published.`, "ok");
          await loadContentList();
        }
      } else if (act === "unpublish") {
        await setStatus(id, "unpublished");
        setMsg("listMsg", "Content unpublished. It is no longer visible to the public.", "ok");
        await loadContentList();
      } else if (act === "archive") {
        if (await confirmAction("Archive this content? It will be hidden from the public but stay available here.", "Archive", "Archive content", false)) {
          await setStatus(id, "archived");
          setMsg("listMsg", "Content archived.", "ok");
          await loadContentList();
        }
      } else if (act === "delete") {
        const ok = await confirmAction(
          `Permanently delete “${btn.dataset.title}” and its references? This cannot be undone. Uploaded images are not deleted.`,
          "Delete permanently", "Delete content", true);
        if (ok) {
          const { data, error } = await db.from("content").delete().eq("id", id).select("id");
          if (error) throw error;
          if (!data || !data.length) throw new Error("Nothing was deleted. Check your administrator permissions.");
          setMsg("listMsg", "Content deleted.", "ok");
          if (list.page > 1 && (list.page - 1) * PAGE_SIZE >= list.total - 1) list.page--;
          await loadContentList();
        }
      }
    } catch (error) {
      console.error("Row action error:", error);
      setMsg("listMsg", friendlyError(error), "err");
    } finally {
      btn.disabled = false;
    }
  }

  /* ------------------------------------------------------------------ preview */

  function articleHTML(v, refs, status) {
    const typeLabel = TYPE_LABEL[v.content_type] || "Content";
    const dept = v.department_slug ? (categoryName[v.department_slug] || "") : "";
    const when = v.published_at ? "Published " + fmtDate(v.published_at) : "Publication date is set when you publish";
    const updated = v.updated_at ? " · Last updated " + fmtDate(v.updated_at) : "";
    const refItems = (refs || []).map(r => {
      const parts = [];
      parts.push(esc(r.reference_title));
      const src = [r.source_name ? esc(r.source_name) : "", r.publication_year ? "(" + esc(r.publication_year) + ")" : ""].filter(Boolean).join(" ");
      if (src) parts.push(src);
      let line = parts.join(". ");
      if (S.isHttpsUrl(r.source_url)) line += ` <a href="${esc(r.source_url)}" target="_blank" rel="noopener noreferrer">${esc(r.source_url)}</a>`;
      return `<li>${line}</li>`;
    }).join("");
    const cta = v.cta_text && v.cta_url && S.isHttpsOrSitePath(v.cta_url)
      ? `<a class="pc-cta" href="${esc(v.cta_url)}"${/^https:/i.test(v.cta_url) ? ' target="_blank" rel="noopener noreferrer"' : ""}>${esc(v.cta_text)}</a>` : "";
    const author = authorHTML(v);

    return `<div class="pc-article">
      <div class="preview-banner">Preview only. This content is <strong>${esc(STATUS_LABEL[status] || status)}</strong>; only published content is visible to the public. Related articles and related jobs are added automatically on the public page.</div>
      <div class="pc-kicker">${esc(typeLabel)}${dept ? " · " + esc(dept) : ""}</div>
      <h1>${esc(v.title || "Untitled")}</h1>
      ${v.summary ? `<p class="pc-summary">${esc(v.summary)}</p>` : ""}
      ${author}
      <div class="pc-meta">${esc(when)}${esc(updated)}</div>
      ${S.isHttpsUrl(v.thumbnail_url) ? `<img class="pc-hero" src="${esc(v.thumbnail_url)}" alt="">` : ""}
      <div class="pc-body">${S.sanitizeHTML(v.body || "")}</div>
      ${cta}
      ${refItems ? `<section class="pc-refs"><h2>References</h2><ol>${refItems}</ol></section>` : ""}
    </div>`;
  }

  function isLinkedInUrl(value) {
    try {
      const url = new URL(String(value));
      return url.protocol === "https:" && (url.hostname === "linkedin.com" || url.hostname.endsWith(".linkedin.com"));
    } catch (e) { return false; }
  }

  function authorHTML(v) {
    if (!v.author) return "";
    const image = S.isHttpsUrl(v.author_image_url)
      ? `<img class="pc-author-image" src="${esc(v.author_image_url)}" alt="${esc(v.author)}" loading="lazy">`
      : "";
    const bio = v.author_bio ? `<p>${esc(v.author_bio)}</p>` : "";
    const linkedin = isLinkedInUrl(v.author_linkedin_url)
      ? `<a href="${esc(v.author_linkedin_url)}" target="_blank" rel="noopener noreferrer">LinkedIn profile</a>`
      : "";
    return `<aside class="pc-author" aria-label="About the author">${image}<div><span>Written by</span><strong>${esc(v.author)}</strong>${bio}${linkedin}</div></aside>`;
  }

  function openPreview(row, refs) {
    $("previewBody").innerHTML = articleHTML(row, refs, row.status || "draft");
    $("previewDialog").showModal();
  }

  /* ------------------------------------------------------------------ editor */

  function bindEditor() {
    const form = $("contentForm");

    form.addEventListener("submit", e => { e.preventDefault(); saveContent(null); });
    $("publishContentBtn").addEventListener("click", () => saveContent("published"));
    $("previewBtn").addEventListener("click", previewCurrent);
    form.addEventListener("input", markDirty);
    form.addEventListener("change", markDirty);

    $("cTitle").addEventListener("input", () => {
      if (!ed.slugTouched) { $("cSlug").value = slugify($("cTitle").value); scheduleSlugCheck(); }
    });
    $("cSlug").addEventListener("input", () => { ed.slugTouched = true; scheduleSlugCheck(); });
    $("cSlug").addEventListener("blur", () => { $("cSlug").value = slugify($("cSlug").value); checkSlug(); });
    $("cSummary").addEventListener("input", updateSummaryCount);
    $("cStatus").addEventListener("change", () => updateBadge($("cStatus").value));

    $("thumbChoose").addEventListener("click", async () => {
      const pick = await openMediaPicker({ mode: "thumb" });
      if (pick) { ed.thumb = pick.url; renderThumb(); markDirty(); }
    });
    $("thumbRemove").addEventListener("click", () => { ed.thumb = ""; renderThumb(); markDirty(); });
    $("authorImageChoose").addEventListener("click", async () => {
      const pick = await openMediaPicker({ mode: "author" });
      if (pick) { ed.authorImage = pick.url; renderAuthorImage(); markDirty(); }
    });
    $("authorImageRemove").addEventListener("click", () => { ed.authorImage = ""; renderAuthorImage(); markDirty(); });

    $("addRefBtn").addEventListener("click", () => {
      ed.refs.push({ reference_title: "", source_name: "", publication_year: "", source_url: "" });
      renderRefs();
      markDirty();
      const items = $("refsList").querySelectorAll(".ref-item");
      const last = items[items.length - 1];
      if (last) last.querySelector("input").focus();
    });
    const refsList = $("refsList");
    refsList.addEventListener("input", e => {
      const item = e.target.closest(".ref-item");
      if (!item || !e.target.dataset.f) return;
      ed.refs[Number(item.dataset.i)][e.target.dataset.f] = e.target.value;
    });
    refsList.addEventListener("click", e => {
      const btn = e.target.closest("button[data-ref-act]");
      if (!btn) return;
      const i = Number(btn.closest(".ref-item").dataset.i);
      const act = btn.dataset.refAct;
      if (act === "remove") {
        const [gone] = ed.refs.splice(i, 1);
        if (gone && gone.id) ed.removedRefIds.push(gone.id);
      } else if (act === "up" && i > 0) {
        [ed.refs[i - 1], ed.refs[i]] = [ed.refs[i], ed.refs[i - 1]];
      } else if (act === "down" && i < ed.refs.length - 1) {
        [ed.refs[i + 1], ed.refs[i]] = [ed.refs[i], ed.refs[i + 1]];
      }
      renderRefs();
      markDirty();
    });

    $("previewClose").addEventListener("click", () => $("previewDialog").close());
    $("cropClose").addEventListener("click", () => $("imageCropDialog").close());
    $("imageCropDialog").addEventListener("close", () => {
      if (cropState && cropState.bitmap && cropState.bitmap.close) cropState.bitmap.close();
      cropState = null;
      $("cropClose").disabled = false;
      $("cropApplyBtn").disabled = false;
    });
    $("imageCropDialog").addEventListener("cancel", e => {
      if (cropState && cropState.busy) e.preventDefault();
    });
    $("cropRatio").addEventListener("change", drawCropPreview);
    $("cropZoom").addEventListener("input", drawCropPreview);
    bindCropCanvas();
    $("cropApplyBtn").addEventListener("click", applyImageCrop);
  }

  function markDirty() {
    if (!ed.loading) ed.dirty = true;
  }

  function ensureQuill() {
    if (ed.quill) return true;
    if (!window.Quill) return false;
    const Quill = window.Quill;
    ed.quill = new Quill("#editor", {
      theme: "snow",
      placeholder: "Write your article here…",
      modules: {
        table: true,
        history: { delay: 800, maxStack: 200, userOnly: true },
        toolbar: { container: "#editorToolbar", handlers: { image: onImageButton } }
      }
    });
    ed.quill.on("text-change", (delta, old, source) => { if (source === "user") markDirty(); });
    ed.quill.root.addEventListener("click", e => {
      const image = e.target.closest("img");
      if (image && ed.quill.root.contains(image)) {
        const blot = Quill.find(image);
        if (blot) {
          ed.selectedImageIndex = ed.quill.getIndex(blot);
          ed.selectedImageNode = image;
          ed.quill.setSelection(ed.selectedImageIndex, 0, "silent");
          updateImageTools();
          return;
        }
      }
      clearSelectedImage();
    });

    $("edUndo").addEventListener("click", () => ed.quill.history.undo());
    $("edRedo").addEventListener("click", () => ed.quill.history.redo());
    $("edImageTools").addEventListener("mousedown", e => e.preventDefault());
    $("edImageTools").addEventListener("click", e => {
      const align = e.target.closest("button[data-image-align]");
      if (align) {
        alignSelectedImage(align.dataset.imageAlign);
        return;
      }
      const action = e.target.closest("button[data-image-act]");
      if (!action) return;
      if (action.dataset.imageAct === "crop") openCropSelectedImage();
      if (action.dataset.imageAct === "remove") removeSelectedImage();
    });
    $("edTable").addEventListener("change", e => {
      const action = e.target.value;
      e.target.value = "";
      if (!action) return;
      try {
        ed.quill.focus();
        if (!ed.quill.getSelection()) ed.quill.setSelection(Math.max(0, ed.quill.getLength() - 1), 0);
        const t = ed.quill.getModule("table");
        ({
          insert: () => t.insertTable(3, 3),
          rowBelow: () => t.insertRowBelow(),
          colRight: () => t.insertColumnRight(),
          delRow: () => t.deleteRow(),
          delCol: () => t.deleteColumn(),
          delTable: () => t.deleteTable()
        })[action]();
        markDirty();
      } catch (err) {
        console.error("Table action error:", err);
        setMsg("editorMsg", "Click inside a table cell first, then choose the table action.", "err");
      }
    });
    return true;
  }

  async function onImageButton() {
    const q = ed.quill;
    const range = q.getSelection(true);
    const pick = await openMediaPicker({ mode: "body" });
    if (!pick) return;
    const Delta = window.Quill.import("delta");
    const attrs = pick.alt ? { alt: pick.alt } : {};
    q.updateContents(new Delta().retain(range.index).delete(range.length).insert({ image: pick.url }, attrs), "user");
    const inserted = q.getLeaf(range.index);
    if (inserted && inserted[0] && inserted[0].domNode.tagName === "IMG") {
      ed.selectedImageIndex = range.index;
      ed.selectedImageNode = inserted[0].domNode;
      updateImageTools();
    }
    q.setSelection(range.index + 1, 0);
  }

  function clearSelectedImage() {
    if (ed.selectedImageNode) ed.selectedImageNode.classList.remove("pc-image-selected");
    ed.selectedImageNode = null;
    ed.selectedImageIndex = null;
    $("edImageTools").classList.add("hidden");
  }

  function updateImageTools() {
    const q = ed.quill;
    const index = ed.selectedImageIndex;
    if (!q || index == null) { clearSelectedImage(); return; }
    const result = q.getLeaf(index);
    const blot = result && result[0];
    if (!blot || !blot.domNode || blot.domNode.tagName !== "IMG") { clearSelectedImage(); return; }
    if (ed.selectedImageNode && ed.selectedImageNode !== blot.domNode) ed.selectedImageNode.classList.remove("pc-image-selected");
    ed.selectedImageNode = blot.domNode;
    ed.selectedImageNode.classList.add("pc-image-selected");
    $("edImageTools").classList.remove("hidden");
    const formats = q.getFormat(index, 1);
    const alignment = formats.align || "left";
    $("edImageTools").querySelectorAll("[data-image-align]").forEach(button => {
      const active = button.dataset.imageAlign === alignment;
      button.setAttribute("aria-pressed", String(active));
      button.classList.toggle("is-active", active);
    });
  }

  function alignSelectedImage(alignment) {
    if (ed.selectedImageIndex == null || !["left", "center", "right"].includes(alignment)) return;
    ed.quill.formatLine(ed.selectedImageIndex, 1, "align", alignment === "left" ? false : alignment, "user");
    updateImageTools();
  }

  function removeSelectedImage() {
    if (ed.selectedImageIndex == null) return;
    const index = ed.selectedImageIndex;
    ed.quill.deleteText(index, 1, "user");
    clearSelectedImage();
  }

  function selectedImage() {
    const q = ed.quill;
    if (!q) return null;
    const range = q.getSelection();
    const indexes = ed.selectedImageIndex != null
      ? [ed.selectedImageIndex]
      : range ? [range.index, range.index - 1].filter(index => index >= 0) : [];
    for (const index of indexes) {
      const result = q.getLeaf(index);
      const blot = result && result[0];
      if (blot && blot.domNode && blot.domNode.tagName === "IMG") {
        return { index: q.getIndex(blot), image: blot.domNode };
      }
    }
    return null;
  }

  async function openCropSelectedImage() {
    const selected = selectedImage();
    if (!selected) {
      setMsg("editorMsg", "Select an image in the article before choosing Crop image.", "err");
      return;
    }
    const state = { index: selected.index, alt: selected.image.getAttribute("alt") || "", bitmap: null, centerX: 0, centerY: 0, dragging: false, busy: false };
    cropState = state;
    $("cropRatio").value = "16:9";
    $("cropZoom").value = "1";
    $("cropApplyBtn").disabled = true;
    setMsg("cropMsg", "Loading image…");
    $("imageCropDialog").showModal();
    try {
      const response = await fetch(selected.image.src, { mode: "cors" });
      if (!response.ok) throw new Error("The selected image could not be loaded.");
      if (cropState !== state) return;
      const bitmap = await createImageBitmap(await response.blob());
      if (cropState !== state) { if (bitmap.close) bitmap.close(); return; }
      state.bitmap = bitmap;
      state.centerX = bitmap.width / 2;
      state.centerY = bitmap.height / 2;
      $("cropApplyBtn").disabled = false;
      $("cropClose").disabled = false;
      setMsg("cropMsg", "");
      drawCropPreview();
    } catch (error) {
      if (cropState !== state) return;
      console.error("Crop image load error:", error);
      $("cropClose").disabled = false;
      setMsg("cropMsg", "Could not load this image for cropping: " + friendlyError(error), "err");
    }
  }

  function getCropBounds() {
    const state = cropState;
    const bitmap = state && state.bitmap;
    if (!bitmap) return null;
    const ratioValue = $("cropRatio").value;
    const aspect = ratioValue === "original"
      ? bitmap.width / bitmap.height
      : Number(ratioValue.split(":")[0]) / Number(ratioValue.split(":")[1]);
    const zoom = Number($("cropZoom").value) || 1;
    const baseWidth = Math.min(bitmap.width, bitmap.height * aspect);
    const baseHeight = baseWidth / aspect;
    const width = baseWidth / zoom;
    const height = baseHeight / zoom;
    state.centerX = Math.max(width / 2, Math.min(bitmap.width - width / 2, state.centerX));
    state.centerY = Math.max(height / 2, Math.min(bitmap.height - height / 2, state.centerY));
    return { x: state.centerX - width / 2, y: state.centerY - height / 2, width, height, aspect };
  }

  function drawCropPreview() {
    const bounds = getCropBounds();
    if (!bounds) return;
    const canvas = $("cropCanvas");
    const previewWidth = Math.min(640, Math.round(420 * bounds.aspect));
    const previewHeight = Math.min(420, Math.round(previewWidth / bounds.aspect));
    canvas.width = previewWidth;
    canvas.height = previewHeight;
    canvas.style.aspectRatio = bounds.aspect;
    canvas.getContext("2d").drawImage(cropState.bitmap, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, previewWidth, previewHeight);
  }

  function bindCropCanvas() {
    const canvas = $("cropCanvas");
    canvas.addEventListener("pointerdown", e => {
      if (!cropState || !cropState.bitmap) return;
      cropState.dragging = true;
      cropState.lastX = e.clientX;
      cropState.lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    canvas.addEventListener("pointermove", e => {
      if (!cropState || !cropState.dragging) return;
      const bounds = getCropBounds();
      cropState.centerX -= (e.clientX - cropState.lastX) * bounds.width / Math.max(1, canvas.clientWidth);
      cropState.centerY -= (e.clientY - cropState.lastY) * bounds.height / Math.max(1, canvas.clientHeight);
      cropState.lastX = e.clientX;
      cropState.lastY = e.clientY;
      drawCropPreview();
    });
    canvas.addEventListener("pointerup", () => { if (cropState) cropState.dragging = false; });
    canvas.addEventListener("pointercancel", () => { if (cropState) cropState.dragging = false; });
    canvas.addEventListener("keydown", e => {
      if (!cropState || !cropState.bitmap || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
      const bounds = getCropBounds();
      const step = Math.max(1, Math.min(bounds.width, bounds.height) * 0.04);
      if (e.key === "ArrowLeft") cropState.centerX -= step;
      if (e.key === "ArrowRight") cropState.centerX += step;
      if (e.key === "ArrowUp") cropState.centerY -= step;
      if (e.key === "ArrowDown") cropState.centerY += step;
      e.preventDefault();
      drawCropPreview();
    });
  }

  async function applyImageCrop() {
    const state = cropState;
    if (!state || !state.bitmap || ed.busy) return;
    const button = $("cropApplyBtn");
    button.disabled = true;
    state.busy = true;
    $("cropClose").disabled = true;
    setMsg("cropMsg", "Cropping and uploading…");
    try {
      const bounds = getCropBounds();
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bounds.width));
      canvas.height = Math.max(1, Math.round(bounds.height));
      canvas.getContext("2d").drawImage(state.bitmap, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", 0.9));
      if (!blob) throw new Error("The cropped image could not be generated.");
      const ext = blob.type === "image/webp" ? "webp" : "png";
      const file = new File([blob], "article-crop." + ext, { type: blob.type || "image/png" });
      const uploaded = await uploadImage(file);
      if (state !== cropState) return;
      const Delta = window.Quill.import("delta");
      ed.quill.updateContents(new Delta().retain(state.index).delete(1).insert({ image: uploaded.url }, state.alt ? { alt: state.alt } : {}), "user");
      ed.selectedImageIndex = state.index;
      const inserted = ed.quill.getLeaf(state.index);
      ed.selectedImageNode = inserted && inserted[0] ? inserted[0].domNode : null;
      updateImageTools();
      ed.quill.setSelection(state.index + 1, 0);
      $("imageCropDialog").close();
    } catch (error) {
      console.error("Crop image error:", error);
      setMsg("cropMsg", "Could not crop image: " + friendlyError(error), "err");
      state.busy = false;
      $("cropClose").disabled = false;
      button.disabled = false;
    }
  }

  function setBody(html) {
    const q = ed.quill;
    if (!q) return;
    const safe = S.toQuillHTML(S.sanitizeHTML(html || ""));
    q.setContents(q.clipboard.convert({ html: safe }), "silent");
    q.history.clear();
  }

  function getBody() {
    if (!ed.quill) return "";
    const html = S.cleanEditorHTML(ed.quill.getSemanticHTML());
    return isEmptyBody(html) ? "" : html;
  }

  function updateSummaryCount() {
    $("summaryCount").textContent = $("cSummary").value.length + " / 500";
  }

  function updateBadge(status) {
    const b = $("statusBadge");
    b.className = "badge " + status;
    b.textContent = STATUS_LABEL[status] || status;
  }

  function renderThumb() {
    const box = $("thumbPreview");
    if (S.isHttpsUrl(ed.thumb)) {
      box.innerHTML = `<img src="${esc(ed.thumb)}" alt="Selected thumbnail">`;
      $("thumbRemove").classList.remove("hidden");
      $("thumbChoose").textContent = "Replace image";
    } else {
      box.textContent = "No image selected";
      $("thumbRemove").classList.add("hidden");
      $("thumbChoose").textContent = "Choose / upload";
    }
  }

  function renderAuthorImage() {
    const box = $("authorImagePreview");
    if (S.isHttpsUrl(ed.authorImage)) {
      box.innerHTML = `<img src="${esc(ed.authorImage)}" alt="Selected author image">`;
      $("authorImageRemove").classList.remove("hidden");
      $("authorImageChoose").textContent = "Replace image";
    } else {
      box.textContent = "No image selected";
      $("authorImageRemove").classList.add("hidden");
      $("authorImageChoose").textContent = "Choose / upload";
    }
  }

  function renderRefs() {
    const box = $("refsList");
    if (!ed.refs.length) { box.innerHTML = '<p class="hint">No references added.</p>'; return; }
    box.innerHTML = ed.refs.map((r, i) => `
      <div class="ref-item" data-i="${i}">
        <div class="ref-tools"><strong>Reference ${i + 1}</strong>
          <div class="btn-row">
            <button type="button" class="secondary btn-sm" data-ref-act="up" aria-label="Move up"${i === 0 ? " disabled" : ""}>↑</button>
            <button type="button" class="secondary btn-sm" data-ref-act="down" aria-label="Move down"${i === ed.refs.length - 1 ? " disabled" : ""}>↓</button>
            <button type="button" class="danger btn-sm" data-ref-act="remove">Remove</button>
          </div>
        </div>
        <label for="ref${i}t">Reference title *</label>
        <input id="ref${i}t" data-f="reference_title" maxlength="500" value="${esc(r.reference_title)}">
        <div class="grid">
          <div><label for="ref${i}s">Source organisation or journal</label><input id="ref${i}s" data-f="source_name" maxlength="300" value="${esc(r.source_name)}"></div>
          <div><label for="ref${i}y">Publication year</label><input id="ref${i}y" data-f="publication_year" inputmode="numeric" maxlength="4" value="${esc(r.publication_year)}"></div>
        </div>
        <label for="ref${i}u">URL</label>
        <input id="ref${i}u" data-f="source_url" placeholder="https://…" value="${esc(r.source_url)}">
      </div>`).join("");
  }

  function refIsEmpty(r) {
    return !(String(r.reference_title).trim() || String(r.source_name).trim() ||
             String(r.publication_year).trim() || String(r.source_url).trim());
  }

  function readForm() {
    const val = id => $(id).value.trim();
    return {
      title: val("cTitle"),
      slug: val("cSlug"),
      content_type: $("cType").value,
      department_slug: $("cDept").value,
      summary: val("cSummary"),
      body: getBody(),
      thumbnail_url: ed.thumb,
      cta_text: val("cCtaText"),
      cta_url: val("cCtaUrl"),
      author: val("cAuthor"),
      author_image_url: ed.authorImage,
      author_linkedin_url: val("cAuthorLinkedin"),
      author_bio: val("cAuthorBio"),
      status: $("cStatus").value,
      published_at: ed.row ? ed.row.published_at : null,
      updated_at: ed.row ? ed.row.updated_at : null
    };
  }

  function validate(v, publishing) {
    const errs = [];
    if (v.title.length < 3) errs.push("Enter a content title (at least 3 characters).");
    if (!v.slug) errs.push("Enter a URL slug.");
    else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v.slug)) errs.push("The URL slug can only use lower-case letters, numbers and single hyphens.");
    if (!v.content_type) errs.push("Choose a content type.");
    if (v.cta_text && !v.cta_url) errs.push("Enter the CTA destination URL, or clear the button text.");
    if (v.cta_url && !v.cta_text) errs.push("Enter the CTA button text, or clear the destination URL.");
    if (v.cta_url && !S.isHttpsOrSitePath(v.cta_url)) errs.push("The CTA URL must start with https:// or be a page on this site, such as /jobs/.");
    if (v.author_linkedin_url && !isLinkedInUrl(v.author_linkedin_url)) errs.push("The author profile must be an HTTPS LinkedIn URL.");

    ed.refs.forEach((r, i) => {
      if (refIsEmpty(r)) return;
      const n = "Reference " + (i + 1) + ": ";
      if (!String(r.reference_title).trim()) errs.push(n + "enter the reference title.");
      const y = String(r.publication_year).trim();
      if (y && (!/^\d{4}$/.test(y) || Number(y) < 1900 || Number(y) > 2100)) errs.push(n + "publication year must be a 4-digit year.");
      const u = String(r.source_url).trim();
      if (u && !S.isHttpsUrl(u)) errs.push(n + "the URL must start with https://");
    });

    if (publishing) {
      if (!v.summary) errs.push("A short summary is required to publish.");
      if (isEmptyBody(v.body)) errs.push("Main content is required to publish.");
      if (!v.author) errs.push("An author is required to publish.");
    }
    return errs;
  }

  function showErrors(errs) {
    $("editorErrors").innerHTML = errs.map(e => `<li>${esc(e)}</li>`).join("");
  }

  function setBusy(on) {
    ed.busy = on;
    ["saveContentBtn", "publishContentBtn", "previewBtn"].forEach(id => { $(id).disabled = on; });
  }

  function lsGet(k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } }

  function resetForm() {
    ed.loading = true;
    ed.id = null; ed.row = null; ed.refs = []; ed.removedRefIds = []; ed.thumb = ""; ed.authorImage = ""; ed.slugTouched = false;
    clearSelectedImage();
    ["cTitle", "cSlug", "cSummary", "cCtaText", "cCtaUrl", "cAuthorLinkedin", "cAuthorBio"].forEach(id => { $(id).value = ""; });
    $("cType").value = ""; $("cDept").value = ""; $("cStatus").value = "draft";
    $("cAuthor").value = lsGet("pc_cms_author");
    setBody("");
    renderThumb(); renderAuthorImage(); renderRefs(); updateSummaryCount(); updateBadge("draft");
    showErrors([]); setMsg("editorMsg", "");
    $("slugHint").textContent = "Created from the title. Use lower-case letters, numbers and hyphens.";
    $("slugHint").style.color = "";
    $("editorMeta").textContent = "";
    $("editorHeading").textContent = "Create new content";
    ed.dirty = false;
    ed.loading = false;
  }

  function fillForm(row, refs) {
    ed.loading = true;
    ed.id = row.id; ed.row = row; ed.removedRefIds = []; ed.thumb = row.thumbnail_url || ""; ed.authorImage = row.author_image_url || "";
    ed.slugTouched = true; // never rewrite the slug of existing content automatically
    $("cTitle").value = row.title || "";
    $("cSlug").value = row.slug || "";
    $("cType").value = row.content_type || "";
    $("cDept").value = row.department_slug || "";
    $("cSummary").value = row.summary || "";
    $("cCtaText").value = row.cta_text || "";
    $("cCtaUrl").value = row.cta_url || "";
    $("cAuthor").value = row.author || "";
    $("cAuthorLinkedin").value = row.author_linkedin_url || "";
    $("cAuthorBio").value = row.author_bio || "";
    $("cStatus").value = row.status || "draft";
    setBody(row.body || "");
    ed.refs = (refs || []).map(r => ({
      id: r.id,
      reference_title: r.reference_title || "",
      source_name: r.source_name || "",
      publication_year: r.publication_year == null ? "" : String(r.publication_year),
      source_url: r.source_url || ""
    }));
    renderThumb(); renderAuthorImage(); renderRefs(); updateSummaryCount(); updateBadge(row.status || "draft");
    $("editorHeading").textContent = "Edit content";
    $("slugHint").textContent = "Changing the slug changes the public web address of this content.";
    $("slugHint").style.color = "";
    updateMeta();
    showErrors([]); setMsg("editorMsg", "");
    ed.dirty = false;
    ed.loading = false;
  }

  function updateMeta() {
    const r = ed.row;
    $("editorMeta").textContent = r
      ? `Created ${fmtDate(r.created_at, true)} · Last saved ${fmtDate(r.updated_at, true)}` +
        (r.published_at ? ` · First published ${fmtDate(r.published_at)}` : "")
      : "";
  }

  async function openEditor(id) {
    const seq = ++ed.seq;
    if (!ensureQuill()) {
      setMsg("editorMsg", "The text editor could not be loaded. Check your internet connection and reload the page.", "err");
      resetForm();
      return;
    }
    if (!id) { resetForm(); return; }

    resetForm();
    setMsg("editorMsg", "Loading…");
    try {
      const { row, refs } = await fetchFull(id);
      if (seq !== ed.seq) return;
      fillForm(row, refs);
    } catch (error) {
      if (seq !== ed.seq) return;
      console.error("Load content error:", error);
      setMsg("editorMsg", "Could not load this content: " + friendlyError(error), "err");
    }
  }

  let slugTimer = null;
  function scheduleSlugCheck() {
    clearTimeout(slugTimer);
    slugTimer = setTimeout(checkSlug, 450);
  }

  async function checkSlug() {
    const hint = $("slugHint");
    const slug = $("cSlug").value.trim();
    if (!slug) return;
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
      hint.textContent = "Use lower-case letters, numbers and single hyphens only.";
      hint.style.color = "#b42318";
      return;
    }
    const seq = ++ed.slugSeq;
    const { data, error } = await db.from("content").select("id").eq("slug", slug).limit(1);
    if (seq !== ed.slugSeq || error) return;
    const taken = data && data.length && data[0].id !== ed.id;
    hint.textContent = taken ? "This slug is already used. Please choose another." : "This slug is available.";
    hint.style.color = taken ? "#b42318" : "#087e72";
  }

  function previewCurrent() {
    const v = readForm();
    const refs = ed.refs.filter(r => !refIsEmpty(r));
    $("previewBody").innerHTML = articleHTML(v, refs, v.status);
    $("previewDialog").showModal();
  }

  async function syncReferences(contentId) {
    const keep = ed.refs.filter(r => !refIsEmpty(r));
    const gone = ed.removedRefIds.concat(ed.refs.filter(r => r.id && refIsEmpty(r)).map(r => r.id));
    if (gone.length) {
      const { error } = await db.from("content_references").delete().in("id", gone);
      if (error) throw error;
    }
    for (let i = 0; i < keep.length; i++) {
      const r = keep[i];
      const payload = {
        content_id: contentId,
        reference_title: String(r.reference_title).trim(),
        source_name: String(r.source_name).trim() || null,
        publication_year: String(r.publication_year).trim() ? Number(String(r.publication_year).trim()) : null,
        source_url: String(r.source_url).trim() || null,
        sort_order: i
      };
      if (r.id) {
        const { error } = await db.from("content_references").update(payload).eq("id", r.id);
        if (error) throw error;
      } else {
        const { data, error } = await db.from("content_references").insert(payload).select("id").single();
        if (error) throw error;
        r.id = data.id;
      }
    }
    ed.refs = keep;
    ed.removedRefIds = [];
  }

  async function saveContent(forceStatus) {
    if (ed.busy) return;
    if (!ed.quill) { setMsg("editorMsg", "The text editor is not available, so nothing was saved.", "err"); return; }

    const v = readForm();
    if (forceStatus) v.status = forceStatus;
    const publishing = v.status === "published";
    const errs = validate(v, publishing);
    showErrors(errs);
    if (errs.length) {
      setMsg("editorMsg", publishing ? "Cannot publish yet. Please fix the items below." : "Please fix the items below.", "err");
      return;
    }

    setBusy(true);
    setMsg("editorMsg", publishing ? "Publishing…" : "Saving…");
    try {
      if (!await window.PCAdmin.verifyAdmin()) throw new Error("Administrator session expired. Please sign in again.");

      const payload = {
        title: v.title,
        slug: v.slug,
        content_type: v.content_type,
        department_slug: v.department_slug || null,
        summary: v.summary || null,
        body: v.body || null,
        thumbnail_url: ed.thumb || null,
        cta_text: v.cta_text || null,
        cta_url: v.cta_url || null,
        author: v.author || null,
        author_image_url: v.author_image_url || null,
        author_linkedin_url: v.author_linkedin_url || null,
        author_bio: v.author_bio || null,
        status: v.status
      };

      let row;
      if (ed.id) {
        const res = await db.from("content").update(payload).eq("id", ed.id).select("*").single();
        if (res.error) throw res.error;
        row = res.data;
      } else {
        const res = await db.from("content").insert(payload).select("*").single();
        if (res.error) throw res.error;
        row = res.data;
      }
      ed.id = row.id;
      ed.row = row;
      $("cStatus").value = row.status;
      updateBadge(row.status);
      $("editorHeading").textContent = "Edit content";
      updateMeta();
      if (v.author) lsSet("pc_cms_author", v.author);
      try { history.replaceState(null, "", "#content/edit/" + row.id); lastHash = location.hash; } catch (e) { /* ignore */ }

      let refsFailed = null;
      try { await syncReferences(row.id); renderRefs(); } catch (error) { refsFailed = error; console.error("Reference save error:", error); }

      if (refsFailed) {
        ed.dirty = true;
        setMsg("editorMsg", "The content was saved, but the references could not be saved: " + friendlyError(refsFailed) + " Please click Save again.", "err");
      } else {
        ed.dirty = false;
        const time = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
        setMsg("editorMsg", (row.status === "published" ? "Published successfully" : "Saved as " + STATUS_LABEL[row.status].toLowerCase()) + " at " + time + ".", "ok");
      }
    } catch (error) {
      console.error("Save error:", error);
      setMsg("editorMsg", "Could not save: " + friendlyError(error), "err");
    } finally {
      setBusy(false);
    }
  }

  /* ------------------------------------------------------------------ media */

  async function listMedia(offset, limit) {
    const { data, error } = await db.storage.from(BUCKET).list("", {
      limit, offset, sortBy: { column: "created_at", order: "desc" }
    });
    if (error) throw error;
    const raw = data || [];
    return { files: raw.filter(f => f.name && !f.name.startsWith(".")), more: raw.length >= limit };
  }

  function fmtSize(bytes) {
    if (!bytes && bytes !== 0) return "";
    return bytes > 1048576 ? (bytes / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(bytes / 1024)) + " KB";
  }

  function mediaCardHTML(f, pick) {
    const url = publicUrl(f.name);
    const size = f.metadata && f.metadata.size;
    const info = `<div class="info"><strong>${esc(f.name)}</strong>${esc(fmtSize(size))} · ${esc(fmtDate(f.created_at))}</div>`;
    if (pick) {
      return `<div class="media-card"><button type="button" class="pick" data-pick="${esc(f.name)}" aria-label="Use image ${esc(f.name)}"><img class="pic" loading="lazy" src="${esc(url)}" alt=""></button>${info}</div>`;
    }
    return `<div class="media-card"><img class="pic" loading="lazy" src="${esc(url)}" alt="">${info}
      <div class="row"><button type="button" class="secondary btn-sm" data-copy="${esc(f.name)}">Copy URL</button><button type="button" class="danger btn-sm" data-del="${esc(f.name)}">Delete</button></div></div>`;
  }

  async function loadMedia(reset) {
    const grid = $("mediaGrid");
    const seq = ++media.seq;
    if (reset) { media.offset = 0; grid.innerHTML = ""; }
    setMsg("mediaMsg", "Loading…");
    try {
      const { files, more } = await listMedia(media.offset, MEDIA_PAGE);
      if (seq !== media.seq) return;
      grid.insertAdjacentHTML("beforeend", files.map(f => mediaCardHTML(f, false)).join(""));
      media.offset += MEDIA_PAGE;
      media.done = !more;
      $("mediaMore").classList.toggle("hidden", media.done);
      setMsg("mediaMsg", grid.children.length ? "" : "No images uploaded yet.");
    } catch (error) {
      if (seq !== media.seq) return;
      console.error("Media list error:", error);
      setMsg("mediaMsg", "Could not load images: " + friendlyError(error), "err");
    }
  }

  function prepareImage(file) {
    return new Promise((resolve, reject) => {
      if (!ALLOWED_IMAGE_TYPES.includes(file.type)) return reject(new Error("Only JPG, PNG or WebP images are allowed."));
      if (file.size > MAX_ORIGINAL_BYTES) return reject(new Error("That file is larger than 10 MB. Please choose a smaller image."));
      createImageBitmap(file).then(async bmp => {
        try {
          const scale = Math.min(1, MAX_IMAGE_WIDTH / bmp.width);
          const w = Math.max(1, Math.round(bmp.width * scale));
          const h = Math.max(1, Math.round(bmp.height * scale));
          const c = document.createElement("canvas");
          c.width = w; c.height = h;
          c.getContext("2d").drawImage(bmp, 0, 0, w, h);
          if (bmp.close) bmp.close();
          const toBlob = (type, q) => new Promise(res => c.toBlob(res, type, q));
          const probe = await toBlob("image/webp", 0.85);
          const type = probe && probe.type === "image/webp" ? "image/webp" : "image/jpeg";
          for (const q of [0.85, 0.72, 0.58]) {
            const blob = type === "image/webp" && q === 0.85 ? probe : await toBlob(type, q);
            if (blob && blob.size <= MAX_FINAL_BYTES) return resolve({ blob, type });
          }
          reject(new Error("The image is still over 2 MB after resizing. Please choose a smaller or simpler image."));
        } catch (e) { reject(e); }
      }).catch(() => reject(new Error("That file could not be read as an image.")));
    });
  }

  async function uploadImage(file) {
    const { blob, type } = await prepareImage(file);
    const ext = type === "image/webp" ? "webp" : "jpg";
    const base = slugify(file.name.replace(/\.[^.]+$/, "")).slice(0, 40) || "image";
    const name = `${base}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.${ext}`;
    const { error } = await db.storage.from(BUCKET).upload(name, blob, {
      contentType: type, cacheControl: "31536000", upsert: false
    });
    if (error) throw error;
    return { name, url: publicUrl(name) };
  }

  function bindMedia() {
    $("mediaUploadBtn").addEventListener("click", async () => {
      const input = $("mediaFile");
      if (!input.files.length) { setMsg("mediaMsg", "Choose an image file first.", "err"); return; }
      const btn = $("mediaUploadBtn");
      btn.disabled = true;
      setMsg("mediaMsg", "Uploading…");
      try {
        await uploadImage(input.files[0]);
        input.value = "";
        setMsg("mediaMsg", "Image uploaded.", "ok");
        await loadMedia(true);
        setMsg("mediaMsg", "Image uploaded.", "ok");
      } catch (error) {
        console.error("Upload error:", error);
        setMsg("mediaMsg", "Upload failed: " + friendlyError(error), "err");
      } finally { btn.disabled = false; }
    });
    $("mediaMore").addEventListener("click", () => loadMedia(false));

    $("mediaGrid").addEventListener("click", async e => {
      const copy = e.target.closest("[data-copy]");
      const del = e.target.closest("[data-del]");
      if (copy) {
        const url = publicUrl(copy.dataset.copy);
        try { await navigator.clipboard.writeText(url); setMsg("mediaMsg", "Image URL copied.", "ok"); }
        catch (err) { window.prompt("Copy this image URL:", url); }
      } else if (del) {
        deleteMedia(del.dataset.del, del);
      }
    });

    // picker dialog
    $("mediaDlgClose").addEventListener("click", () => $("mediaDialog").close());
    $("mediaDialog").addEventListener("close", () => {
      if (pickState && !pickState.done) { pickState.done = true; pickState.resolve(null); }
    });
    $("pickMore").addEventListener("click", () => loadPicker(false));
    $("pickUploadBtn").addEventListener("click", async () => {
      const input = $("pickFile");
      if (!input.files.length) { setMsg("pickMsg", "Choose an image file first.", "err"); return; }
      const btn = $("pickUploadBtn");
      btn.disabled = true;
      setMsg("pickMsg", "Uploading…");
      try {
        await uploadImage(input.files[0]);
        input.value = "";
        await loadPicker(true);
        setMsg("pickMsg", "Uploaded. Click the image to use it.", "ok");
      } catch (error) {
        console.error("Upload error:", error);
        setMsg("pickMsg", "Upload failed: " + friendlyError(error), "err");
      } finally { btn.disabled = false; }
    });
    $("pickGrid").addEventListener("click", e => {
      const b = e.target.closest("[data-pick]");
      if (!b || !pickState) return;
      const alt = $("pickAlt").value.trim();
      if (pickState.mode === "body" && !alt) {
        setMsg("pickMsg", "Please add a short image description (alt text) before choosing an image.", "err");
        $("pickAlt").focus();
        return;
      }
      pickState.done = true;
      pickState.resolve({ url: publicUrl(b.dataset.pick), name: b.dataset.pick, alt });
      $("mediaDialog").close();
    });
  }

  async function deleteMedia(name, btn) {
    btn.disabled = true;
    try {
      if (!await window.PCAdmin.verifyAdmin()) throw new Error("Administrator session expired. Please sign in again.");
      const safe = name.replace(/[,()%*\\]/g, "");
      const { data: used, error: uErr } = await db.from("content").select("id,title")
        .or(`thumbnail_url.ilike.%${safe}%,author_image_url.ilike.%${safe}%,body.ilike.%${safe}%`).limit(5);
      if (uErr) throw uErr;
      if (used && used.length) {
        setMsg("mediaMsg", "This image is in use and cannot be deleted. Used by: " + used.map(u => "“" + u.title + "”").join(", ") + ". Remove it from the content first.", "err");
        return;
      }
      if (!await confirmAction("Delete this image permanently? It is not used by any content.", "Delete image", "Delete image", true)) return;
      const { data, error } = await db.storage.from(BUCKET).remove([name]);
      if (error) throw error;
      if (!data || !data.length) throw new Error("Nothing was deleted. Check your administrator permissions.");
      setMsg("mediaMsg", "Image deleted.", "ok");
      await loadMedia(true);
      setMsg("mediaMsg", "Image deleted.", "ok");
    } catch (error) {
      console.error("Delete media error:", error);
      setMsg("mediaMsg", friendlyError(error), "err");
    } finally { btn.disabled = false; }
  }

  async function loadPicker(reset) {
    const grid = $("pickGrid");
    if (reset) { pickState.offset = 0; grid.innerHTML = ""; }
    try {
      const { files, more } = await listMedia(pickState.offset, MEDIA_PAGE);
      grid.insertAdjacentHTML("beforeend", files.map(f => mediaCardHTML(f, true)).join(""));
      pickState.offset += MEDIA_PAGE;
      $("pickMore").classList.toggle("hidden", !more);
      if (!grid.children.length) setMsg("pickMsg", "No images yet. Upload one above.");
      else if (reset) setMsg("pickMsg", "");
    } catch (error) {
      console.error("Picker list error:", error);
      setMsg("pickMsg", "Could not load images: " + friendlyError(error), "err");
    }
  }

  function openMediaPicker(opts) {
    return new Promise(resolve => {
      pickState = { resolve, mode: opts.mode, done: false, offset: 0 };
      $("altWrap").classList.toggle("hidden", opts.mode !== "body");
      $("pickAlt").value = "";
      $("mediaDlgTitle").textContent = opts.mode === "thumb" ? "Choose a thumbnail image" : opts.mode === "author" ? "Choose an author image" : "Insert an image";
      setMsg("pickMsg", "Loading…");
      $("mediaDialog").showModal();
      loadPicker(true);
    });
  }

})();
