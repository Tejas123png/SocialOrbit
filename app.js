require("dotenv").config({ override: true });
const express = require("express");
const path = require("path");
const cookieParser = require("cookie-parser");
const expressLayouts = require("express-ejs-layouts");
const session = require("express-session");

const authRoutes = require("./routes/auth");
const postsRouter = require("./routes/posts");
const oauthRoutes = require("./routes/oauth");
const pageRoutes = require("./routes/pages");
const { requireAuth } = require("./middleware/authMiddleware");

const app = express();

// ── View engine ───────────────────────────────────────────────────────────────
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

// ── Layouts ───────────────────────────────────────────────────────────────────
app.use(expressLayouts);
app.set("layout", "layouts/main");

// ── Static files ──────────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, "public")));

// ── Body parsers ──────────────────────────────────────────────────────────────
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ── Cookie parser (required for Supabase SSR session cookies) ─────────────────
app.use(cookieParser());

// ── Session (required for OAuth PKCE flow temp state) ─────────────────────────
app.use(session({
  secret: process.env.SESSION_SECRET || "default_local_secret",
  resave: false,
  saveUninitialized: false,
  cookie: { secure: process.env.NODE_ENV === "production" }
}));

// ── API routes ────────────────────────────────────────────────────────────────
app.use("/auth", authRoutes);
app.use("/api/posts", requireAuth, postsRouter);
app.use("/api/auth", requireAuth, oauthRoutes);
app.use("/api/uploads", requireAuth, require("./routes/uploads"));

// ── Page routes (public + protected) ─────────────────────────────────────────
app.use("/", pageRoutes);

// ── 404 catch-all ─────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).render("pages/error", {
    title: "Page Not Found",
    currentPage: "",
    message: "The page you're looking for doesn't exist.",
  });
});

// ── Global error handler ──────────────────────────────────────────────────────
app.use((err, req, res, _next) => {
  console.error("[UNHANDLED_ERROR]", { error: err.message, stack: err.stack });
  res.status(500).render("pages/error", {
    title: "Server Error",
    currentPage: "",
    message: "An unexpected server error occurred.",
  });
});

module.exports = app;