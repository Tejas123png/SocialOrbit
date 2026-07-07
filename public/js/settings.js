document.addEventListener('DOMContentLoaded', () => {
  // Only run if we are on the settings page
  const nameInput = document.getElementById('setting-name');
  if (!nameInput) return;

  const handleInput = document.getElementById('setting-handle');
  const avatarUpload = document.getElementById('avatar-upload');
  const removeAvatarBtn = document.getElementById('remove-avatar-btn');
  const avatarPreview = document.getElementById('setting-avatar-preview');
  const avatarInitials = document.getElementById('setting-avatar-initials');
  const saveBtn = document.getElementById('save-settings-btn');
  const errorMsg = document.getElementById('setting-error-msg');
  const successMsg = document.getElementById('setting-success-msg');

  // Initialize values from appState
  function initializeForm() {
    const user = window.appState.user || {};
    nameInput.value = user.name || '';
    handleInput.value = user.handle || '';    
    updateAvatarPreview(user.avatar, user.name);
  }

  function updateAvatarPreview(avatarUrl, name) {
    if (avatarUrl) {
      avatarPreview.style.backgroundImage = `url(${avatarUrl})`;
      avatarPreview.style.backgroundSize = 'cover';
      avatarPreview.style.backgroundPosition = 'center';
      avatarInitials.style.display = 'none';
    } else {
      avatarPreview.style.backgroundImage = 'none';
      if(name) {
        avatarInitials.textContent = name.substring(0, 2).toUpperCase();
        avatarInitials.style.display = 'block';
      }
    }
  }

  // Bind instantaneous state updates!
  nameInput.addEventListener('input', (e) => {
    const val = e.target.value;
    if (val.trim() === '') {
      if (errorMsg) errorMsg.textContent = 'Display name cannot be empty.';
    } else {
      if (errorMsg) errorMsg.textContent = '';
      window.setAppState(state => ({
        user: { ...state.user, name: val }
      }));
    }
    updateAvatarPreview(window.appState.user.avatar, val);
  });

  handleInput.addEventListener('input', (e) => {
    window.setAppState(state => ({
      user: { ...state.user, handle: e.target.value }
    }));
  });


  // Avatar Upload via Backend API
  avatarUpload.addEventListener('change', async (e) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      
      // Temporary preview
      const blobUrl = URL.createObjectURL(file);
      updateAvatarPreview(blobUrl, window.appState.user.name);
      
      const formData = new FormData();
      formData.append('avatar', file);

      try {
        const res = await fetch('/auth/avatar', {
          method: 'POST',
          body: formData
        });
        const data = await res.json();
        
        if (data.success) {
          window.setAppState(state => ({
            user: { ...state.user, avatar: data.avatarUrl }
          }));
        } else {
          console.error("Avatar upload failed:", data.error);
        }
      } catch (err) {
        console.error("Error uploading avatar:", err);
      }
    }
  });

  removeAvatarBtn.addEventListener('click', async () => {
    try {
      const res = await fetch('/auth/avatar', { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        window.setAppState(state => ({
          user: { ...state.user, avatar: '' }
        }));
        avatarUpload.value = '';
        updateAvatarPreview('', (window.appState.user || {}).name);
      }
    } catch (err) {
      console.error("Error removing avatar:", err);
    }
  });

  if (saveBtn) {
    saveBtn.addEventListener('click', async () => {
      // Validation Check
      if (nameInput.value.trim() === '') {
        if (errorMsg) errorMsg.textContent = 'Display name cannot be empty.';
        return;
      }

      const originalText = saveBtn.textContent;
      saveBtn.textContent = 'Saving...';
      saveBtn.disabled = true;

      try {
        const res = await fetch('/auth/profile', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: nameInput.value.trim() })
        });
        const data = await res.json();
        
        if (data.success) {
          saveBtn.textContent = 'Saved!';
          if (successMsg) successMsg.style.display = 'block';
        } else {
          if (errorMsg) errorMsg.textContent = data.error || 'Failed to save.';
          saveBtn.textContent = originalText;
        }
      } catch (err) {
        if (errorMsg) errorMsg.textContent = 'Server error. Please try again.';
        saveBtn.textContent = originalText;
      }

      setTimeout(() => {
        saveBtn.textContent = originalText;
        saveBtn.disabled = false;
        if (successMsg) successMsg.style.display = 'none';
      }, 2000);
    });
  }

  // Hook to changes outside (if updated by some other component)
  document.addEventListener('appStateChanged', () => {
    const user = window.appState.user || {};
    if (document.activeElement !== nameInput) nameInput.value = user.name || '';
    if (document.activeElement !== handleInput) handleInput.value = user.handle || '';
    updateAvatarPreview(user.avatar, user.name);
  });

  // Load initial settings UI
  initializeForm();
});
