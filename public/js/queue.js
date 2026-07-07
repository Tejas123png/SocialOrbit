/**
 * Queue Page — Client-side interactions
 *
 * Handles:
 *  - Live countdown on the "Publishing Next" badge
 *  - Delete post from queue
 *  - Edit post (navigate to create page)
 */

document.addEventListener('DOMContentLoaded', () => {
  // ── Live countdown ──────────────────────────────────────────────────────────
  const countdownEl = document.getElementById('queue-countdown');
  if (countdownEl) {
    const ts = countdownEl.dataset.ts;
    if (ts) {
      const target = new Date(ts).getTime();

      function updateCountdown() {
        const now  = Date.now();
        const diff = target - now;

        if (diff <= 0) {
          countdownEl.textContent = '· publishing now';
          return;
        }

        const totalMins = Math.floor(diff / 60000);
        const days  = Math.floor(totalMins / 1440);
        const hours = Math.floor((totalMins % 1440) / 60);
        const mins  = totalMins % 60;

        let label = '· in ';
        if (days > 0)        label += `${days}d ${hours}h`;
        else if (hours > 0)  label += `${hours}h ${mins}m`;
        else if (mins > 0)   label += `${mins}m`;
        else                 label += 'less than a minute';

        countdownEl.textContent = label;
      }

      updateCountdown();
      setInterval(updateCountdown, 30000); // refresh every 30s
    }
  }

  // ── Action buttons ──────────────────────────────────────────────────────────
  const timeline = document.getElementById('queue-timeline');
  if (!timeline) return;

  timeline.addEventListener('click', async (e) => {

    // Edit
    if (e.target.closest('.queue-edit-btn')) {
      const btn    = e.target.closest('.queue-edit-btn');
      const postId = btn.dataset.id;
      window.location.href = `/create?edit=${postId}`;
      return;
    }

    // Delete
    if (e.target.closest('.queue-delete-btn')) {
      const btn    = e.target.closest('.queue-delete-btn');
      const postId = btn.dataset.id;
      const item   = btn.closest('.queue-item');

      if (!confirm('Remove this post from the queue? It will be deleted permanently.')) return;

      btn.disabled = true;

      try {
        const res = await fetch(`/api/posts/${postId}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Delete failed');

        // Animate out
        item.style.transition  = 'opacity 0.3s, transform 0.3s';
        item.style.opacity     = '0';
        item.style.transform   = 'translateX(12px)';

        setTimeout(() => {
          item.remove();
          rehydrateQueue();
        }, 320);

      } catch (err) {
        console.error('[QUEUE] Delete error:', err);
        btn.disabled = false;
        if (window.Toast) {
          window.Toast.show('Failed to delete post. Please try again.', 'error');
        }
      }
    }
  });

  /**
   * After a delete, re-evaluate:
   *  - whether the queue is now empty (show empty state)
   *  - promote the new first item to "Publishing Next"
   */
  function rehydrateQueue() {
    const items = timeline.querySelectorAll('.queue-item');

    if (items.length === 0) {
      // Show empty state
      timeline.style.display = 'none';
      const emptyEl = document.createElement('div');
      emptyEl.className = 'queue-empty';
      emptyEl.id = 'queue-empty-state';
      emptyEl.innerHTML = `
        <div class="queue-empty-icon">
          <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
            <line x1="16" y1="2" x2="16" y2="6"></line>
            <line x1="8" y1="2" x2="8" y2="6"></line>
            <line x1="3" y1="10" x2="21" y2="10"></line>
            <path d="M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"></path>
          </svg>
        </div>
        <h3 class="queue-empty-title">Your publishing queue is empty</h3>
        <p class="queue-empty-text">Schedule content to start building your publishing pipeline.</p>
        <a href="/create" class="queue-empty-btn">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <line x1="12" y1="5" x2="12" y2="19"></line>
            <line x1="5" y1="12" x2="19" y2="12"></line>
          </svg>
          Schedule Post
        </a>
      `;
      timeline.parentNode.insertBefore(emptyEl, timeline);

      // Update subtitle
      const subtitle = document.querySelector('.queue-subtitle');
      if (subtitle) subtitle.textContent = 'No scheduled posts yet';
      return;
    }

    // Promote first remaining item
    items.forEach((item, idx) => {
      item.classList.toggle('queue-item--first', idx === 0);

      const node = item.querySelector('.queue-node');
      if (node) node.classList.toggle('queue-node--next', idx === 0);

      // Badge
      const existingBadge = item.querySelector('.queue-next-badge');
      if (idx === 0 && !existingBadge) {
        const meta = item.querySelector('.queue-card-meta');
        if (meta) {
          const badge = document.createElement('span');
          badge.className = 'queue-next-badge';
          badge.id = 'queue-next-badge';
          badge.innerHTML = `<svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="8"/></svg> Publishing Next`;
          meta.appendChild(badge);
        }
      } else if (idx !== 0 && existingBadge) {
        existingBadge.remove();
      }

      // Remove first-card border on non-first items
      const card = item.querySelector('.queue-card');
      if (card) {
        if (idx !== 0) card.style.borderColor = '';
      }
    });

    // Update subtitle count
    const subtitle = document.querySelector('.queue-subtitle');
    if (subtitle) {
      const n = items.length;
      subtitle.innerHTML = `<span class="queue-count">${n}</span> post${n === 1 ? '' : 's'} scheduled`;
    }
  }
});
