/**
 * Toast Notification System
 *
 * Lightweight vanilla JS toast system for global notifications.
 */

class ToastManager {
  constructor() {
    this.container = document.getElementById('toast-container');
    if (!this.container) {
      this.container = document.createElement('div');
      this.container.id = 'toast-container';
      document.body.appendChild(this.container);
    }
  }

  /**
   * Show a toast notification
   * @param {string} message - Main text
   * @param {string} type - 'success', 'error', 'warning', 'info'
   * @param {object} [options]
   * @param {number} [options.duration=6000] - ms before auto-dismiss
   * @param {object} [options.action] - { label: 'Click Me', href: '/link' }
   */
  show(message, type = 'info', options = {}) {
    const duration = options.duration || 6000;
    
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    
    // Icon based on type
    let iconSvg = '';
    switch(type) {
      case 'success':
        iconSvg = '<svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path></svg>';
        break;
      case 'error':
        iconSvg = '<svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>';
        break;
      case 'warning':
        iconSvg = '<svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path></svg>';
        break;
      default:
        iconSvg = '<svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>';
    }

    let innerHTML = `
      <div class="toast-icon">${iconSvg}</div>
      <div class="toast-body">
        <p class="toast-content">${message}</p>
    `;

    if (options.action) {
      innerHTML += `<a href="${options.action.href}" class="toast-action">${options.action.label}</a>`;
    }

    innerHTML += `</div><button class="toast-close" aria-label="Close">&times;</button>`;
    
    toast.innerHTML = innerHTML;
    this.container.appendChild(toast);

    // Double rAF ensures the transition fires after the element is painted
    requestAnimationFrame(() => {
      requestAnimationFrame(() => toast.classList.add('show'));
    });

    const removeToast = () => {
      toast.classList.remove('show');
      setTimeout(() => {
        if (toast.parentNode) {
          toast.parentNode.removeChild(toast);
        }
      }, 350);
    };

    // Close button
    toast.querySelector('.toast-close').addEventListener('click', removeToast);

    // Auto dismiss
    if (duration > 0) {
      setTimeout(removeToast, duration);
    }
  }

}

window.Toast = new ToastManager();
