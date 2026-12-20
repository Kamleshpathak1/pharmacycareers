// /career-hub/<department>/  -> department page, e.g. /career-hub/pharmacovigilance/
import { renderDepartment, notFoundPage, errorPage, isSlug } from "../_lib/cms.js";

export async function onRequestGet({ params, env }) {
  const dept = String(params.dept || "");
  if (!isSlug(dept)) return notFoundPage();
  try {
    return await renderDepartment(env, dept);
  } catch (error) {
    console.error("Department page error:", error);
    return errorPage();
  }
}
