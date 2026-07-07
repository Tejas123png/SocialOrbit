/**
 * Global App State System
 * This handles UI state management similarly to React Context or Redux but with Vanilla JS.
 */

const DEFAULT_STATE = {
  isAuthenticated: false,
  user: null, // Will store name, email, etc. when logged in
  socialAccounts: {
    twitter: { username: "", connected: false, accessToken: null, refreshToken: null, expiresAt: null, platformUserId: null },
    instagram: { username: "", connected: false, accessToken: null, refreshToken: null, expiresAt: null, platformUserId: null },
    facebook: { username: "", connected: false, accessToken: null, refreshToken: null, expiresAt: null, platformUserId: null },
    linkedin: { username: "", connected: false, accessToken: null, refreshToken: null, expiresAt: null, platformUserId: null }
  },
  settings: {
    theme: "dark",
    timezone: "Asia/Kolkata"
  }
};

// 1. Initialize State (prefer localStorage over defaults)
const savedState = localStorage.getItem('socialOrbitState');
window.appState = savedState ? JSON.parse(savedState) : structuredClone(DEFAULT_STATE);

// Apply initial theme immediately to avoid FOUC as much as possible
if (window.appState.settings.theme === 'light') {
  document.documentElement.classList.add('light-theme');
} else {
  document.documentElement.classList.remove('light-theme');
}

/**
 * 2. Set App State
 * Receives a partial state update or a callback function (similar to React's setState).
 * Automatically fires 'appStateChanged' event so DOM nodes can re-render.
 */
window.setAppState = function(updater) {
  // If it's a function, pass current state to get new state payload
  const partialState = typeof updater === 'function' ? updater(window.appState) : updater;
  
  // Deep merge state
  window.appState = deepMerge(window.appState, partialState);
  
  // Persist to LocalStorage
  localStorage.setItem('socialOrbitState', JSON.stringify(window.appState));
  
  // Dispatch custom event to tell UI to update
  const event = new CustomEvent('appStateChanged', { detail: window.appState });
  document.dispatchEvent(event);
  
  // Handle Global Theme Toggle Automatically
  if (window.appState.settings.theme === 'light') {
    document.documentElement.classList.add('light-theme');
  } else {
    document.documentElement.classList.remove('light-theme');
  }
};

/**
 * Helper to deep merge objects so we don't wipe out unmentioned state.
 */
function deepMerge(target, source) {
  let output = Object.assign({}, target);
  if (isObject(target) && isObject(source)) {
    Object.keys(source).forEach(key => {
      if (isObject(source[key])) {
        if (!(key in target))
          Object.assign(output, { [key]: source[key] });
        else
          output[key] = deepMerge(target[key], source[key]);
      } else {
        Object.assign(output, { [key]: source[key] });
      }
    });
  }
  return output;
}

function isObject(item) {
  return (item && typeof item === 'object' && !Array.isArray(item));
}

// 3. Global Navbar Listener (Since the navbar is on every page, its listener should be global)
document.addEventListener('DOMContentLoaded', () => {
  function capitalizeName(str) {
    if (!str) return "";
    return str.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
  }

  function updateGlobalNavbar() {
    const navName = document.getElementById('global-user-name');
    const navAvatar = document.getElementById('global-user-avatar');
    
    if (navName) {
      const name = (window.appState.user && window.appState.user.name) ? window.appState.user.name : "";
      navName.textContent = capitalizeName(name);
    }
    if (navAvatar) {
      if (window.appState.user && window.appState.user.avatar) {
        navAvatar.style.backgroundImage = `url(${window.appState.user.avatar})`;
        navAvatar.style.backgroundSize = 'cover';
        navAvatar.style.backgroundPosition = 'center';
        navAvatar.textContent = ''; // Clear initials
      } else {
        navAvatar.style.backgroundImage = 'none';
        const name = (window.appState.user && window.appState.user.name) ? window.appState.user.name : "";
        const initials = name ? name.split(' ').map(w => w.charAt(0).toUpperCase()).join('').substring(0, 2) : "U";
        navAvatar.textContent = initials;
      }
    }
  }

  // Helper to easily get state
  window.getAppState = function() {
    return window.appState;
  };

  // Initial update from cached localStorage
  updateGlobalNavbar();

  // Re-hydrate user profile from backend so we always have the latest data
  // (handles the case where localStorage was cleared on logout, or metadata
  //  was updated from another device / session)
  fetch('/auth/me')
    .then(r => r.json())
    .then(data => {
      if (data.user) {
        
        // Sync connected platforms to state
        const updatedSocialAccounts = {};
        const platforms = ['twitter', 'instagram', 'facebook', 'linkedin'];
        platforms.forEach(p => {
          if (data.connectedPlatforms && data.connectedPlatforms.includes(p)) {
            updatedSocialAccounts[p] = { connectedAt: new Date().toISOString(), username: "Connected" };
          } else {
            updatedSocialAccounts[p] = null;
          }
        });

        window.setAppState({
          isAuthenticated: true,
          user: {
            name: data.user.name || '',
            email: data.user.email || '',
            avatar: data.user.avatar || '',
          },
          socialAccounts: updatedSocialAccounts
        });
      }
    })
    .catch(() => { /* not logged in or network error — ignore */ });

  // Listen for real-time changes anywhere in the app
  document.addEventListener('appStateChanged', updateGlobalNavbar);
});
