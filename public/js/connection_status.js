/**
 * Connection Status Manager
 *
 * Polls backend for platform connection health and updates global state.
 * Fires events when status changes and shows toast notifications for disconnections.
 */

class ConnectionStatusManager {
  constructor() {
    this.pollInterval = 5 * 60 * 1000; // 5 minutes
    this.timer = null;
    this.hasInitialized = false;

    // Ensure state exists
    if (!window.appState.connectionStatus) {
      window.appState.connectionStatus = {};
    }
  }

  init() {
    if (this.hasInitialized) return;
    this.hasInitialized = true;
    
    // Initial fetch immediately
    this.fetchStatus();
    
    // Start polling
    this.timer = setInterval(() => this.fetchStatus(), this.pollInterval);
  }

  async fetchStatus() {
    try {
      const res = await fetch('/api/auth/connection-status');
      const data = await res.json();
      
      if (data.success && data.data && data.data.platforms) {
        this.updateState(data.data.platforms);
      }
    } catch (err) {
      console.warn('[ConnectionStatus] Polling failed:', err);
    }
  }

  updateState(newStatuses) {
    const oldStatuses = window.appState.connectionStatus;
    let hasChanges = false;
    
    // Process new statuses
    Object.entries(newStatuses).forEach(([platform, data]) => {
      const oldStatus = oldStatuses[platform]?.status;
      const newStatus = data.status;
      
      if (oldStatus !== newStatus) {
        hasChanges = true;
        
        // If it transitioned from active to disconnected, notify user
        if (oldStatus === 'active' && newStatus === 'disconnected' && window.Toast) {
          window.Toast.show(
            `Your ${this.capitalize(platform)} account was disconnected. Reconnect to resume publishing.`, 
            'error', 
            {
              duration: 10000,
              action: { label: 'Reconnect', href: '/connect-accounts' }
            }
          );
        }
      }
    });

    if (hasChanges) {
      // Update global state
      window.setAppState(state => ({
        ...state,
        connectionStatus: newStatuses
      }));
      
      // Dispatch specific event for UI components that only care about connection status
      document.dispatchEvent(new CustomEvent('connectionStatusChanged', { detail: newStatuses }));
    }
  }
  
  capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
  }

  isPlatformConnected(platform) {
    const statusObj = window.appState.connectionStatus[platform];
    return statusObj && statusObj.status === 'active';
  }
}

// Instantiate and start on load
document.addEventListener('DOMContentLoaded', () => {
  window.ConnectionManager = new ConnectionStatusManager();
  
  // Only init if user is logged in (appState usually knows this, or just try fetching)
  // We'll safely just try to fetch. The endpoint will 401/redirect if not authed, which fetch() catches.
  window.ConnectionManager.init();
});
