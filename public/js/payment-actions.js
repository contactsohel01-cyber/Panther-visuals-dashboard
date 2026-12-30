// Inline "Pay" buttons. The server decides whether a button is rendered and
// re-checks authority on the POST route, so this script only confirms, posts,
// and reloads. A disabled button prevents a second click in the same tab.
(function () {
  document.addEventListener("click", function (event) {
    var btn = event.target.closest(".js-pay-project");
    if (!btn || btn.disabled) return;

    var url = btn.getAttribute("data-pay-url");
    var name = btn.getAttribute("data-project-name") || "this project";
    if (!url) return;

    if (!window.confirm("Mark the pending payment for \"" + name + "\" as paid? This cannot be undone.")) {
      return;
    }

    btn.disabled = true;
    var original = btn.textContent;
    btn.textContent = "Processing...";

    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({}),
    })
      .then(function (r) { return r.json().then(function (data) { return { ok: r.ok, data: data }; }); })
      .then(function (result) {
        if (result.ok && result.data.success) {
          window.location.reload();
          return;
        }
        window.alert((result.data && result.data.error) || "Failed to mark payment.");
        btn.disabled = false;
        btn.textContent = original;
      })
      .catch(function () {
        window.alert("Network error.");
        btn.disabled = false;
        btn.textContent = original;
      });
  });
})();
