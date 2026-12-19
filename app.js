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
    nav.querySelectorAll("a").forEach(link => link.addEventListener("click", () => {
      nav.classList.remove("is-open");
      menuButton.setAttribute("aria-expanded", "false");
      menuButton.setAttribute("aria-label", "Open navigation");
    }));
  }

  const year = document.querySelector("#current-year");
  if (year) year.textContent = new Date().getFullYear();

  const searchButton = document.querySelector("#search-jobs");
  const keyword = document.querySelector("#job-keyword");
  const location = document.querySelector("#job-location");
  const results = document.querySelector("#job-results");

  function openJobHub() {
    const params = new URLSearchParams();
    if (keyword?.value.trim()) params.set("q", keyword.value.trim());
    if (location?.value.trim()) params.set("location", location.value.trim());
    const query = params.toString();
    window.location.href = "/jobs/" + (query ? "?" + query : "");
  }
  searchButton?.addEventListener("click", openJobHub);
  [keyword, location].forEach(input => input?.addEventListener("keydown", event => {
    if (event.key === "Enter") openJobHub();
  }));

  // The homepage intentionally does not invent vacancies. The Job Hub is the
  // source of live, approved listings and will own its verified data workflow.
  if (results) results.dataset.state = "awaiting-job-hub";
})();
