import express from "express";
import helmet from "helmet";
import compression from "compression";
import flash from "connect-flash";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import connectDb from "./config/db.js";
import { sessionMiddleware } from "./config/session.js";
import { attachUser } from "./middleware/auth.js";
import { csrfOriginProtection } from "./middleware/security.js";
import { authRouter } from "./routes/auth.js";
import { adminRouter } from "./routes/admin.js";
import { workflowRouter } from "./routes/workflow.js";
import { ownerRouter } from "./routes/owner.js";
import { initSocket } from "./socket/index.js";
import { renderNotes } from "./utils/renderNotes.js";

dotenv.config();

process.on("unhandledRejection", (reason, promise) => {
  console.error("=== UNHANDLED PROMISE REJECTION ===");
  console.error("Reason:", reason);
  if (reason instanceof Error) {
    console.error("Stack trace:", reason.stack);
  } else {
    console.error("(Reason is not an Error object; no stack trace available)");
  }
  console.error("Promise:", promise);
});

process.on("uncaughtException", (err) => {
  console.error("=== UNCAUGHT EXCEPTION ===");
  console.error("Error:", err.message);
  console.error("Stack trace:", err.stack);
  process.exit(1);
});

const app = express();

// Honour X-Forwarded-* only when the deployment explicitly opts in. Production
// HTTPS cookies require TRUST_PROXY=1 behind a TLS-terminating proxy.
app.set("trust proxy", process.env.TRUST_PROXY === "1");

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        fontSrc: ["'self'", "data:"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        imgSrc: ["'self'", "data:"],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        scriptSrcAttr: ["'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        connectSrc: ["'self'", "ws:", "wss:"],
        // Tests and local development run on plain HTTP; production should
        // enforce HTTPS at the proxy layer.
        upgradeInsecureRequests: null,
      },
    },
  }),
);

// Reject cross-site state-changing requests before any body parsing.
app.use(csrfOriginProtection);
// Text responses are 4-40x smaller on the wire; images are already compressed and
// fall below the default 1 KB threshold check.
app.use(compression());

const port = Number(process.env.PORT || 7000);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

app.locals.renderNotes = renderNotes;

app.use(
  express.static(path.join(__dirname, "public"), {
    maxAge: "1h",
    // Images and fonts rarely change: let the browser keep them for a week.
    setHeaders(res, filePath) {
      if (/\.(?:jpe?g|png|gif|svg|webp|ico|woff2?|ttf)$/i.test(filePath)) {
        res.setHeader("Cache-Control", "public, max-age=604800");
      }
    },
  }),
);

app.use(express.urlencoded({ extended: true, parameterLimit: 1000 }));
app.use(express.json({ limit: "1mb" }));

app.use(sessionMiddleware);

app.use(flash());

app.use(attachUser);

app.use(async (req, res, next) => {
  res.locals.currentUser = req.user
    ? {
        id: req.user._id,
        role: req.user.role,
        name: req.user.name,
      }
    : null;

  res.locals.flash = {
    success: req.flash("success"),
    error: req.flash("error"),
  };



  next();
});

app.get("/", (req, res) => {
  if (req.user) {
    const role = req.user.role;
    if (role === "admin" || role === "owner") return res.redirect("/admin/workspace");
    if (role === "editor") return res.redirect("/editor/projects");
    return res.redirect("/");
  }
  res.render("home", { pageTitle: null });
});

app.use(authRouter);
app.use(workflowRouter);
app.use("/admin", adminRouter);
app.use("/admin", ownerRouter);

app.use((err, req, res, _next) => {
  console.error("=== GLOBAL EXPRESS ERROR HANDLER ===");
  console.error("Request:", req.method, req.originalUrl);
  console.error("Error:", err.message || err);
  if (err instanceof Error) {
    console.error("Stack trace:", err.stack);
  } else {
    console.error("(Error is not an Error instance)");
  }

  if (req.path.startsWith("/api/")) {
    return res.status(500).json({ error: "Internal server error." });
  }

  req.flash("error", "Something went wrong. Please try again.");
  const fallback =
    req.headers.referer ||
    (req.user?.role === "admin" ? "/admin" : "/");
  res.status(500).redirect(fallback);
});

function logMongoConnectError(err) {
  const isDev = process.env.NODE_ENV !== "production";
  console.error("Server not started because MongoDB could not connect.");
  // Safe diagnostics only (no URI/credentials). Detailed in dev; summary always.
  console.error("MongoDB error:", {
    name: err?.name,
    message: err?.message,
    code: err?.code ?? null,
    codeName: err?.codeName ?? null,
  });

  const reason = err?.reason;
  if (reason?.servers && typeof reason.servers.forEach === "function") {
    const servers = [];
    reason.servers.forEach((desc, addr) => {
      const e = desc?.error;
      servers.push({
        addr,
        type: desc?.type,
        error: e?.message || null,
        code: e?.code ?? null,
      });
    });
    console.error("MongoDB server selection:", { type: reason?.type ?? null, servers });
  }

  if (isDev) {
    const cause = err?.cause ?? err?.reason?.servers?.values?.().next?.()?.value?.error?.cause;
    if (cause) console.error("MongoDB cause:", { name: cause?.name, message: cause?.message, code: cause?.code ?? null });
    console.error("Hint: verify Atlas Network Access IP allowlist, cluster status (not paused), and that MONGODB_URI credentials/db name are correct.");
  } else {
    console.error("Check server logs and MongoDB Atlas/network configuration.");
  }
}

try {
  await connectDb();
} catch (e) {
  logMongoConnectError(e);
  process.exit(1);
}

const server = app.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`);
});

initSocket(server);
