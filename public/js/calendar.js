document.addEventListener('DOMContentLoaded', () => {
  // Calendar Navigation
  const prevMonthBtn = document.getElementById('prevMonthBtn');
  const nextMonthBtn = document.getElementById('nextMonthBtn');
  const todayBtn = document.getElementById('todayBtn');
  
  if (prevMonthBtn && nextMonthBtn && todayBtn) {
    const urlParams = new URLSearchParams(window.location.search);
    const today = new Date();
    
    let currentYear = urlParams.has('year') ? parseInt(urlParams.get('year')) : today.getFullYear();
    let currentMonth = urlParams.has('month') ? parseInt(urlParams.get('month')) : today.getMonth();

    prevMonthBtn.addEventListener('click', () => {
      let newMonth = currentMonth - 1;
      let newYear = currentYear;
      if (newMonth < 0) {
        newMonth = 11;
        newYear--;
      }
      window.location.href = `/calendar?month=${newMonth}&year=${newYear}`;
    });

    nextMonthBtn.addEventListener('click', () => {
      let newMonth = currentMonth + 1;
      let newYear = currentYear;
      if (newMonth > 11) {
        newMonth = 0;
        newYear++;
      }
      window.location.href = `/calendar?month=${newMonth}&year=${newYear}`;
    });

    todayBtn.addEventListener('click', () => {
      window.location.href = `/calendar`;
    });
  }

  // Filters Functionality
  window.runFilters = function() {
    const selectedPlatforms = Array.from(document.querySelectorAll('input[name="platform"]:checked')).map(cb => cb.value);
    const selectedStatuses = Array.from(document.querySelectorAll('input[name="status"]:checked')).map(cb => cb.value);
    
    const posts = document.querySelectorAll('.post-card');
    posts.forEach(post => {
      const platform = post.dataset.platform;
      const status = post.dataset.status;
      
      const matchPlatform = selectedPlatforms.length === 0 || selectedPlatforms.includes(platform);
      const matchStatus = selectedStatuses.length === 0 || selectedStatuses.includes(status);
      
      if (matchPlatform && matchStatus) {
        post.style.display = 'block';
      } else {
        post.style.display = 'none';
      }
    });
  };

  const filterInputs = document.querySelectorAll('.filter-options input[type="checkbox"]');
  filterInputs.forEach(input => {
    input.addEventListener('change', window.runFilters);
  });

  // Quick Actions
  const dayCells = document.querySelectorAll('.calendar-day-cell:not(.empty)');
  dayCells.forEach(cell => {
    cell.addEventListener('click', (e) => {
      // Ignore click if it originated from a post card
      if (e.target.closest('.post-card')) return;
      
      const date = cell.dataset.date;
      console.log(`Open Create Post modal/page prepopulated for ${date}`);
      window.location.href = '/create'; // Or to whatever route, potentially passing ?date=...
    });
  });

  // Drawer Elements
  const drawer = document.getElementById('postDetailsDrawer');
  const emptyState = document.getElementById('drawerEmptyState');
  const contentState = document.getElementById('drawerContentState');
  const closeBtn = document.getElementById('drawerCloseBtn');
  
  // Drawer Content Elements
  const platformIcon = document.getElementById('drawerPlatformIcon');
  const platformName = document.getElementById('drawerPlatformName');
  const statusBadge = document.getElementById('drawerStatusBadge');
  const scheduleInfo = document.getElementById('drawerScheduleInfo');
  const postContent = document.getElementById('drawerPostContent');
  const mediaPreview = document.getElementById('drawerMediaPreview');
  
  // Drawer Actions
  const editBtn = document.getElementById('drawerEditBtn');
  const duplicateBtn = document.getElementById('drawerDuplicateBtn');
  const publishBtn = document.getElementById('drawerPublishBtn');
  const deleteBtn = document.getElementById('drawerDeleteBtn');

  let currentSelectedPostId = null;

  // Platform Icons Map
  const getPlatformIcon = (platform) => {
    switch (platform) {
      case 'x':
      case 'twitter':
        return '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 22.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"></path></svg>';
      case 'linkedin':
        return '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M19 0h-14c-2.761 0-5 2.239-5 5v14c0 2.761 2.239 5 5 5h14c2.762 0 5-2.239 5-5v-14c0-2.761-2.238-5-5-5zm-11 19h-3v-11h3v11zm-1.5-12.268c-.966 0-1.75-.79-1.75-1.764s.784-1.764 1.75-1.764 1.75.79 1.75 1.764-.783 1.764-1.75 1.764zm13.5 12.268h-3v-5.604c0-3.368-4-3.113-4 0v5.604h-3v-11h3v1.765c1.396-2.586 7-2.777 7 2.476v6.759z"></path></svg>';
      case 'facebook':
        return '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M9 8h-3v4h3v12h5v-12h3.642l.358-4h-4v-1.667c0-.955.192-1.333 1.115-1.333h2.885v-5h-3.808c-3.596 0-5.192 1.583-5.192 4.615v3.385z"></path></svg>';
      case 'instagram':
        return '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"></path></svg>';
      default:
        return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path></svg>';
    }
  };

  const openDrawer = (post) => {
    if (!drawer) return;
    
    currentSelectedPostId = post.id;
    
    // Toggle States
    emptyState.style.display = 'none';
    contentState.style.display = 'flex';
    drawer.classList.add('open');

    // Populate Data
    platformIcon.innerHTML = getPlatformIcon(post.platform);
    platformIcon.style.color = `var(--platform-${post.platform === 'x' ? 'twitter' : post.platform}, var(--primary))`; // fallback color
    platformName.textContent = post.platform;
    
    statusBadge.innerHTML = `<span class="status-pill status-${post.status}">${post.status}</span>`;
    
    const dateObj = new Date(post.scheduledAt || post.created_at);
    const dateStr = dateObj.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' });
    const timeStr = dateObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    scheduleInfo.innerHTML = `<div>${dateStr}</div><div class="text-muted-foreground">${timeStr}</div>`;
    
    postContent.textContent = post.content;
    
    if (post.media_url) {
      const isVideo = post.media_url.match(/\.(mp4|webm|mov|mkv)$/i);
      if (isVideo) {
        mediaPreview.innerHTML = `<video src="${post.media_url}" controls></video>`;
      } else {
        mediaPreview.innerHTML = `<img src="${post.media_url}" alt="Post media">`;
      }
    } else {
      mediaPreview.innerHTML = `<div class="text-muted-foreground italic">No media attached</div>`;
    }

    // Actions
    if (post.status === 'scheduled' || post.status === 'draft' || post.status === 'failed' || post.status === 'disconnected') {
      editBtn.style.display = 'flex';
    } else {
      editBtn.style.display = 'none';
    }

    if (post.status === 'scheduled') {
      publishBtn.style.display = 'flex';
    } else {
      publishBtn.style.display = 'none';
    }
  };

  const closeDrawer = () => {
    if (!drawer) return;
    drawer.classList.remove('open');
    setTimeout(() => {
      emptyState.style.display = 'flex';
      contentState.style.display = 'none';
      currentSelectedPostId = null;
    }, 300); // Wait for transition
  };

  if (closeBtn) {
    closeBtn.addEventListener('click', closeDrawer);
  }

  const postCards = document.querySelectorAll('.post-card');
  postCards.forEach(card => {
    card.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = card.dataset.id;
      
      // Find post from window.calendarPosts
      if (window.calendarPosts) {
        const post = window.calendarPosts.find(p => p.id === id);
        if (post) {
          openDrawer(post);
        }
      }
    });
  });

  // Action Button Listeners
  if (editBtn) {
    editBtn.addEventListener('click', () => {
      if (currentSelectedPostId) {
        window.location.href = `/create?edit=${currentSelectedPostId}`;
      }
    });
  }

  if (duplicateBtn) {
    duplicateBtn.addEventListener('click', () => {
      if (currentSelectedPostId) {
        alert(`Duplicate feature coming soon for post #${currentSelectedPostId}.`);
      }
    });
  }

  if (deleteBtn) {
    deleteBtn.addEventListener('click', async () => {
      if (!currentSelectedPostId) return;
      if (confirm('Are you sure you want to delete this post? This cannot be undone.')) {
        try {
          const res = await fetch(`/api/posts/${currentSelectedPostId}`, { method: 'DELETE' });
          if (res.ok) {
            window.location.reload();
          } else {
            alert('Failed to delete post.');
          }
        } catch (err) {
          console.error(err);
          alert('Error deleting post.');
        }
      }
    });
  }

  if (publishBtn) {
    publishBtn.addEventListener('click', async () => {
      if (!currentSelectedPostId) return;
      try {
        const res = await fetch(`/api/posts/${currentSelectedPostId}/retry`, { method: 'POST' });
        if (res.ok) {
          window.location.reload();
        } else {
          alert('Failed to publish post.');
        }
      } catch (err) {
        console.error(err);
        alert('Error publishing post.');
      }
    });
  }
});

