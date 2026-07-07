document.addEventListener('DOMContentLoaded', () => {
  // Pre-check filters based on URL query parameters
  const urlParams = new URLSearchParams(window.location.search);
  const statusParam = urlParams.get('status');
  if (statusParam) {
    const statuses = statusParam.split(',');
    statuses.forEach(status => {
      const checkbox = document.querySelector(`input[name="lib-status"][value="${status}"]`);
      if (checkbox) checkbox.checked = true;
    });
  }
  const platformParam = urlParams.get('platform');
  if (platformParam) {
    const platforms = platformParam.split(',');
    platforms.forEach(platform => {
      const checkbox = document.querySelector(`input[name="lib-platform"][value="${platform}"]`);
      if (checkbox) checkbox.checked = true;
    });
  }

  // Bind filters
  const filterInputs = document.querySelectorAll('.lib-filter-options input[type="checkbox"]');
  filterInputs.forEach(input => {
    input.addEventListener('change', runLibraryFilters);
  });

  function runLibraryFilters() {
    const selectedPlatforms = Array.from(document.querySelectorAll('input[name="lib-platform"]:checked')).map(cb => cb.value);
    const selectedStatuses = Array.from(document.querySelectorAll('input[name="lib-status"]:checked')).map(cb => cb.value);
    
    const postCards = document.querySelectorAll('.lib-post-card');
    let visibleCount = 0;

    postCards.forEach(card => {
      const platform = card.dataset.platform;
      const status = card.dataset.status;
      
      const matchPlatform = selectedPlatforms.length === 0 || selectedPlatforms.includes(platform);
      const matchStatus = selectedStatuses.length === 0 || selectedStatuses.includes(status);
      
      if (matchPlatform && matchStatus) {
        card.style.display = 'flex';
        visibleCount++;
      } else {
        card.style.display = 'none';
      }
    });

    // Handle Empty State visibility
    const emptyState = document.getElementById('lib-empty-state');
    const postGrid = document.getElementById('post-list-grid');

    if (visibleCount === 0) {
      if (emptyState) emptyState.style.display = 'flex';
      if (postGrid) postGrid.style.display = 'none';
    } else {
      if (emptyState) emptyState.style.display = 'none';
      if (postGrid) postGrid.style.display = 'grid';
    }
  }

  // Initial render check
  runLibraryFilters();

  // Highlight a specific post if requested in URL query
  const highlightId = urlParams.get('highlight');
  if (highlightId) {
    const targetCard = document.querySelector(`.lib-post-card[data-id="${highlightId}"]`);
    if (targetCard) {
      const cardPlatform = targetCard.dataset.platform;
      const cardStatus = targetCard.dataset.status;

      // Ensure that if filters exist, the target card is visible
      const platformCb = document.querySelector(`input[name="lib-platform"][value="${cardPlatform}"]`);
      const statusCb = document.querySelector(`input[name="lib-status"][value="${cardStatus}"]`);

      const anyPlatformChecked = document.querySelector('input[name="lib-platform"]:checked');
      const anyStatusChecked = document.querySelector('input[name="lib-status"]:checked');

      let filterChanged = false;
      if (anyPlatformChecked && platformCb && !platformCb.checked) {
        platformCb.checked = true;
        filterChanged = true;
      }
      if (anyStatusChecked && statusCb && !statusCb.checked) {
        statusCb.checked = true;
        filterChanged = true;
      }

      if (filterChanged) {
        runLibraryFilters();
      }

      // Add modern, vibrant pulsating highlight class
      targetCard.classList.add('highlighted-post');

      // Smoothly scroll the card into center of view
      setTimeout(() => {
        targetCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 300);

      // Clean up highlight after 6 seconds to return card to normal state
      setTimeout(() => {
        targetCard.classList.remove('highlighted-post');
      }, 6000);
    }
  }

  // Action Buttons Implementation
  document.body.addEventListener('click', async (e) => {
    // Delete Post
    if (e.target.closest('.delete-btn')) {
      const btn = e.target.closest('.delete-btn');
      const card = btn.closest('.lib-post-card');
      const postId = card.dataset.id;
      
      if (confirm('Are you sure you want to delete this post? This cannot be undone.')) {
        try {
          const response = await fetch(`/api/posts/${postId}`, { method: 'DELETE' });
          if (response.ok) {
            card.remove();
            runLibraryFilters(); // re-eval empty state
          } else {
            alert('Failed to delete post.');
          }
        } catch (error) {
          console.error(error);
          alert('Error deleting post.');
        }
      }
    }

    // Edit Post
    if (e.target.closest('.edit-btn')) {
      const btn = e.target.closest('.edit-btn');
      const card = btn.closest('.lib-post-card');
      const postId = card.dataset.id;
      window.location.href = `/create?edit=${postId}`;
    }

    // Duplicate Post
    if (e.target.closest('.duplicate-btn')) {
      const btn = e.target.closest('.duplicate-btn');
      const card = btn.closest('.lib-post-card');
      const postId = card.dataset.id;
      alert(`Duplicate feature for Post ID: ${postId} will open in Create view`);
    }

    // Reschedule Post
    if (e.target.closest('.reschedule-btn')) {
      const btn = e.target.closest('.reschedule-btn');
      const card = btn.closest('.lib-post-card');
      const postId = card.dataset.id;
      const newDate = prompt("Enter new scheduled date (YYYY-MM-DD):", new Date().toISOString().split('T')[0]);
      if (newDate) {
        alert(`Rescheduled Post ID: ${postId} to ${newDate}`);
      }
    }
  });
});
