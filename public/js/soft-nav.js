// Soft navigation (PJAX-style) for authenticated Owner/Manager/Editor portals.
// Intercepts same-origin GET anchor clicks, swaps #main-content in place, and
// re-executes page-scoped inline scripts. Header/footer controllers, theme
// state, and Socket.IO connections are intentionally left untouched.
(function () {
  "use strict";

  function isAllowedBody(el) {
    var role = (el.getAttribute("data-role") || "").replace(/"/g, "");
    return (
      el.classList.contains("layout-owner") ||
      el.classList.contains("layout-manager") ||
      role === "editor"
    );
  }

  var body = document.body;
  if (!isAllowedBody(body) || !document.getElementById("main-content")) return;

  var progress = null;
  var progressTimer = null;
  var activeController = null;
  var navSeq = 0;
  var reduceMotion =
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function ensureProgress() {
    if (progress) return progress;
    progress = document.createElement("div");
    progress.id = "soft-nav-progress";
    progress.setAttribute("aria-hidden", "true");
    progress.style.cssText =
      "position:fixed;top:0;left:0;height:2px;width:0;background:var(--primary);z-index:9999;opacity:0;pointer-events:none;" +
      (reduceMotion ? "" : "transition:width 0.18s ease, opacity 0.2s ease;");
    document.body.appendChild(progress);
    return progress;
  }

  function showProgress() {
    var bar = ensureProgress();
    bar.style.opacity = "1";
    bar.style.width = "12%";
    if (progressTimer) window.clearTimeout(progressTimer);
    progressTimer = window.setTimeout(function () {
      bar.style.width = "65%";
    }, 80);
  }

  function finishProgress() {
    if (!progress) return;
    if (progressTimer) window.clearTimeout(progressTimer);
    progress.style.width = "100%";
    window.setTimeout(function () {
      if (!progress) return;
      progress.style.opacity = "0";
      window.setTimeout(function () {
        if (progress) progress.style.width = "0";
      }, reduceMotion ? 0 : 200);
    }, reduceMotion ? 0 : 120);
  }

  function isSoftNavAllowedAnchor(anchor, event) {
    if (!anchor || !anchor.getAttribute) return false;
    if (event.defaultPrevented) return false;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
    if (anchor.hasAttribute("target") || anchor.hasAttribute("download")) return false;
    if (anchor.getAttribute("data-soft-nav") === "off") return false;
    var rel = (anchor.getAttribute("rel") || "").toLowerCase();
    if (rel.split(/\s+/).indexOf("external") !== -1) return false;
    var raw = anchor.getAttribute("href");
    if (!raw || raw.charAt(0) === "#") return false;
    if (/^(mailto:|tel:|javascript:)/i.test(raw)) return false;
    var url;
    try {
      url = new URL(raw, window.location.href);
    } catch (err) {
      return false;
    }
    if (url.origin !== window.location.origin) return false;
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    if (url.hash) return false;
    if (url.pathname === window.location.pathname && url.search === window.location.search) return false;
    return true;
  }

  function parseResponse(text, responseUrl) {
    var doc = new DOMParser().parseFromString(text, "text/html");
    var newMain = doc.getElementById("main-content");
    if (!newMain) return null;
    if (!isAllowedBody(doc.body)) return null;
    if (new URL(responseUrl, window.location.href).pathname === "/login") return null;
    return { doc: doc, main: newMain };
  }

  function setActiveNav(urlString) {
    var targetUrl = new URL(urlString, window.location.href);

    // Top navigation links (admin/editor topbar).
    var topLinks = document.querySelectorAll("#main-nav a[href]");
    topLinks.forEach(function (a) {
      var href = a.getAttribute("href") || "";
      var linkUrl;
      try {
        linkUrl = new URL(href, window.location.href);
      } catch (err) {
        return;
      }
      var samePath =
        linkUrl.pathname.replace(/\/+$/, "") === targetUrl.pathname.replace(/\/+$/, "");
      var sameSearch = linkUrl.search === targetUrl.search;
      var isActive = samePath && sameSearch;
      a.classList.toggle("is-active", isActive);
      if (isActive) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
  }

  function updateSidebarFromParsed(doc) {
    var currentSidebar = document.querySelector(".admin-sidebar");
    if (!currentSidebar) return;
    var parsedSidebar = doc.querySelector(".admin-sidebar");
    if (!parsedSidebar) return;
    var parsedLinks = {};
    parsedSidebar.querySelectorAll(".admin-sidebar__link").forEach(function (a) {
      parsedLinks[a.getAttribute("href") || ""] = a;
    });
    currentSidebar.querySelectorAll(".admin-sidebar__link").forEach(function (a) {
      var match = parsedLinks[a.getAttribute("href") || ""];
      if (!match) return;
      a.className = match.className;
      if (match.getAttribute("aria-current")) {
        a.setAttribute("aria-current", match.getAttribute("aria-current"));
      } else {
        a.removeAttribute("aria-current");
      }
    });
  }

  function executeScript(script) {
    var fresh = document.createElement("script");
    for (var i = 0; i < script.attributes.length; i++) {
      fresh.setAttribute(script.attributes[i].name, script.attributes[i].value);
    }
    if (script.src) {
      fresh.src = script.src;
    } else {
      fresh.text = script.textContent;
    }
    document.body.appendChild(fresh);
    // Keep the page DOM close to how a full load ends: remove after execution.
    if (!fresh.src) fresh.parentNode.removeChild(fresh);
  }

  function swapContent(parsed, urlString, options) {
    options = options || {};
    var currentMain = document.getElementById("main-content");
    var newMain = parsed.main;
    if (!currentMain || !newMain) {
      window.location.href = urlString;
      return false;
    }

    var scripts = Array.prototype.slice.call(newMain.querySelectorAll("script"));
    scripts.forEach(function (s) {
      if (s.parentNode) s.parentNode.removeChild(s);
    });

    var imported = document.importNode(newMain, true);
    currentMain.replaceWith(imported);
    document.title = parsed.doc.title;

    updateSidebarFromParsed(parsed.doc);
    setActiveNav(urlString);

    scripts.forEach(executeScript);

    if (typeof options.scrollY === "number") {
      window.scrollTo(0, options.scrollY);
    } else if (!options.preserveScroll) {
      window.scrollTo(0, 0);
    }

    window.dispatchEvent(new CustomEvent("soft:nav", { detail: { url: urlString } }));
    return true;
  }

  function setPending(on) {
    document.documentElement.classList.toggle("soft-nav-pending", !!on);
  }

  function navigate(urlString, options) {
    options = options || {};
    var seq = ++navSeq;
    if (activeController) activeController.abort();
    activeController = new AbortController();
    showProgress();
    setPending(true);

    return fetch(urlString, {
      headers: { "X-Soft-Nav": "1", Accept: "text/html" },
      credentials: "same-origin",
      redirect: "follow",
      signal: activeController.signal,
    })
      .then(function (response) {
        if (seq !== navSeq) return false;
        if (!response.ok || response.redirected) throw new Error("fallback");
        var ctype = response.headers.get("content-type") || "";
        if (ctype.indexOf("text/html") === -1) throw new Error("fallback");
        var finalUrl = new URL(response.url, window.location.href);
        if (finalUrl.pathname === "/login") throw new Error("fallback");
        return response.text().then(function (text) {
          if (seq !== navSeq) return false;
          var parsed = parseResponse(text, finalUrl.href);
          if (!parsed) throw new Error("fallback");
          if (!options.fromPopState) {
            try {
              history.replaceState(
                Object.assign({}, history.state, { softScroll: window.scrollY }),
                ""
              );
            } catch (err) {}
          }
          var ok = swapContent(parsed, finalUrl.pathname + finalUrl.search, {
            scrollY: options.fromPopState ? options.scrollY : 0,
          });
          if (ok && !options.fromPopState) {
            history.pushState({ softScroll: 0 }, "", finalUrl.pathname + finalUrl.search);
          }
          setPending(false);
          finishProgress();
          return ok;
        });
      })
      .catch(function (err) {
        if (err && err.name === "AbortError") return false;
        if (seq !== navSeq) return false;
        setPending(false);
        finishProgress();
        window.location.href = urlString;
        return false;
      });
  }

  document.addEventListener("click", function (event) {
    var anchor = event.target && event.target.closest ? event.target.closest("a[href]") : null;
    if (!anchor) return;
    if (!isSoftNavAllowedAnchor(anchor, event)) return;
    event.preventDefault();
    var url = new URL(anchor.getAttribute("href"), window.location.href).href;
    navigate(url);
  });

  window.addEventListener("popstate", function (event) {
    var scrollY =
      event.state && typeof event.state.softScroll === "number" ? event.state.softScroll : 0;
    navigate(window.location.href, { fromPopState: true, scrollY: scrollY });
  });
})();
