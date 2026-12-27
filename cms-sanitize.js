/*
 * PharmacyCareers CMS - shared HTML safety helpers.
 * Used by the admin editor (before saving / previewing) and by the public
 * article pages (before displaying). Requires DOMPurify to be loaded first.
 * If DOMPurify is missing the helpers fail closed: text is shown escaped, never as HTML.
 */
(function (root) {
  "use strict";

  var ALLOWED_TAGS = [
    "h2", "h3", "h4", "p", "br", "hr",
    "strong", "b", "em", "i", "u", "s", "sub", "sup", "code",
    "ul", "ol", "li", "blockquote",
    "a", "img",
    "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption"
  ];

  var ALLOWED_ATTR = ["href", "src", "alt", "title", "colspan", "rowspan", "target", "rel", "loading", "align"];
  var ALIGNABLE_TAGS = ["P", "H2", "H3", "H4", "BLOCKQUOTE", "TD", "TH"];

  // https links, email, phone, in-page anchors and site-relative paths only.
  var ALLOWED_URI = /^(?:https:|mailto:|tel:|\/(?!\/)|#)/i;

  var hookInstalled = false;

  function escapeHTML(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function isHttpsUrl(value) {
    try {
      return new URL(String(value)).protocol === "https:";
    } catch (e) {
      return false;
    }
  }

  // https address, or a path on this website such as /jobs/ (not //other-site)
  function isHttpsOrSitePath(value) {
    var v = String(value || "");
    return isHttpsUrl(v) || /^\/(?!\/)/.test(v);
  }

  function installHook() {
    if (hookInstalled || !root.DOMPurify) return;
    hookInstalled = true;
    root.DOMPurify.addHook("afterSanitizeAttributes", function (node) {
      if (node.hasAttribute("align") &&
          (ALIGNABLE_TAGS.indexOf(node.tagName) === -1 || !/^(left|center|right|justify)$/.test(node.getAttribute("align")))) {
        node.removeAttribute("align");
      }
      if (node.tagName === "A") {
        var href = node.getAttribute("href");
        if (!href) {
          node.removeAttribute("target");
          node.removeAttribute("rel");
        } else {
          node.setAttribute("rel", "noopener noreferrer");
          if (/^https:/i.test(href)) node.setAttribute("target", "_blank");
          else node.removeAttribute("target");
        }
      }
      if (node.tagName === "IMG") {
        node.setAttribute("loading", "lazy");
      }
    });
  }

  function sanitizeHTML(html) {
    var template = document.createElement("template");
    template.innerHTML = String(html == null ? "" : html);
    template.content.querySelectorAll("[class]").forEach(function (node) {
      var classes = (node.getAttribute("class") || "").split(/\s+/);
      var alignment = classes.find(function (name) { return /^ql-align-(left|center|right|justify)$/.test(name); });
      if (alignment && ALIGNABLE_TAGS.indexOf(node.tagName) !== -1 && !node.hasAttribute("align")) {
        node.setAttribute("align", alignment.slice("ql-align-".length));
      }
      node.removeAttribute("class");
    });
    var input = template.innerHTML
      // The article title is the only H1; map other heading levels onto the three allowed ones.
      .replace(/<(\/?)h1(?=[\s>])/gi, "<$1h2")
      .replace(/<(\/?)h[56](?=[\s>])/gi, "<$1h4");
    if (!root.DOMPurify) return "<p>" + escapeHTML(input) + "</p>";
    installHook();

    var clean = root.DOMPurify.sanitize(input, {
      ALLOWED_TAGS: ALLOWED_TAGS,
      ALLOWED_ATTR: ALLOWED_ATTR,
      ALLOWED_URI_REGEXP: ALLOWED_URI,
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false
    });

    // DOMPurify lets data: image addresses through; only https images are allowed here.
    var holder = document.createElement("template");
    holder.innerHTML = clean;
    holder.content.querySelectorAll("img").forEach(function (img) {
      if (!/^https:\/\//i.test(img.getAttribute("src") || "")) img.remove();
    });
    return holder.innerHTML;
  }

  // Tidy editor output, then sanitize it. This is what gets stored in the database.
  function cleanEditorHTML(html) {
    var tidy = String(html == null ? "" : html)
      .replace(/&nbsp;|\u00a0/g, " ")
      .replace(/(?:<p>(?:<br>)?<\/p>)+$/i, "");
    return sanitizeHTML(tidy).trim();
  }

  function toQuillHTML(html) {
    var template = document.createElement("template");
    template.innerHTML = String(html == null ? "" : html);
    template.content.querySelectorAll("[align]").forEach(function (node) {
      var align = node.getAttribute("align");
      if (/^(left|center|right|justify)$/.test(align) && ALIGNABLE_TAGS.indexOf(node.tagName) !== -1) {
        node.setAttribute("class", "ql-align-" + align);
      }
      node.removeAttribute("align");
    });
    return template.innerHTML;
  }

  root.PCSanitize = {
    sanitizeHTML: sanitizeHTML,
    cleanEditorHTML: cleanEditorHTML,
    escapeHTML: escapeHTML,
    isHttpsUrl: isHttpsUrl,
    isHttpsOrSitePath: isHttpsOrSitePath,
    toQuillHTML: toQuillHTML
  };
})(window);
