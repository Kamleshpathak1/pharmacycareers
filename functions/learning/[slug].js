// /learning/<slug>/  -> one published learning article
import { renderArticle, notFoundPage, errorPage, isSlug } from "../_lib/cms.js";

export async function onRequestGet({ params, env }) {
  const slug = String(params.slug || "");
  if (!isSlug(slug)) return notFoundPage();
  try {
    return await renderArticle(env, slug, "learning");
  } catch (error) {
    console.error("Learning article error:", error);
    return errorPage();
  }
}
