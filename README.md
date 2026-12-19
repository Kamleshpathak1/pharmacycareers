# PharmacyCareers Phase 1 Homepage Design

This package is a new homepage design baseline for PharmacyCareers, aligned to the Phase 1 direction:
- Pharma & Life Sciences Career Intelligence Hub positioning.
- Career Hub, Job Hub and Learning Hub as the three connected product areas.
- Phase 1 career launch focus: Pharmacovigilance, Medical Writing and Clinical Research.
- Navy, controlled teal, white and warm-neutral visual system.
- Responsive, accessible, semantic HTML and maintainable CSS/JavaScript.

## Files
- `index.html` - homepage structure and content.
- `styles.css` - shared visual styling for this homepage.
- `app.js` - responsive navigation, year and Job Hub search routing.
- `assets/pharmacycareers-logo.webp` - supplied full PharmacyCareers logo.
- `assets/pharmacycareers-mark.webp` - supplied square logo mark for favicon use.

## Preview
Open `index.html` in a browser. For local route testing, use a local static server (for example VS Code Live Server).

## Important integration notes
This is a clean design baseline, not a production integration release.
- It does not include Supabase credentials or connect to the live database.
- Job search routes to `/jobs/`; the Job Hub implementation must be connected to the approved data source and verified workflow.
- Career department and resource URLs are planned destinations. Ensure corresponding Phase 1 pages exist before publishing these links.
- Do not overwrite production `index.html` until the routes, assets, accessibility, mobile layouts, and required existing integrations have been reviewed and tested.
- Legal page links are destinations only. Publish accurate policies based on actual data practices and appropriate review.
- No sample vacancies, employer endorsements, user metrics or fabricated content are included.

## Deployment
Copy the files into the repository root and the two logo files into `/assets/` only after reviewing the integration plan. Commit and deploy through the existing GitHub/Cloudflare Pages workflow. Verify the deployed site after deployment.
