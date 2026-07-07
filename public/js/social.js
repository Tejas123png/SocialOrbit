let currentConnectingPlatform = null;

document.addEventListener('DOMContentLoaded', () => {
  // Initial hydrate UI
  updateSocialUI();

  // Handle URL params for toast
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('signup') === 'success') {
    showToast('Account created! Please log in.', 'success');
  }

  // Handle OAuth callback success
  if (urlParams.get('status') === 'success' && urlParams.get('platform')) {
    const p = urlParams.get('platform');
    const displayNames = { twitter: 'X (Twitter)', instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn' };
    const pName = displayNames[p] || p;
    showToast(`Successfully connected ${pName}!`, 'success');
    // Clean URL
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  // Listen for global state changes to re-render buttons
  document.addEventListener('appStateChanged', updateSocialUI);
});

function updateSocialUI() {
  const state = window.getAppState ? window.getAppState() : window.appState;
  if (!state || !state.socialAccounts) return;

  const platforms = ['twitter', 'instagram', 'facebook', 'linkedin'];
  const displayNames = {
    twitter: 'X (Twitter)',
    instagram: 'Instagram',
    facebook: 'Facebook',
    linkedin: 'LinkedIn'
  };

  platforms.forEach(platform => {
    const data = state.socialAccounts[platform];
    const isConnected = data && data.connectedAt;

    // ----- Update Connect Accounts Page (.platform-item) -----
    const connectItem = document.querySelector(`.platform-item[data-platform="${platform}"]`);
    if (connectItem) {
      const statusText = connectItem.querySelector('.status-text');
      const actionBtn = connectItem.querySelector('.connect-btn');

      if (isConnected) {
        connectItem.classList.add('connected');
        statusText.innerHTML = `<span class="connected-badge"></span> Connected`;
        statusText.style.color = 'var(--text-color, #e2e8f0)';
        actionBtn.textContent = 'Disconnect';
        actionBtn.classList.add('disconnect-btn');
        actionBtn.onclick = () => disconnectAccount(platform);
      } else {
        connectItem.classList.remove('connected');
        statusText.textContent = 'Not connected';
        statusText.style.color = '#94a3b8';
        actionBtn.textContent = 'Connect';
        actionBtn.classList.remove('disconnect-btn');
        actionBtn.onclick = () => openConnectModal(platform, displayNames[platform]);
      }
    }

    // ----- Update Settings Page (.social-card) -----
    const settingsItem = document.querySelector(`.social-card[data-platform="${platform}"]`);
    if (settingsItem) {
      const statusText = settingsItem.querySelector('.status-text');
      const accountHandle = settingsItem.querySelector('.account-handle');
      const actionBtn = settingsItem.querySelector('.social-action-btn[data-action="connect"]');

      if (isConnected) {
        const healthStatus = state.connectionStatus && state.connectionStatus[platform] ? state.connectionStatus[platform].status : 'active';
        
        settingsItem.classList.add('connected');
        
        actionBtn.removeAttribute('style');
        actionBtn.className = 'social-action-btn disconnect-btn';
        actionBtn.textContent = 'Disconnect';
        actionBtn.onclick = () => disconnectAccount(platform);

        if (healthStatus === 'active') {
          statusText.textContent = 'Active';
          statusText.style.color = 'var(--success-color, #4ade80)';
          accountHandle.textContent = `Connected`;
          accountHandle.style.color = 'var(--text-color, #e2e8f0)';
          
          // Remove verify button if exists
          const existingVerify = settingsItem.querySelector('.verify-btn');
          if (existingVerify) existingVerify.remove();
        } else {
          statusText.textContent = 'Action Needed';
          statusText.style.color = '#eab308'; // yellow
          accountHandle.textContent = `Connection unverified`;
          accountHandle.style.color = '#eab308';
          
          // Add verify button
          let verifyBtn = settingsItem.querySelector('.verify-btn');
          if (!verifyBtn) {
            verifyBtn = document.createElement('button');
            verifyBtn.className = 'social-action-btn verify-btn';
            verifyBtn.textContent = 'Verify Connection';
            actionBtn.parentNode.insertBefore(verifyBtn, actionBtn);
          }
          
          verifyBtn.onclick = () => verifyConnection(platform, verifyBtn);
        }
      } else {
        settingsItem.classList.remove('connected');
        statusText.textContent = 'Inactive';
        statusText.style.color = '#94a3b8';
        accountHandle.textContent = 'Not connected';
        accountHandle.style.color = '#94a3b8';

        actionBtn.removeAttribute('style');
        actionBtn.className = 'social-action-btn connect-btn';
        actionBtn.textContent = 'Connect Account';
        actionBtn.onclick = () => { window.location.href = '/connect-accounts'; };
      }
    }
  });

  // Update continue button text if any connected (on auth pages only)
  const anyConnected = platforms.some(p => state.socialAccounts[p] && state.socialAccounts[p].connectedAt);
  const continueBtn = document.getElementById('finish-onboarding-btn');
  const skipText = document.querySelector('.skip-text');

  if (continueBtn && skipText) {
    if (anyConnected) {
      continueBtn.textContent = 'Save & Continue';
      skipText.style.display = 'none';
    } else {
      continueBtn.textContent = 'Continue to Dashboard';
      skipText.style.display = 'block';
    }
  }
}

// Modal Logic — Now all platforms go through Zernio OAuth
function openConnectModal(platformId, platformName) {
  // Redirect to Zernio-managed OAuth for ALL platforms
  window.location.href = `/api/auth/connect/${platformId}`;
}

function closeConnectModal() {
  currentConnectingPlatform = null;
  document.getElementById('connect-modal').classList.add('hidden');
}

// Connect Action
document.getElementById('confirm-connect-btn')?.addEventListener('click', (e) => {
  const username = document.getElementById('platform-username').value.trim();
  const errorMsg = document.getElementById('modal-error');
  const btn = e.currentTarget;

  if (!username) {
    errorMsg.textContent = "Please enter a valid username.";
    errorMsg.classList.remove('hidden');
    return;
  }

  errorMsg.classList.add('hidden');

  // Simulate API delay
  const originalText = btn.textContent;
  btn.textContent = 'Connecting...';
  btn.disabled = true;

  setTimeout(() => {
    // Actually connect in State
    const platformName = currentConnectingPlatform;
    const updater = (prevState) => {
      return {
        socialAccounts: {
          ...prevState.socialAccounts,
          [currentConnectingPlatform]: {
            username: username,
            connectedAt: new Date().toISOString()
          }
        }
      };
    };

    window.setAppState(updater);

    updateSocialUI();
    closeConnectModal();

    showToast(`Successfully connected ${platformName}!`, 'success');

  }, 1200);
});

// Disconnect Action — calls backend to revoke, then updates UI state
async function disconnectAccount(platform) {
  try {
    const res = await fetch(`/api/auth/disconnect/${platform}`, { method: 'DELETE' });
    const data = await res.json();
    if (!data.success) {
      showToast('Failed to disconnect account.', 'error');
      return;
    }
  } catch (e) {
    // Best-effort — still update local state
  }

  const updater = (prevState) => {
    return {
      socialAccounts: {
        ...prevState.socialAccounts,
        [platform]: null
      }
    };
  };

  window.setAppState(updater);
  updateSocialUI();
  showToast('Account disconnected.', 'info');
}

// Verify Action — calls backend to check health
async function verifyConnection(platform, btn) {
  const originalText = btn.textContent;
  btn.textContent = 'Verifying...';
  btn.disabled = true;

  try {
    const res = await fetch(`/api/auth/health-check/${platform}`, { method: 'POST' });
    const data = await res.json();
    
    if (data.success && data.data.status.status === 'active') {
      showToast('Connection verified successfully.', 'success');
      // trigger a fetch to refresh global state
      if (window.ConnectionManager) {
        await window.ConnectionManager.fetchStatus();
      }
    } else {
      showToast('Failed to verify connection. You may need to reconnect.', 'error');
    }
  } catch (e) {
    showToast('Server error while verifying.', 'error');
  }
  
  btn.textContent = originalText;
  btn.disabled = false;
}

// Finish Onboarding
async function finishOnboarding() {
  const btn = document.getElementById('finish-onboarding-btn');
  btn.textContent = 'Going to Dashboard...';
  btn.disabled = true;

  try {
    // Check if we have a real server-side session
    const res = await fetch('/auth/me');
    const data = await res.json();

    if (data.user) {
      // We have a valid session — go straight to dashboard
      window.location.href = '/dashboard';
    } else {
      // No session yet (email confirmation pending)
      // Clear stale local state and send to login
      localStorage.removeItem('socialOrbitState');
      window.location.href = '/login?msg=confirm-email';
    }
  } catch (e) {
    window.location.href = '/login';
  }
}

// Toast Functionality — Premium
function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  // SVG icons per type
  const icons = {
    success: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>`,
    error:   `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>`,
    warning: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/></svg>`,
    info:    `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>`,
  };

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    <div class="toast-icon">${icons[type] || icons.info}</div>
    <div class="toast-body">
      <p class="toast-content">${message}</p>
    </div>
    <button class="toast-close" aria-label="Close">&times;</button>
  `;

  container.appendChild(toast);

  // Slide in with a tiny delay so transition fires
  requestAnimationFrame(() => {
    requestAnimationFrame(() => toast.classList.add('show'));
  });

  const removeToast = () => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 350);
  };

  toast.querySelector('.toast-close').addEventListener('click', removeToast);

  // Auto remove after 4s
  setTimeout(removeToast, 4000);
}

