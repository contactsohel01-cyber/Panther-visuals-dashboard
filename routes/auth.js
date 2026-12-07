import express from "express";
import bcrypt from "bcryptjs";
import { User } from "../models/User.js";
import { requireDb } from "../middleware/requireDb.js";
import { establishSession } from "../config/session.js";
import {
  clearLoginFailures,
  loginRateLimit,
  recordLoginFailure,
} from "../middleware/security.js";

export const authRouter = express.Router();

function dashboardForRole(user) {
  if (user.role === "admin" || user.role === "owner") return "/admin/workspace";
  if (user.role === "editor") return "/editor/projects";
  return "/";
}

authRouter.get("/signup", (req, res) => {
  res.render("auth/signup", { pageTitle: "Sign Up" });
});

authRouter.post("/signup", requireDb, async (req, res) => {
  try {
    const { name, email, password } = req.body || {};
    const safeRole = "client";

    if (!name || !email || !password) {
      req.flash("error", "All fields are required.");
      return res.redirect("/signup");
    }

    const existing = await User.findOne({ email: String(email).toLowerCase().trim() });
    if (existing) {
      req.flash("error", "Email already registered.");
      return res.redirect("/signup");
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    const user = await User.create({
      name: String(name).trim(),
      email: String(email).toLowerCase().trim(),
      passwordHash,
      role: safeRole,
    });

    await establishSession(req, user._id);
    req.flash("success", "Account created.");
    return res.redirect(dashboardForRole(user));
  } catch (err) {
    console.error("Signup error:", err);
    req.flash("error", "Something went wrong. Please try again.");
    return res.redirect("/signup");
  }
});

authRouter.get("/login", (req, res) => {
  res.render("auth/login", { pageTitle: "Login" });
});

authRouter.post("/login", requireDb, loginRateLimit, async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      recordLoginFailure(req);
      req.flash("error", "Email and password are required.");
      return res.redirect("/login");
    }

    const user = await User.findOne({ email: String(email).toLowerCase().trim() });
    if (!user) {
      recordLoginFailure(req);
      req.flash("error", "Invalid credentials.");
      return res.redirect("/login");
    }

    if (user.isActive === false) {
      recordLoginFailure(req);
      req.flash("error", "This account has been disabled.");
      return res.redirect("/login");
    }

    const ok = await bcrypt.compare(String(password), user.passwordHash);
    if (!ok) {
      recordLoginFailure(req);
      req.flash("error", "Invalid credentials.");
      return res.redirect("/login");
    }

    clearLoginFailures(req);
    // Session fixation protection: rotate the session identifier on login.
    await establishSession(req, user._id);
    req.flash("success", "Logged in.");
    return res.redirect(dashboardForRole(user));
  } catch (err) {
    console.error("Login error:", err);
    req.flash("error", "Something went wrong. Please try again.");
    return res.redirect("/login");
  }
});

authRouter.post("/logout", (req, res) => {
  req.session.destroy(() => res.redirect("/"));
});
