(function () {
  const textarea        = document.getElementById("postContent");
  if (!textarea) return;

  const charCount       = document.getElementById("charCount");
  const hashtagsDiv     = document.getElementById("hashtags");
  const emojiToggle     = document.getElementById("emoji-toggle");
  const emojiPicker     = document.getElementById("emojiPicker");
  const errorMsg        = document.getElementById("platformError");
  const modeButtons     = document.querySelectorAll(".schedule-mode");
  const schedulerInputs = document.getElementById("schedulerInputs");
  const scheduleDate    = document.getElementById("scheduleDate");
  const scheduleTime    = document.getElementById("scheduleTime");
  const saveDraftBtn    = document.getElementById("saveDraftBtn");
  const publishBtn      = document.getElementById("publishBtn");
  const scheduleBtn     = document.getElementById("scheduleBtn");

  // Upload progress UI elements (added by mediaupload.ejs)
  const uploadProgressEl  = document.getElementById("mediaUploadProgress");
  const uploadBarEl       = document.getElementById("mediaUploadBar");
  const uploadPercentEl   = document.getElementById("mediaUploadPercent");
  const uploadStatusText  = document.getElementById("mediaUploadStatusText");

  const CHAR_LIMITS = {
    x:  280,
    linkedin: 3000,
  };

  // Allowed types / max size validated client-side (UX only; real enforcement is RLS + bucket limits)
  const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp", "video/mp4", "video/webm", "video/quicktime"];
  const MAX_FILE_BYTES = 50 * 1024 * 1024; // 50 MB

  let selectedPlatforms = [];
  let scheduleMode      = "now";

  const postData = {
    content:     "",
    platforms:   [],
    scheduledAt: null,
  };

  // ─── Supabase browser client ─────────────────────────────────────────────────
  // Lazily instantiated once; only created on pages that inject SUPABASE_URL.
  // We use this only for synchronous utility functions like getPublicUrl.
  // No authentication methods (e.g. auth.getUser()) are called here.

  let _supabaseClient = null;

  function getSupabaseClient() {
    if (_supabaseClient) return _supabaseClient;
    if (!window.supabase || !window.SUPABASE_URL || !window.SUPABASE_ANON) {
      throw new Error("Supabase browser client is not available. Check that SUPABASE_URL and SUPABASE_ANON are injected.");
    }
    _supabaseClient = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON);
    return _supabaseClient;
  }

  // ─── Upload progress helpers ─────────────────────────────────────────────────

  function showUploadProgress(pct, label) {
    if (!uploadProgressEl) return;
    uploadProgressEl.classList.remove("hidden");
    if (uploadBarEl) uploadBarEl.style.width = `${pct}%`;
    if (uploadPercentEl) uploadPercentEl.textContent = `${pct}%`;
    if (uploadStatusText && label) uploadStatusText.textContent = label;
  }

  function hideUploadProgress() {
    if (!uploadProgressEl) return;
    uploadProgressEl.classList.add("hidden");
    if (uploadBarEl) uploadBarEl.style.width = "0%";
    if (uploadPercentEl) uploadPercentEl.textContent = "0%";
  }

  // ─── Direct upload to Supabase Storage via Signed URL ───────────────────────
  //
  // Uploads `file` directly from the browser to the "media" bucket by first
  // requesting a signed upload URL from the authenticated Express backend.
  // Returns { storagePath } on success.

  async function uploadMediaToSupabase(file) {
    // 1. Request Signed Upload URL from backend
    showUploadProgress(10, "Preparing upload…");
    const signRes = await fetch("/api/uploads/sign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: file.name, contentType: file.type }),
    });

    const signData = await signRes.json();
    if (!signData.success || !signData.data) {
      throw new Error(signData.error || "Failed to get signed upload URL.");
    }

    const { uploadUrl, storagePath, token } = signData.data;

    // 2. Animate progress bar (indeterminate simulation)
    let fakeProgress = 10;
    const progressTimer = setInterval(() => {
      if (fakeProgress < 80) {
        fakeProgress += 5 + Math.random() * 5;
        showUploadProgress(Math.min(Math.round(fakeProgress), 80), "Uploading media…");
      }
    }, 300);

    try {
      // 3. Upload file directly to Supabase using the signed URL
      // We can use the unauthenticated Supabase JS client since we have the token
      const sb = getSupabaseClient();
      const { error: uploadError } = await sb.storage
        .from("media")
        .uploadToSignedUrl(storagePath, token, file, {
          contentType: file.type,
          upsert: false,
        });

      clearInterval(progressTimer);

      if (uploadError) {
        throw new Error(`Storage upload failed: ${uploadError.message}`);
      }

      showUploadProgress(100, "Upload complete ✓");
      setTimeout(hideUploadProgress, 1200);

      return { storagePath };
    } catch (err) {
      clearInterval(progressTimer);
      hideUploadProgress();
      throw err;
    }
  }

  // ─── Cleanup an orphaned upload ───────────────────────────────────────────────
  // Without a browser session, the browser cannot delete objects (RLS).
  // Abandoned uploads will be cleaned up by a backend cron job instead.
  async function cleanupOrphanedUpload(storagePath) {
    if (!storagePath) return;
    console.info("[CLEANUP] Orphaned upload tracking noted for background cleanup:", storagePath);
  }

  // ─── Helpers ────────────────────────────────────────────────────────────────

  function getActiveLimit() {
    return selectedPlatforms.reduce((min, p) => {
      const limit = CHAR_LIMITS[p];
      return limit ? (min === null ? limit : Math.min(min, limit)) : min;
    }, null);
  }

  function renderCharCount() {
    if (!charCount) return;
    const count       = textarea.value.length;
    const activeLimit = getActiveLimit();

    charCount.textContent = activeLimit ? `${count} / ${activeLimit}` : count;

    if (activeLimit && count > activeLimit) {
      charCount.style.color = "red";
    } else if (activeLimit && count > activeLimit * 0.9) {
      charCount.style.color = "orange";
    } else {
      charCount.style.color = "#a09b97";
    }
  }

  function renderUsageLimits() {
    const limits = window.USAGE_LIMITS;
    if (!limits) return;

    const postCountStr = document.getElementById("createPostCredits");
    if (postCountStr) postCountStr.textContent = `${limits.postCredits} / ${limits.maxPost}`;

    const scheduleCountStr = document.getElementById("createScheduleCredits");
    if (scheduleCountStr) scheduleCountStr.textContent = `${limits.scheduleCredits} / ${limits.maxSchedule}`;

    const postIndicator = document.getElementById("postCreditIndicator");
    const scheduleIndicator = document.getElementById("scheduleCreditIndicator");

    if (postIndicator) postIndicator.classList.toggle("exhausted", limits.postCredits <= 0);
    if (scheduleIndicator) scheduleIndicator.classList.toggle("exhausted", limits.scheduleCredits <= 0);
  }

  function updateActionButtons() {
    const canAct =
      postData.content.trim() !== "" &&
      postData.platforms.length > 0;

    const limits = window.USAGE_LIMITS || { postCredits: 1, scheduleCredits: 1 };

    if (publishBtn) {
      const isExhausted = limits.postCredits <= 0;
      publishBtn.disabled = !canAct || isExhausted;
      publishBtn.classList.toggle("hidden", postData.scheduledAt !== null);
      publishBtn.classList.toggle("btn-limit-reached", isExhausted);

      const warning = document.getElementById("postLimitWarning");
      if (warning) {
        warning.classList.toggle("hidden", !isExhausted || postData.scheduledAt !== null);
      }
    }

    if (scheduleBtn) {
      const isExhausted = limits.scheduleCredits <= 0;
      scheduleBtn.disabled = !(canAct && postData.scheduledAt instanceof Date) || isExhausted;
      scheduleBtn.classList.toggle("hidden", postData.scheduledAt === null);
      scheduleBtn.classList.toggle("btn-limit-reached", isExhausted);

      const warning = document.getElementById("scheduleLimitWarning");
      if (warning) {
        warning.classList.toggle("hidden", !isExhausted || postData.scheduledAt === null);
      }
    }
  }

  // ─── Emoji picker ───────────────────────────────────────────────────────────

  if (emojiToggle && emojiPicker) {
    emojiToggle.addEventListener("click", () => {
      emojiPicker.classList.toggle("hidden");
      emojiToggle.classList.toggle("active");
    });
  }

  document.querySelectorAll(".emoji-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      textarea.value += btn.innerText;
      textarea.dispatchEvent(new Event("input"));
    });
  });

  // ─── Textarea input ─────────────────────────────────────────────────────────

  textarea.addEventListener("input", () => {
    postData.content = textarea.value;
    renderCharCount();
    updateActionButtons();

    if (hashtagsDiv) {
      const hashtags = textarea.value.match(/#\w+/g) || [];
      hashtagsDiv.innerHTML = hashtags
        .map((tag) => `<span class="hashtag-tag">${tag}</span>`)
        .join("");
    }
  });

  // ─── Platform selector ──────────────────────────────────────────────────────

  function updatePlatformUI(statuses) {
    document.querySelectorAll(".platform-btn-wrapper").forEach((wrapper) => {
      const btn = wrapper.querySelector(".platform-btn");
      if (!btn) return;
      const badge = wrapper.querySelector(".platform-disconnected-badge");
      const reconnect = wrapper.querySelector(".platform-reconnect-link");
      const platform = btn.dataset.platform;

      const lookupKey = platform === "x" ? "twitter" : platform;
      const statusObj = statuses[lookupKey];
      const isActive = statusObj && statusObj.status === "active";
      const isBroken = statusObj && (statusObj.status === "disconnected" || statusObj.status === "unknown");

      btn.dataset.platformStatus = statusObj ? statusObj.status : "undefined";

      if (!isActive) {
        btn.disabled = true;
        btn.classList.add("opacity-50", "cursor-not-allowed");

        if (isBroken) {
          if (badge) badge.classList.remove("hidden");
          if (reconnect) {
            reconnect.textContent = "Reconnect";
            reconnect.classList.remove("hidden", "text-blue-500");
            reconnect.classList.add("text-red-500");
          }
        } else {
          if (badge) badge.classList.add("hidden");
          if (reconnect) {
            reconnect.textContent = "Connect";
            reconnect.classList.remove("hidden", "text-red-500");
            reconnect.classList.add("text-blue-500");
          }
        }

        if (selectedPlatforms.includes(platform)) {
          selectedPlatforms = selectedPlatforms.filter((p) => p !== platform);
          btn.classList.remove("active");
          postData.platforms = selectedPlatforms;
        }
      } else {
        btn.disabled = false;
        btn.classList.remove("opacity-50", "cursor-not-allowed");
        if (badge) badge.classList.add("hidden");
        if (reconnect) reconnect.classList.add("hidden");
      }
    });

    renderCharCount();
    updateActionButtons();
  }

  document.addEventListener("connectionStatusChanged", (e) => {
    updatePlatformUI(e.detail);
  });

  if (window.appState && window.appState.connectionStatus) {
    setTimeout(() => updatePlatformUI(window.appState.connectionStatus), 0);
  }

  document.querySelectorAll(".platform-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const platform = btn.dataset.platform;

      if (selectedPlatforms.includes(platform)) {
        selectedPlatforms = selectedPlatforms.filter((p) => p !== platform);
        btn.classList.remove("active");
      } else {
        selectedPlatforms.push(platform);
        btn.classList.add("active");
      }

      postData.platforms = selectedPlatforms;

      if (errorMsg) {
        errorMsg.classList.toggle("hidden", selectedPlatforms.length > 0);
      }

      renderCharCount();
      updateActionButtons();
    });
  });

  // ─── Scheduler mode toggle ──────────────────────────────────────────────────

  modeButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      scheduleMode = btn.dataset.mode;

      modeButtons.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");

      if (scheduleMode === "schedule") {
        schedulerInputs?.classList.remove("hidden");
      } else {
        schedulerInputs?.classList.add("hidden");
        if (scheduleDate) scheduleDate.value = "";
        if (scheduleTime) scheduleTime.value = "";
        postData.scheduledAt = null;
      }

      updateActionButtons();
    });
  });

  // ─── Date + time ────────────────────────────────────────────────────────────

  function updateSchedule() {
    if (!scheduleDate || !scheduleTime) return;
    if (scheduleMode !== "schedule") return;

    const date = scheduleDate.value;
    const time = scheduleTime.value;

    if (!date || !time) {
      postData.scheduledAt = null;
      updateActionButtons();
      return;
    }

    const dt = new Date(`${date}T${time}`);

    if (dt > new Date()) {
      postData.scheduledAt = dt;
    } else {
      postData.scheduledAt = null;
      document.getElementById("dateError")?.classList.remove("hidden");
    }

    updateActionButtons();
  }

  if (scheduleDate) scheduleDate.addEventListener("change", updateSchedule);
  if (scheduleTime) scheduleTime.addEventListener("change", updateSchedule);

  if (scheduleDate) {
    scheduleDate.addEventListener("input", () => {
      const val = scheduleDate.value;
      if (!val) return;
      const parts = val.split("-");
      if (parts[0] && parts[0].length > 4) {
        parts[0] = parts[0].slice(0, 4);
        scheduleDate.value = parts.join("-");
        updateSchedule();
      }
    });
  }

  // ─── Action buttons ─────────────────────────────────────────────────────────

  /**
   * Core two-phase post submission.
   *
   * Phase 1 (if a file is selected):
   *   Upload the file directly from the browser to Supabase Storage.
   *   Receive back a storagePath (e.g. "userId/uuid-file.jpg").
   *
   * Phase 2:
   *   POST JSON metadata only to Express.
   *   No file data ever reaches the Node.js server.
   *
   * On Express failure after a successful upload, the orphaned Storage object
   * is cleaned up automatically.
   *
   * @param {string} action  "publish" | "schedule" | "draft"
   */
  async function submitPost(action) {
    const mediaInput = document.getElementById("mediaInput");
    let storagePath  = null;

    // ── Frontend UX validation (not a security control) ────────────────────────
    if (mediaInput && mediaInput.files.length > 0) {
      const file = mediaInput.files[0];

      if (!ALLOWED_TYPES.includes(file.type)) {
        if (window.Toast) window.Toast.show("Unsupported file type. Use JPEG, PNG, GIF, WebP, MP4, or WebM.", "error");
        else alert("Unsupported file type.");
        return;
      }

      if (file.size > MAX_FILE_BYTES) {
        if (window.Toast) window.Toast.show("File is too large. Maximum size is 50 MB.", "error");
        else alert("File is too large. Maximum is 50 MB.");
        return;
      }

      // ── Phase 1: Direct upload to Supabase Storage ──────────────────────────
      try {
        const result = await uploadMediaToSupabase(file);
        storagePath = result.storagePath;
      } catch (uploadErr) {
        console.error("[UPLOAD] Media upload failed:", uploadErr);
        if (window.Toast) window.Toast.show(`Media upload failed: ${uploadErr.message}`, "error");
        else alert(`Media upload failed: ${uploadErr.message}`);
        return; // Abort — do not create a post without the intended media
      }
    }

    // ── Phase 2: Metadata-only POST to Express ─────────────────────────────────
    let apiUrl    = "/api/posts/create";
    let apiMethod = "POST";
    if (window.EDIT_POST && window.EDIT_POST.id) {
      apiUrl    = `/api/posts/${window.EDIT_POST.id}`;
      apiMethod = "PUT";
    }

    const payload = {
      content:     postData.content,
      platforms:   postData.platforms,
      scheduledAt: postData.scheduledAt ? postData.scheduledAt.toISOString() : null,
      action,
    };
    if (storagePath) {
      payload.mediaPath = storagePath;
    }

    try {
      const response = await fetch(apiUrl, {
        method: apiMethod,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json();

      if (data.success) {
        if (window.Toast) {
          window.Toast.show(data.message, "success");
        } else {
          alert(data.message);
        }

        // Show per-platform publish results
        if (data.data && data.data.publishResults) {
          Object.entries(data.data.publishResults).forEach(([platform, result]) => {
            if (result.published) {
              if (window.Toast) window.Toast.show(`Successfully published to ${platform}`, "success");
            } else {
              const action = result.status === "disconnected" ? { label: "Reconnect", href: "/connect-accounts" } : null;
              if (window.Toast) window.Toast.show(`Failed on ${platform}: ${result.error}`, "error", { action, duration: 10000 });
            }
          });
        }
      } else {
        // ── Cleanup orphaned upload if API call failed ──────────────────────────
        if (storagePath) {
          await cleanupOrphanedUpload(storagePath);
        }

        if (window.Toast) {
          window.Toast.show(data.error || "Failed to publish post.", "error");
          if (data.data && data.data.publishResults) {
            Object.entries(data.data.publishResults).forEach(([platform, result]) => {
              if (!result.published) {
                const action = result.status === "disconnected" ? { label: "Reconnect", href: "/connect-accounts" } : null;
                window.Toast.show(`Failed on ${platform}: ${result.error}`, "error", { action, duration: 10000 });
              }
            });
          }
        } else {
          alert(data.error || "Failed to publish post.");
        }
      }
    } catch (fetchErr) {
      console.error("Error submitting post:", fetchErr);
      // Cleanup orphaned upload if the network call itself failed
      if (storagePath) {
        await cleanupOrphanedUpload(storagePath);
      }
      if (window.Toast) window.Toast.show("An error occurred while submitting the post.", "error");
      else alert("An error occurred while submitting the post.");
    }
  }

  // ─── Save Draft ─────────────────────────────────────────────────────────────

  saveDraftBtn?.addEventListener("click", async () => {
    if (!postData.content.trim()) {
      alert("Please write some content before saving a draft.");
      return;
    }
    if (postData.platforms.length === 0) {
      alert("Please select at least one platform.");
      return;
    }

    saveDraftBtn.disabled = true;
    const originalText = saveDraftBtn.innerText;
    saveDraftBtn.innerText = "Saving...";

    const mediaInput = document.getElementById("mediaInput");
    let storagePath  = null;

    // Upload media if present (drafts can include media)
    if (mediaInput && mediaInput.files.length > 0) {
      const file = mediaInput.files[0];

      if (!ALLOWED_TYPES.includes(file.type)) {
        if (window.Toast) window.Toast.show("Unsupported file type.", "error");
        saveDraftBtn.innerText = originalText;
        saveDraftBtn.disabled = false;
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        if (window.Toast) window.Toast.show("File too large. Maximum is 50 MB.", "error");
        saveDraftBtn.innerText = originalText;
        saveDraftBtn.disabled = false;
        return;
      }

      try {
        const result = await uploadMediaToSupabase(file);
        storagePath = result.storagePath;
      } catch (uploadErr) {
        if (window.Toast) window.Toast.show(`Media upload failed: ${uploadErr.message}`, "error");
        saveDraftBtn.innerText = originalText;
        saveDraftBtn.disabled = false;
        return;
      }
    }

    let apiUrl    = "/api/posts/create";
    let apiMethod = "POST";
    if (window.EDIT_POST && window.EDIT_POST.id) {
      apiUrl    = `/api/posts/${window.EDIT_POST.id}`;
      apiMethod = "PUT";
    }

    const payload = {
      content:   postData.content,
      platforms: postData.platforms,
      action:    "draft",
    };
    if (storagePath) {
      payload.mediaPath = storagePath;
    }

    try {
      const response = await fetch(apiUrl, {
        method: apiMethod,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json();

      if (data.status === "success") {
        saveDraftBtn.innerText = "Draft Saved ✓";
        saveDraftBtn.style.background = "var(--success-color, #10b981)";
        setTimeout(() => {
          saveDraftBtn.innerText = originalText;
          saveDraftBtn.style.background = "";
          saveDraftBtn.disabled = false;
        }, 2000);
      } else {
        // Cleanup orphaned upload if draft save failed
        if (storagePath) {
          await cleanupOrphanedUpload(storagePath);
        }
        alert("Failed to save draft.");
        saveDraftBtn.innerText = originalText;
        saveDraftBtn.disabled = false;
      }
    } catch (error) {
      console.error("Error saving draft:", error);
      if (storagePath) {
        await cleanupOrphanedUpload(storagePath);
      }
      alert("An error occurred while saving the draft.");
      saveDraftBtn.innerText = originalText;
      saveDraftBtn.disabled = false;
    }
  });

  publishBtn?.addEventListener("click", () => {
    if (!publishBtn.disabled) {
      publishBtn.disabled = true;
      publishBtn.innerText = "Publishing...";
      submitPost("publish").finally(() => {
        publishBtn.disabled = false;
        publishBtn.innerText = "🚀 Publish Now";
      });
    }
  });

  scheduleBtn?.addEventListener("click", () => {
    if (!scheduleBtn.disabled) {
      scheduleBtn.disabled = true;
      scheduleBtn.innerText = "Scheduling...";
      submitPost("schedule").finally(() => {
        scheduleBtn.disabled = false;
        scheduleBtn.innerText = "⏰ Schedule Post";
      });
    }
  });

  // ─── Init — Edit mode hydration ─────────────────────────────────────────────

  if (window.EDIT_POST) {
    const ep = window.EDIT_POST;

    // 1. Textarea
    textarea.value = ep.content;
    postData.content = ep.content;

    // 2. Platform (locked — DB row belongs exclusively to one platform)
    selectedPlatforms = [ep.platform];
    postData.platforms = selectedPlatforms;

    document.querySelectorAll(".platform-btn").forEach(btn => {
      if (btn.dataset.platform === ep.platform) {
        btn.classList.add("active");
      }
      btn.style.opacity = "0.5";
      btn.style.pointerEvents = "none";
    });

    if (errorMsg) errorMsg.classList.add("hidden");

    // 3. Scheduler
    if (ep.scheduled_at) {
      modeButtons.forEach(b => b.classList.remove("active"));
      document.querySelector('[data-mode="schedule"]')?.classList.add("active");
      schedulerInputs.classList.remove("hidden");
      scheduleMode = "schedule";

      const d = new Date(ep.scheduled_at);
      scheduleDate.value = d.toISOString().split("T")[0];
      scheduleTime.value = d.toTimeString().substring(0, 5);

      postData.scheduledAt = d;
    }

    // 4. Media preview
    // Prefer media_path (generate public URL client-side) over legacy media_url.
    // This is purely for the preview — the path is stored in the DB; we resolve
    // the public URL here using the browser Supabase client.
    const mediaPath = ep.media_path || null;
    const mediaUrl  = ep.media_url  || null;

    if (mediaPath || mediaUrl) {
      const resolvePreviewUrl = async () => {
        let previewUrl = mediaUrl; // fallback for old rows
        if (mediaPath) {
          try {
            const sb = getSupabaseClient();
            const { data } = sb.storage.from("media").getPublicUrl(mediaPath);
            previewUrl = data?.publicUrl || mediaUrl;
          } catch (e) {
            // Non-critical — use the legacy URL as fallback
          }
        }
        if (previewUrl) {
          const previewCard = document.getElementById("postPreview");
          if (previewCard) {
            previewCard.style.backgroundImage = `url(${previewUrl})`;
          }
        }
      };
      resolvePreviewUrl();
    }
  }

  renderUsageLimits();
  updateActionButtons();
  renderCharCount();

})();