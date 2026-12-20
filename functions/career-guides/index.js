// /career-guides/  -> the guides are listed in the Career Hub
import { redirect } from "../_lib/cms.js";

export function onRequestGet() {
  return redirect("/career-hub/", 301);
}
