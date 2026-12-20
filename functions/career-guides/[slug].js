// /career-guides/<slug>/  -> one published career pathway / career guide / industry article
import { renderArticle, notFoundPage, errorPage, isSlug } from "../_lib/cms.js";

export async function onRequestGet({ params, env }) {
  const slug = String(params.slug || "");
  if (!isSlug(slug)) return notFoundPage();
  try {
    return await renderArticle(env, slug, "career");
  } catch (error) {
    console.error("Career article error:", error);
    return errorPage();
  }
}
