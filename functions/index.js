// /learning/  -> Learning Hub listing (published content only)
import { renderHub, errorPage } from "../_lib/cms.js";

export async function onRequestGet({ request, env }) {
  try {
    return await renderHub(env, "learning", new URL(request.url));
  } catch (error) {
    console.error("Learning Hub error:", error);
    return errorPage();
  }
}
