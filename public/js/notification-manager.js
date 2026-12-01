// Client half of the notification bell. The markup and the CSS classes already
// live in views/partials/header.ejs and public/styles.css; this file is the
// missing behaviour behind them.
//
// Server contract (routes/workflow.js):
//   GET  /api/notifications                -> { notifications: [...] }
//   GET  /api/notifications/unread-count   -> { count }
//   POST /api/notifications/:id/read       -> { success }
//   POST /api/notifications/read-all       -> { success }
//   socket "notification"                  -> one notification payload
(function () {
  "use strict";

  function formatWhen(value) {
    if (!value) return "";
    var date = new Date(value);
    if (isNaN(date.getTime())) return "";
    var diffMinutes = Math.round((Date.now() - date.getTime()) / 60000);
    if (diffMinutes < 1) return "just now";
    if (diffMinutes < 60) return diffMinutes + "m ago";
    if (diffMinutes < 1440) return Math.round(diffMinutes / 60) + "h ago";
    return date.toLocaleDateString("en-IN");
  }

  function NotificationBell(options) {
    options = options || {};
    this.role = options.role || null;
    this.userId = options.userId || null;
    this.socketUrl = options.socketUrl || "";
    this.bell = document.querySelector("[data-notif-bell]");
    this.badge = document.querySelector("[data-notif-badge]");
    this.dropdown = document.querySelector("[data-notif-dropdown]");
    this.list = document.querySelector("[data-notif-list]");
    this.markAllButton = document.querySelector("[data-mark-all-read]");
    this.socket = null;
    this.loaded = false;
    this.items = [];

    if (!this.bell || !this.dropdown || !this.list) return;
    this.bind();
    this.refreshCount();
    this.connect();
  }

  NotificationBell.prototype.bind = function () {
    var self = this;

    this.bell.addEventListener("click", function (event) {
      event.stopPropagation();
      self.toggle();
    });

    document.addEventListener("click", function (event) {
      if (!self.dropdown.classList.contains("is-visible")) return;
      if (self.dropdown.contains(event.target) || self.bell.contains(event.target)) return;
      self.close();
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") self.close();
    });

    if (this.markAllButton) {
      this.markAllButton.addEventListener("click", function (event) {
        event.stopPropagation();
        self.markAllRead();
      });
    }
  };

  NotificationBell.prototype.toggle = function () {
    var open = this.dropdown.classList.toggle("is-visible");
    this.bell.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) this.load();
  };

  NotificationBell.prototype.close = function () {
    this.dropdown.classList.remove("is-visible");
    this.bell.setAttribute("aria-expanded", "false");
  };

  NotificationBell.prototype.refreshCount = function () {
    var self = this;
    fetch("/api/notifications/unread-count", { headers: { accept: "application/json" } })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (data && typeof data.count === "number") self.setBadge(data.count);
      })
      .catch(function () {});
  };

  NotificationBell.prototype.setBadge = function (count) {
    if (!this.badge) return;
    this.badge.textContent = count > 99 ? "99+" : String(count);
    this.badge.style.display = count > 0 ? "" : "none";
  };

  NotificationBell.prototype.bumpBadge = function () {
    if (!this.badge) return;
    var current = parseInt(this.badge.textContent, 10) || 0;
    this.setBadge(current + 1);
  };

  NotificationBell.prototype.load = function () {
    var self = this;
    if (this.loaded) return;
    this.loaded = true;
    this.list.textContent = "";

    var loading = document.createElement("li");
    loading.className = "notif-item";
    var loadingText = document.createElement("p");
    loadingText.className = "notif-msg";
    loadingText.style.padding = "12px 14px";
    loadingText.textContent = "Loading…";
    loading.appendChild(loadingText);
    this.list.appendChild(loading);

    fetch("/api/notifications", { headers: { accept: "application/json" } })
      .then(function (res) { return res.ok ? res.json() : { notifications: [] }; })
      .then(function (data) {
        self.items = (data && data.notifications) || [];
        self.render();
        var unread = self.items.filter(function (item) { return !item.read; }).length;
        self.setBadge(unread);
      })
      .catch(function () {
        self.loaded = false;
        self.list.textContent = "";
        var errorItem = document.createElement("li");
        errorItem.className = "notif-item";
        var errorText = document.createElement("p");
        errorText.className = "notif-msg";
        errorText.style.padding = "12px 14px";
        errorText.textContent = "Could not load notifications.";
        errorItem.appendChild(errorText);
        self.list.appendChild(errorItem);
      });
  };

  NotificationBell.prototype.render = function () {
    var self = this;
    this.list.textContent = "";

    if (!this.items.length) {
      var empty = document.createElement("li");
      empty.className = "notif-item";
      var emptyText = document.createElement("p");
      emptyText.className = "notif-msg";
      emptyText.style.padding = "12px 14px";
      emptyText.textContent = "No notifications yet.";
      empty.appendChild(emptyText);
      this.list.appendChild(empty);
      return;
    }

    this.items.forEach(function (notification) {
      var row = document.createElement("li");
      row.className = "notif-item" + (notification.read ? "" : " notif-item--unread");

      var link = document.createElement("a");
      link.className = "notif-link";
      link.href = notification.actionUrl || "#";
      link.addEventListener("click", function () {
        if (!notification.read) self.markRead(notification._id);
      });

      var title = document.createElement("p");
      title.className = "notif-title";
      title.textContent = notification.title || "Notification";
      link.appendChild(title);

      if (notification.message) {
        var message = document.createElement("p");
        message.className = "notif-msg";
        message.textContent = notification.message;
        link.appendChild(message);
      }

      var when = document.createElement("p");
      when.className = "notif-time";
      when.textContent = formatWhen(notification.createdAt);
      link.appendChild(when);

      row.appendChild(link);
      self.list.appendChild(row);
    });
  };

  NotificationBell.prototype.markRead = function (id) {
    if (!id) return;
    var self = this;
    fetch("/api/notifications/" + id + "/read", {
      method: "POST",
      headers: { accept: "application/json" },
    })
      .then(function (res) {
        if (!res.ok) return;
        self.items = self.items.map(function (item) {
          if (String(item._id) !== String(id)) return item;
          return Object.assign({}, item, { read: true });
        });
        self.render();
        var unread = self.items.filter(function (item) { return !item.read; }).length;
        self.setBadge(unread);
      })
      .catch(function () {});
  };

  NotificationBell.prototype.markAllRead = function () {
    var self = this;
    fetch("/api/notifications/read-all", {
      method: "POST",
      headers: { accept: "application/json" },
    })
      .then(function (res) {
        if (!res.ok) return;
        self.items = self.items.map(function (item) {
          return Object.assign({}, item, { read: true });
        });
        self.render();
        self.setBadge(0);
        if (self.loaded) self.setBadge(0);
      })
      .catch(function () {});
  };

  NotificationBell.prototype.connect = function () {
    if (typeof window.io !== "function") return;

    var self = this;
    try {
      this.socket = this.socketUrl ? window.io(this.socketUrl) : window.io();
    } catch (err) {
      return;
    }

    this.socket.on("connect", function () {
      if (self.userId) self.socket.emit("user:join", self.userId);
      if (self.role) self.socket.emit("role:join", self.role);
    });

    this.socket.on("notification", function (notification) {
      if (!notification) return;
      self.items = [notification].concat(self.items).slice(0, 50);
      if (self.dropdown.classList.contains("is-visible")) self.render();
      self.bumpBadge();
    });
  };

  window.NotificationBell = NotificationBell;

  // The bell markup is rendered for signed-in users on every page, so attach
  // once the document is parsed instead of from an inline script.
  function autoInit() {
    var bell = document.querySelector("[data-notif-bell]");
    if (!bell) return;
    var body = document.body;
    new NotificationBell({
      role: body.getAttribute("data-role"),
      userId: body.getAttribute("data-user-id"),
      socketUrl: "",
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", autoInit);
  } else {
    autoInit();
  }
})();
