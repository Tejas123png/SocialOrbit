document.addEventListener('DOMContentLoaded', () => {
  // Populate dynamic username in the hero section
  function updateHeroUsername() {
    const heroName = document.getElementById('hero-user-name');
    if (heroName && window.appState && window.appState.user) {
      // Use first name or fallback to "Creator"
      const name = window.appState.user.name || "Creator";
      let firstName = name.split(' ')[0];
      if (firstName) {
        firstName = firstName.charAt(0).toUpperCase() + firstName.slice(1).toLowerCase();
      }
      heroName.textContent = firstName;
    }
  }

  // Initial update
  updateHeroUsername();

  // Listen for state changes (e.g. after login fetch completes)
  document.addEventListener('appStateChanged', updateHeroUsername);

  // Handle recent post deletion
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('.delete-post-btn');
    if (!btn) return;

    const item = btn.closest('.timeline-item');
    if (!item) return;

    const postId = item.dataset.id;
    if (!postId) return;

    if (confirm('Are you sure you want to delete this post? This cannot be undone.')) {
      try {
        const response = await fetch(`/api/posts/${postId}`, { method: 'DELETE' });
        if (response.ok) {
          const resData = await response.json();

          // Remove all matching items from the DOM (both Recent Posts and Upcoming Queue)
          const matchingItems = document.querySelectorAll(`.timeline-item[data-id="${postId}"]`);
          matchingItems.forEach(el => el.remove());

          if (window.showToast) {
            if (resData.warning) {
              window.showToast(resData.warning, 'warning');
            } else {
              window.showToast('Post deleted successfully', 'success');
            }
          }

          // If any dashboard list is now empty, reload to render EJS empty states
          const lists = document.querySelectorAll('.dash-list');
          let shouldReload = false;
          lists.forEach(list => {
            if (list.querySelectorAll('.timeline-item').length === 0 && !list.querySelector('.empty-state')) {
              shouldReload = true;
            }
          });

          if (shouldReload) {
            // Delay reload slightly so the user has time to read the toast
            setTimeout(() => {
              window.location.reload();
            }, 1200);
          }
        } else {
          if (window.showToast) {
            window.showToast('Failed to delete post', 'error');
          } else {
            alert('Failed to delete post.');
          }
        }
      } catch (error) {
        console.error('Error deleting post from dashboard:', error);
        if (window.showToast) {
          window.showToast('Error deleting post', 'error');
        } else {
          alert('Error deleting post.');
        }
      }
    }
  });

  // Handle clicking on recent posts to navigate and highlight in the Content Library/Queue
  document.addEventListener('click', (e) => {
    const item = e.target.closest('.timeline-item-clickable');
    if (!item) return;

    const postId = item.dataset.id;
    if (postId) {
      window.location.href = `/posts?highlight=${postId}`;
    }
  });
});

