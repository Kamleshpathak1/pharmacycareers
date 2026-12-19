(() => {
  "use strict";

  document.addEventListener("DOMContentLoaded", initialise);

  const $ = id => document.getElementById(id);

  let db = null;
  let adminUser = null;

  function message(id, text) {
    const el = $(id);
    if (el) el.textContent = text;
  }

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[c]);
  }

  function validURL(value) {
    try {
      return new URL(value).protocol === "https:";
    } catch {
      return false;
    }
  }

  function initialise() {
    const loginForm = $("loginForm");
    const jobForm = $("jobForm");

    if (!loginForm || !jobForm) {
      console.error("Admin HTML form elements are missing.");
      return;
    }

    const cfg = window.PC_CONFIG || {};

    if (!window.supabase ||
        !cfg.SUPABASE_URL ||
        !cfg.SUPABASE_PUBLISHABLE_KEY) {
      message("loginStatus", "Supabase configuration could not be loaded.");
      console.error("Supabase configuration or library missing.");
      return;
    }

    db = window.supabase.createClient(
      cfg.SUPABASE_URL,
      cfg.SUPABASE_PUBLISHABLE_KEY
    );

    // Shared with admin/cms.js so the Content Management module reuses this
    // same Supabase client and administrator session (no second login).
    window.PCAdmin = {
      getDb: () => db,
      getUser: () => adminUser,
      verifyAdmin
    };

    loginForm.addEventListener("submit", login);
    jobForm.addEventListener("submit", publishJob);

    $("signOut")?.addEventListener("click", signOut);
    $("refresh")?.addEventListener("click", loadJobs);

    db.auth.getSession().then(async ({ data, error }) => {
      if (error) {
        console.error(error);
        return;
      }

      if (data.session) {
        await showDashboard();
      }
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

    if (adminError) {
      console.error("Admin verification error:", adminError);
      throw adminError;
    }

    if (!data) return false;

    adminUser = user;
    return true;
  }

  async function login(event) {
    event.preventDefault();

    const form = $("loginForm");
    const button = form.querySelector('button[type="submit"]');

    button.disabled = true;
    message("loginStatus", "Signing in...");

    try {
      const formData = new FormData(form);

      const { error } = await db.auth.signInWithPassword({
        email: formData.get("email").trim(),
        password: formData.get("password")
      });

      if (error) throw error;

      if (!await verifyAdmin()) {
        await db.auth.signOut();
        throw new Error("This account is not authorised as an administrator.");
      }

      form.reset();
      await showDashboard();

    } catch (error) {
      console.error("Login error:", error);
      message("loginStatus", error.message);

    } finally {
      button.disabled = false;
    }
  }

  async function showDashboard() {
    if (!await verifyAdmin()) {
      $("loginCard").classList.remove("hidden");
      $("dashboard").classList.add("hidden");
      return;
    }

    $("loginCard").classList.add("hidden");
    $("dashboard").classList.remove("hidden");

    message("welcome", "Signed in as " + adminUser.email);

    // Tell the Content Management module that the administrator is verified.
    document.dispatchEvent(new CustomEvent("pc:admin-ready"));

    await loadJobs();
  }

  async function signOut() {
    await db.auth.signOut();

    adminUser = null;

    document.dispatchEvent(new CustomEvent("pc:admin-signout"));

    $("dashboard").classList.add("hidden");
    $("loginCard").classList.remove("hidden");

    message("loginStatus", "You have signed out.");
  }

  async function publishJob(event) {
    event.preventDefault();

    const form = $("jobForm");
    const button = $("publishBtn");

    if (!form.reportValidity()) return;

    button.disabled = true;
    button.textContent = "Publishing...";

    try {
      if (!await verifyAdmin()) {
        throw new Error("Administrator session expired. Please sign in again.");
      }

      const d = Object.fromEntries(new FormData(form).entries());

      if (!validURL(d.source_url) || !validURL(d.application_url)) {
        throw new Error("Both URLs must be valid HTTPS links.");
      }

      const payload = {
        job_title: d.job_title.trim(),
        company_name: d.company_name.trim(),
        category: d.category,
        location: d.location.trim(),
        experience: d.experience.trim(),
        qualification: d.qualification.trim(),
        employment_type: d.employment_type,
        work_mode: d.work_mode,
        description:
          d.description.trim() +
          "\n\nExternal opportunity.\nOriginal source: " +
          d.source_url.trim(),
        application_deadline: d.application_deadline,
        application_url: d.application_url.trim(),
        status: "approved",
        employer_verified: false
      };

      message("formStatus", "Publishing vacancy...");

      const { data, error } = await db
        .from("jobs")
        .insert(payload)
        .select("id")
        .single();

      if (error) throw error;

      form.reset();

      message(
        "formStatus",
        "Job published successfully. Reference: " + data.id
      );

      await loadJobs();

    } catch (error) {
      console.error("Publication error:", error);
      message("formStatus", "Publication failed: " + error.message);

    } finally {
      button.disabled = false;
      button.textContent = "Publish Job";
    }
  }

  async function loadJobs() {
    const rows = $("jobsRows");

    rows.innerHTML = '<tr><td colspan="5">Loading jobs...</td></tr>';

    try {
      if (!await verifyAdmin()) {
        throw new Error("Administrator access could not be verified.");
      }

      const { data, error } = await db
        .from("jobs")
        .select("id,job_title,company_name,location,status,created_at")
        .order("created_at", { ascending: false })
        .limit(100);

      if (error) throw error;

      if (!data.length) {
        rows.innerHTML = '<tr><td colspan="5">No jobs found.</td></tr>';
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
            <button type="button" class="danger"
              data-id="${escapeHTML(job.id)}">Delete</button>
          </td>
        </tr>
      `).join("");

      rows.querySelectorAll("[data-id]").forEach(button => {
        button.addEventListener("click", async () => {
          if (!confirm("Delete this job?")) return;

          const { error } = await db
            .from("jobs")
            .delete()
            .eq("id", button.dataset.id);

          if (error) {
            alert(error.message);
            return;
          }

          await loadJobs();
        });
      });

    } catch (error) {
      console.error("Job loading error:", error);

      rows.innerHTML = `
        <tr><td colspan="5">${escapeHTML(error.message)}</td></tr>
      `;
    }
  }

})();
