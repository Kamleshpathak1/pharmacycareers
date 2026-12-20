// /sitemap-content.xml  -> sitemap of published CMS content (listed in robots.txt)
import { renderSitemap } from "./_lib/cms.js";

export async function onRequestGet({ env }) {
  try {
    return await renderSitemap(env);
  } catch (error) {
    console.error("Sitemap error:", error);
    return new Response("Sitemap temporarily unavailable", { status: 503 });
  }
}
