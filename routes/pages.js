const express = require("express");
const router = express.Router();
const { requireAuth, redirectIfLoggedIn } = require("../middleware/authMiddleware");
const { getUsageLimits } = require("../services/usageLimitService");

// ═════════════════════════════════════════════════════════════════════════════
// PUBLIC ROUTES
// ═════════════════════════════════════════════════════════════════════════════

router.get("/", (req, res) => res.redirect("/login"));

router.get("/login", redirectIfLoggedIn, (req, res) => {
  res.render("pages/auth/login", {
    title: "Login to SocialOrbit",
    layout: "layouts/auth",
  });
});

router.get("/signup", redirectIfLoggedIn, (req, res) => {
  res.render("pages/auth/signup", {
    title: "Create an Account",
    layout: "layouts/auth",
  });
});

router.get("/connect-accounts", requireAuth, (req, res) => {
  res.render("pages/auth/connectAccounts", {
    title: "Connect Social Accounts",
    layout: "layouts/auth",
  });
});

router.get("/logout", (req, res) => {
  res.render("pages/auth/logout", {
    title: "Logging out...",
    layout: "layouts/auth",
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// PROTECTED PAGE ROUTES
// ═════════════════════════════════════════════════════════════════════════════

router.get("/create", requireAuth, async (req, res) => {
  let editPostData = null;

  if (req.query.edit) {
    const { data: post, error } = await req.supabase
      .from("posts")
      .select("*")
      .eq("id", req.query.edit)
      .eq("user_id", req.user.id)
      .single();

    if (!error && post) {
      editPostData = post;
    }
  }

  // Fetch usage limits for the create page
  const usageLimits = await getUsageLimits(req.supabase, req.user.id);

  res.render("pages/posts/create", {
    title: "Create Post",
    currentPage: "create",
    editPostData: JSON.stringify(editPostData),
    usageLimits: JSON.stringify(usageLimits),
    // Public-safe Supabase config for browser-side direct upload.
    // Never expose SUPABASE_SERVICE_ROLE_KEY here.
    supabaseUrl: process.env.SUPABASE_URL,
    supabaseAnon: process.env.SUPABASE_ANON_KEY,
  });
});



router.get("/settings", requireAuth, (req, res) => {
  res.render("pages/settings/index", {
    title: "Global Settings",
    currentPage: "settings",
  });
});

// ── Dashboard ─────────────────────────────────────────────────────────────────
router.get("/dashboard", requireAuth, async (req, res) => {
  try {
    // Execute RPC and limited queries concurrently
    const [metricsRes, recentPostsRes, upcomingPostsRes] = await Promise.all([
      req.supabase.rpc('get_dashboard_metrics', { p_user_id: req.user.id }),
      req.supabase
        .from('posts')
        .select('id, content, platform, status, created_at')
        .eq('user_id', req.user.id)
        .order('created_at', { ascending: false })
        .limit(5),
      req.supabase
        .from('posts')
        .select('id, content, platform, status, scheduled_at')
        .eq('user_id', req.user.id)
        .eq('status', 'scheduled')
        .order('scheduled_at', { ascending: true })
        .limit(3)
    ]);

    // Handle potential errors securely and gracefully
    if (metricsRes.error) {
      console.error("[DB_ERROR] GET /dashboard RPC", { error: metricsRes.error.message, userId: req.user.id });
      throw new Error("Failed to load dashboard metrics");
    }
    if (recentPostsRes.error) {
      console.error("[DB_ERROR] GET /dashboard Recent Posts", { error: recentPostsRes.error.message, userId: req.user.id });
      throw new Error("Failed to load recent posts");
    }
    if (upcomingPostsRes.error) {
      console.error("[DB_ERROR] GET /dashboard Upcoming Posts", { error: upcomingPostsRes.error.message, userId: req.user.id });
      throw new Error("Failed to load upcoming posts");
    }

    const metricsData = metricsRes.data && metricsRes.data.length > 0 ? metricsRes.data[0] : {
      total_posts: 0, published_posts: 0, scheduled_posts: 0, draft_posts: 0,
      platform_x: 0, platform_instagram: 0, platform_linkedin: 0, platform_facebook: 0
    };

    // 1. Top Summary Cards
    const totalPosts = parseInt(metricsData.total_posts || 0, 10);
    const published = parseInt(metricsData.published_posts || 0, 10);
    const scheduled = parseInt(metricsData.scheduled_posts || 0, 10);
    const drafts = parseInt(metricsData.draft_posts || 0, 10);

    // 2. Recent Posts
    const recentPosts = recentPostsRes.data || [];

    // 3. Upcoming Scheduled Posts
    const upcomingPosts = upcomingPostsRes.data || [];

    // 4. Platform Counts Map
    const platformCounts = {
      x: parseInt(metricsData.platform_x || 0, 10),
      instagram: parseInt(metricsData.platform_instagram || 0, 10),
      linkedin: parseInt(metricsData.platform_linkedin || 0, 10),
      facebook: parseInt(metricsData.platform_facebook || 0, 10)
    };

    // 5. Usage Limits
    const usageLimits = await getUsageLimits(req.supabase, req.user.id);

    res.render("pages/dashboard/index", {
      title: "Dashboard",
      currentPage: "dashboard",
      metrics: { totalPosts, published, scheduled, drafts },
      upcomingPosts,
      recentPosts,
      platformCounts,
      usageLimits: JSON.stringify(usageLimits),
    });
  } catch (err) {
    console.error("[UNEXPECTED_ERROR] GET /dashboard", { error: err.message });
    res.status(500).render("pages/error", {
      title: "Something went wrong",
      currentPage: "dashboard",
      message: "An unexpected error occurred. Please try again.",
    });
  }
});

// View All Content By Platform Route
router.get("/posts/platform/:platform", requireAuth, async (req, res) => {
  try {
    let platform = req.params.platform;
    if (platform === 'x') platform = 'twitter'; // Map back to DB term if queried as x

    const { data: posts, error } = await req.supabase
      .from("posts")
      .select("*")
      .eq("user_id", req.user.id)
      .eq("platform", platform)
      .order("created_at", { ascending: false });

    if (error) throw error;

    const mapped = posts.map((p) => {
      let media_url = p.media_url;
      if (p.media_path && !media_url) {
        media_url = req.supabase.storage.from("media").getPublicUrl(p.media_path).data.publicUrl;
      }
      return { ...p, scheduledAt: p.scheduled_at, media_url };
    });

    res.render("pages/posts/manage", {
      title: `${platform.charAt(0).toUpperCase() + platform.slice(1)} Content`,
      currentPage: "posts",
      posts: mapped,
    });
  } catch (err) {
    console.error("[ERROR] GET /posts/platform", err);
    res.status(500).render("pages/error", {
      title: "Something went wrong",
      currentPage: "dashboard",
      message: "Could not fetch platform posts.",
    });
  }
});

// ── Calendar ──────────────────────────────────────────────────────────────────
router.get("/calendar", requireAuth, async (req, res) => {
  try {
    const today = new Date();
    const year = req.query.year ? parseInt(req.query.year) : today.getFullYear();
    const month =
      req.query.month !== undefined ? parseInt(req.query.month) : today.getMonth();

    const { data: posts, error } = await req.supabase
      .from("posts")
      .select("*")
      .eq("user_id", req.user.id);

    if (error) {
      console.error("[DB_ERROR] GET /calendar", { error: error.message, userId: req.user.id });
      return res.status(500).render("pages/error", {
        title: "Something went wrong",
        currentPage: "calendar",
        message: "We couldn't load your calendar. Please try again.",
      });
    }

    const mapped = posts.map((p) => ({ ...p, scheduledAt: p.scheduled_at || p.created_at }));

    const firstDayOfMonth = new Date(year, month, 1);
    const lastDayOfMonth = new Date(year, month + 1, 0);
    const daysInMonth = lastDayOfMonth.getDate();
    const startingDayOfWeek = firstDayOfMonth.getDay();

    const calendarDays = [];

    for (let i = 0; i < startingDayOfWeek; i++) {
      calendarDays.push({ date: null, posts: [] });
    }

    for (let i = 1; i <= daysInMonth; i++) {
      const currentDateString = new Date(year, month, i).toDateString();
      const dayPosts = mapped.filter((p) => {
        const postDate = new Date(p.scheduled_at || p.created_at);
        return postDate.toDateString() === currentDateString;
      });
      calendarDays.push({
        date: i,
        fullDate: new Date(year, month, i).toISOString(),
        posts: dayPosts,
      });
    }

    while (calendarDays.length % 7 !== 0) {
      calendarDays.push({ date: null, posts: [] });
    }

    res.render("pages/calendar/index", {
      title: "Content Calendar",
      currentPage: "calendar",
      currentYear: year,
      currentMonth: month,
      calendarDays,
      rawPosts: JSON.stringify(mapped),
    });
  } catch (err) {
    console.error("[UNEXPECTED_ERROR] GET /calendar", { error: err.message });
    res.status(500).render("pages/error", {
      title: "Something went wrong",
      currentPage: "calendar",
      message: "An unexpected error occurred. Please try again.",
    });
  }
});

// ── Posts Library ─────────────────────────────────────────────────────────────
router.get("/posts", requireAuth, async (req, res) => {
  try {
    const { data: posts, error } = await req.supabase
      .from("posts")
      .select("*")
      .eq("user_id", req.user.id)
      .order("scheduled_at", { ascending: true, nullsFirst: false });

    if (error) {
      console.error("[DB_ERROR] GET /posts", { error: error.message, userId: req.user.id });
      return res.status(500).render("pages/error", {
        title: "Something went wrong",
        currentPage: "posts",
        message: "We couldn't load your posts. Please try again.",
      });
    }

    const mapped = posts.map((p) => {
      let media_url = p.media_url;
      if (p.media_path && !media_url) {
        media_url = req.supabase.storage.from("media").getPublicUrl(p.media_path).data.publicUrl;
      }
      return { ...p, scheduledAt: p.scheduled_at, media_url };
    });

    res.render("pages/posts/manage", {
      title: "Content Library",
      currentPage: "posts",
      posts: mapped,
    });
  } catch (err) {
    console.error("[UNEXPECTED_ERROR] GET /posts", { error: err.message });
    res.status(500).render("pages/error", {
      title: "Something went wrong",
      currentPage: "posts",
      message: "An unexpected error occurred. Please try again.",
    });
  }
});

// ── Queue ──────────────────────────────────────────────────────────────────────
router.get("/queue", requireAuth, async (req, res) => {
  try {
    const { data: posts, error } = await req.supabase
      .from("posts")
      .select("*")
      .eq("user_id", req.user.id)
      .in("status", ["scheduled", "published"])
      .order("scheduled_at", { ascending: true });

    if (error) {
      console.error("[DB_ERROR] GET /queue", { error: error.message, userId: req.user.id });
      return res.status(500).render("pages/error", {
        title: "Something went wrong",
        currentPage: "queue",
        message: "We couldn't load your queue. Please try again.",
      });
    }

    const mapped = (posts || []).map((p) => {
      let media_url = p.media_url;
      if (p.media_path && !media_url) {
        media_url = req.supabase.storage.from("media").getPublicUrl(p.media_path).data.publicUrl;
      }
      return { ...p, scheduledAt: p.scheduled_at, media_url };
    });

    res.render("pages/queue/index", {
      title: "Publishing Queue",
      currentPage: "queue",
      posts: mapped,
    });
  } catch (err) {
    console.error("[UNEXPECTED_ERROR] GET /queue", { error: err.message });
    res.status(500).render("pages/error", {
      title: "Something went wrong",
      currentPage: "queue",
      message: "An unexpected error occurred. Please try again.",
    });
  }
});

module.exports = router;
