(() => {
  "use strict";

  const menuButton = document.querySelector(".menu-toggle");
  const nav = document.querySelector("#primary-nav");

  if (menuButton && nav) {
    menuButton.addEventListener("click", () => {
      const open = nav.classList.toggle("is-open");
      menuButton.setAttribute("aria-expanded", String(open));
      menuButton.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
    });

    nav.querySelectorAll("a").forEach(link => {
      link.addEventListener("click", () => {
        nav.classList.remove("is-open");
        menuButton.setAttribute("aria-expanded", "false");
        menuButton.setAttribute("aria-label", "Open navigation");
      });
    });
  }

  const year = document.querySelector("#current-year");
  if (year) year.textContent = new Date().getFullYear();

  const searchButton = document.querySelector("#search-jobs");
  const keyword = document.querySelector("#job-keyword");
  const locationInput = document.querySelector("#job-location");

  function openJobHub() {
    const params = new URLSearchParams();

    if (keyword?.value.trim()) {
      params.set("q", keyword.value.trim());
    }

    if (locationInput?.value.trim()) {
      params.set("location", locationInput.value.trim());
    }

    const query = params.toString();
    window.location.href = "/jobs/" + (query ? "?" + query : "");
  }

  searchButton?.addEventListener("click", openJobHub);

  [keyword, locationInput].forEach(input => {
    input?.addEventListener("keydown", event => {
      if (event.key === "Enter") openJobHub();
    });
  });

  const results = document.querySelector("#job-results");

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const existing = [...document.scripts].find(script => script.src === new URL(src, location.href).href);

      if (existing) {
        if (existing.dataset.loaded === "true") return resolve();
        existing.addEventListener("load", resolve, { once: true });
        existing.addEventListener("error", reject, { once: true });
        return;
      }

      const script = document.createElement("script");
      script.src = src;
      script.onload = () => {
        script.dataset.loaded = "true";
        resolve();
      };
      script.onerror = () => reject(new Error("Could not load " + src));
      document.head.appendChild(script);
    });
  }

  function showMessage(title, description) {
    if (!results) return;

    results.innerHTML = `
      <div class="job-empty">
        <div class="empty-icon" aria-hidden="true">⌕</div>
        <div>
          <strong>${escapeHTML(title)}</strong>
          <p>${escapeHTML(description)}</p>
        </div>
        <a href="/jobs/" class="text-link">Open Job Hub →</a>
      </div>
    `;
  }

  function addJobStyles() {
    if (document.getElementById("homepage-job-styles")) return;

    const style = document.createElement("style");
    style.id = "homepage-job-styles";

    style.textContent = `
      #job-results .homepage-job-list {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 16px;
        width: 100%;
      }

      #job-results .homepage-job-card {
        background: #ffffff;
        border: 1px solid #e2e8ed;
        border-radius: 13px;
        padding: 20px;
        min-width: 0;
      }

      #job-results .homepage-job-card h3 {
        color: #12304a;
        font-size: 17px;
        line-height: 1.4;
        margin: 12px 0 7px;
      }

      #job-results .homepage-job-company {
        color: #536575;
        font-weight: 600;
        font-size: 14px;
      }

      #job-results .homepage-job-meta {
        color: #647586;
        font-size: 13px;
        line-height: 1.8;
        margin: 12px 0;
      }

      #job-results .homepage-job-label {
        display: inline-block;
        color: #087f76;
        background: #e8f6f3;
        padding: 5px 9px;
        border-radius: 5px;
        font-size: 10px;
        font-weight: 700;
        letter-spacing: .4px;
      }

      #job-results .homepage-job-apply {
        display: inline-block;
        margin-top: 8px;
        background: #159b8d;
        color: #ffffff;
        text-decoration: none;
        padding: 9px 15px;
        border-radius: 7px;
        font-size: 13px;
        font-weight: 600;
      }

      #job-results .homepage-job-apply:hover {
        background: #087f76;
      }

      @media(max-width: 800px) {
        #job-results .homepage-job-list {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
      }

      @media(max-width: 560px) {
        #job-results .homepage-job-list {
          grid-template-columns: 1fr;
        }
      }
    `;

    document.head.appendChild(style);
  }

  async function loadLatestJobs() {
    if (!results) return;

    showMessage("Loading latest opportunities...", "Fetching approved vacancies.");

    try {
      if (!window.PC_CONFIG) {
        await loadScript("/config.js");
      }

      if (!window.supabase) {
        await loadScript("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js");
      }

      const config = window.PC_CONFIG || {};

      if (!config.SUPABASE_URL || !config.SUPABASE_PUBLISHABLE_KEY) {
        throw new Error("Supabase configuration is missing.");
      }

      const client = window.supabase.createClient(
        config.SUPABASE_URL,
        config.SUPABASE_PUBLISHABLE_KEY
      );

      const today = new Date().toISOString().slice(0, 10);

      const { data, error } = await client
        .from("jobs")
        .select(`
          id,
          job_title,
          company_name,
          category,
          location,
          experience,
          qualification,
          employment_type,
          work_mode,
          application_deadline,
          application_url,
          status,
          posted_at
        `)
        .eq("status", "approved")
        .gte("application_deadline", today)
        .order("posted_at", { ascending: false })
        .limit(3);

      if (error) throw error;

      if (!data || data.length === 0) {
        showMessage(
          "No active vacancies available",
          "New approved opportunities will appear here when published."
        );
        return;
      }

      addJobStyles();

      results.innerHTML = `
        <div class="homepage-job-list">
          ${data.map(job => `
            <article class="homepage-job-card">
              <span class="homepage-job-label">APPROVED OPPORTUNITY</span>

              <h3>${escapeHTML(job.job_title)}</h3>

              <div class="homepage-job-company">
                ${escapeHTML(job.company_name)}
              </div>

              <div class="homepage-job-meta">
                <div>📍 ${escapeHTML(job.location)}</div>
                <div>Experience: ${escapeHTML(job.experience || "Not specified")}</div>
                <div>Qualification: ${escapeHTML(job.qualification || "Not specified")}</div>
                <div>Work mode: ${escapeHTML(job.work_mode || "Not specified")}</div>
                <div>Deadline: ${escapeHTML(job.application_deadline)}</div>
              </div>

              <a
                class="homepage-job-apply"
                href="${escapeHTML(job.application_url)}"
                target="_blank"
                rel="noopener noreferrer"
              >Apply Now →</a>
            </article>
          `).join("")}
        </div>
      `;

    } catch (error) {
      console.error("Homepage job loading error:", error);

      showMessage(
        "Job listings are temporarily unavailable",
        "Please visit the Job Hub to explore opportunities."
      );
    }
  }

  loadLatestJobs();

})();
