// Owner + Manager theme controller: light/dark toggle with persistence.
// Runs only on owner/manager pages (the toggle is rendered exclusively there).
// Storage failures and private-mode denials fall back to light, never breaking render.
(function () {
  var STORAGE_KEY = "panther-owner-theme";
  var THEME_ATTR = "data-owner-theme";
  var TRANSITION_CLASS = "owner-theme-transition";
  var TRANSITION_MS = 2000;

  var toggle = document.querySelector("[data-owner-theme-toggle]");
  if (
    !toggle ||
    !(
      document.body.classList.contains("layout-owner") ||
      document.body.classList.contains("layout-manager")
    )
  ) {
    return;
  }

  function readStored() {
    try {
      var value = window.localStorage.getItem(STORAGE_KEY);
      return value === "dark" || value === "light" ? value : "light";
    } catch (err) {
      return "light";
    }
  }

  function current() {
    var value = document.body.getAttribute(THEME_ATTR);
    return value === "dark" ? "dark" : "light";
  }

  function paintToggle(theme) {
    var dark = theme === "dark";
    toggle.setAttribute("aria-pressed", dark ? "true" : "false");
    toggle.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
    toggle.setAttribute("title", dark ? "Switch to light mode" : "Switch to dark mode");
  }

  function persist(theme) {
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch (err) {
      // Private mode / disabled storage: keep the in-memory theme only.
    }
  }

  var timer = null;
  function apply(theme) {
    document.body.setAttribute(THEME_ATTR, theme);
    paintToggle(theme);
    persist(theme);
    // Enable the slow cross-fade only for the interaction window so the
    // initial page load never animates from the default.
    document.body.classList.add(TRANSITION_CLASS);
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(function () {
      document.body.classList.remove(TRANSITION_CLASS);
      timer = null;
    }, TRANSITION_MS + 100);
  }

  // Sync with the pre-paint bootstrap (or fall back to light).
  paintToggle(current());

  toggle.addEventListener("click", function () {
    apply(current() === "dark" ? "light" : "dark");
  });
})();
