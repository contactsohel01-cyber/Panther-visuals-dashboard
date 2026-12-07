import dotenv from "dotenv";
import session from "express-session";

dotenv.config();

const isProduction = process.env.NODE_ENV === "production";
const secret = String(process.env.SESSION_SECRET || "");

// Production must not silently fall back to a known development secret.
if (isProduction && secret.length < 32) {
  throw new Error(
    "SESSION_SECRET must be set to at least 32 characters in production.",
  );
}

export const isProductionSession = isProduction;

export const sessionMiddleware = session({
  secret: secret || "dev-secret-not-for-production-use",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    // Tests run over plain HTTP; production cookies are HTTPS-only.
    secure: isProduction,
    // Intentionally no maxAge: this preserves the existing browser-session
    // behavior while fixing the flags previously missing.
  },
});

// Regenerates the session on privilege establishment to prevent session
// fixation. The caller must await this before redirecting.
export function establishSession(req, userId) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = String(userId);
      req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
    });
  });
}
