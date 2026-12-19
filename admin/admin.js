```javascript
(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const cfg = window.PC_CONFIG || {};

  const loginCard = $("loginCard");
  const dashboard = $("dashboard");
  const loginForm = $("loginForm");
  const jobForm = $("jobForm");

  let db = null;
  let adminUser = null;

  function message(id, text) {
    const element = $(id);
    if (element) element.textContent = text;
  }

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);
  }

  function validURL(value) {
    try {
      return new URL(value).protocol === "https:";
    } catch {
      return false;
    }
  }

  function initialise() {
    if (!window.supabase || !cfg.SUPABASE_URL ||
        !cfg.SUPABASE_PUBLISHABLE_KEY) {
      message("loginStatus", "Supabase configuration could not be loaded.");
      return;
    }

    db = window.supabase.createClient(
      cfg.SUPABASE_URL,
      cfg.SUPABASE_PUBLISHABLE_KEY
    );

    loginForm.addEventListener("submit", login);
    jobForm.addEventListener("submit", publishJob);

    $("signOut").addEventListener("click", signOut);
    $("refresh").addEventListener("click", loadJobs);

    $("resetBtn").addEventListener("click", () => {
      message("formStatus", "");
    });

    db.auth.getSession().then(async ({ data }) => {
      if (data.session) await showDashboard();
    });
  }

  async function verifyAdmin() {
    const { data: { user }, error } = await db.auth.getUser();

    if (error || !user) return false;

    const { data, error: adminError } = await db
      .from("admin_users")
      .select("user_id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (adminError || !data) return false;

    adminUser = user;
    return true;
  }

  async function login(event) {
    event.preventDefault();

    const formData = new FormData(loginForm);

    message("loginStatus", "Signing in...");

    const { error } = await db.auth.signInWithPassword({
      email: formData.get("email"),
      password: formData.get("password")
    });

    if (error) {
      message("loginStatus", error.message);
      return;
    }

    if (!await verifyAdmin()) {
      await db.auth.signOut();
      message("loginStatus", "This account is not authorised as an administrator.");
      return;
    }

    await showDashboard();
  }

  async function showDashboard() {
    if (!await verifyAdmin()) {
      loginCard.classList.remove("hidden");
      dashboard.classList.add("hidden");
      return;
    }

    loginCard.classList.add("hidden");
    dashboard.classList.remove("hidden");

    message("welcome", "Signed in as " + adminUser.email);

    await loadJobs();
  }

  async function signOut() {
    await db.auth.signOut();

    adminUser = null;
    dashboard.classList.add("hidden");
    loginCard.classList.remove("hidden");

    message("loginStatus", "You have signed out.");
  }

  async function publishJob(event) {
    event.preventDefault();

    const button = $("publishBtn");

    if (!jobForm.reportValidity()) return;

    button.disabled = true;
    button.textContent = "Publishing...";

    message("formStatus", "Checking administrator access...");

    try {
      if (!await verifyAdmin()) {
        throw new Error("Admin session expired. Please sign in again.");
      }

      const d = Object.fromEntries(
        new FormData(jobForm).entries()
      );

      if (!validURL(d.source_url) ||
          !validURL(d.application_url)) {
        throw new Error("Both URLs must begin with https://");
      }

      const description = [
        (d.description || "").trim(),
        "",
        "External opportunity.",
        "Original source: " + d.source_url.trim()
      ].join("\n");

      const payload = {
        job_title: d.job_title.trim(),
        company_name: d.company_name.trim(),
        category: d.category,
        location: d.location.trim(),
        experience: (d.experience || "").trim() || "Not specified",
        qualification: (d.qualification || "").trim() || "Not specified",
        employment_type: d.employment_type || "Not specified",
        work_mode: d.work_mode || "Not specified",
        description: description,
        application_deadline: d.application_deadline,
        application_url: d.application_url.trim(),
        status: "approved",
        employer_verified: false
      };

      message("formStatus", "Publishing vacancy to Supabase...");

      const { data, error } = await db
        .from("jobs")
        .insert(payload)
        .select("id")
        .single();

      if (error) throw error;

      jobForm.reset();

      message(
        "formStatus",
        "Job published successfully. Record ID: " + data.id
      );

      await loadJobs();

    } catch (error) {
      console.error("Job publication error:", error);

      message(
        "formStatus",
        "Publication failed: " + error.message
      );

    } finally {
      button.disabled = false;
      button.textContent = "Publish job";
    }
  }

  async function loadJobs() {
    const rows = $("jobsRows");

    rows.innerHTML =
      '<tr><td colspan="5">Loading jobs...</td></tr>';

    try {
      if (!await verifyAdmin()) {
        throw new Error("Administrator access could not be verified.");
      }

      const { data, error } = await db
        .from("jobs")
        .select(
          "id,job_title,company_name,location,status,created_at"
        )
        .order("created_at", { ascending: false })
        .limit(100);

      if (error) throw error;

      if (!data || data.length === 0) {
        rows.innerHTML =
          '<tr><td colspan="5">No job records found.</td></tr>';
        return;
      }

      rows.innerHTML = data.map(job => `
        <tr>
          <td>
            <strong>${escapeHTML(job.job_title)}</strong><br>
            ${escapeHTML(job.company_name)}
          </td>
          <td>External / Existing</td>
          <td>${escapeHTML(job.status)}</td>
          <td>${escapeHTML(job.location)}</td>
          <td>
            <button
              type="button"
              class="danger"
              data-id="${escapeHTML(job.id)}">
              Delete
            </button>
          </td>
        </tr>
      `).join("");

      rows.querySelectorAll("[data-id]").forEach(button => {
        button.addEventListener("click", async () => {
          if (!confirm("Are you sure you want to delete this job?")) {
            return;
          }

          const { error } = await db
            .from("jobs")
            .delete()
            .eq("id", button.dataset.id);

          if (error) {
            alert("Delete failed: " + error.message);
            return;
          }

          await loadJobs();
        });
      });

    } catch (error) {
      console.error("Job loading error:", error);

      rows.innerHTML = `
        <tr>
          <td colspan="5">
            ${escapeHTML(error.message)}
          </td>
        </tr>
      `;
    }
  }

  initialise();

})();
```
