// /career-hub/  -> Career Hub listing (published content only)
import { renderHub, errorPage } from "../_lib/cms.js";

export async function onRequestGet({ request, env }) {
  try {
    return await renderHub(env, "career", new URL(request.url));
  } catch (error) {
    console.error("Career Hub error:", error);
    return errorPage();
  }
}
