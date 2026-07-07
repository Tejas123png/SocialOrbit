document.addEventListener('DOMContentLoaded', () => {
  // ── URL message banners ────────────────────────────────────────────────────
  const params  = new URLSearchParams(window.location.search);
  const infoBox = document.getElementById('login-info');
  if (infoBox) {
    if (params.get('msg') === 'confirm-email') {
      infoBox.textContent = '✉️ Check your email and click the confirmation link, then log in here.';
      infoBox.classList.remove('hidden');
    } else if (params.get('signup') === 'success') {
      infoBox.textContent = '🎉 Account created! Please log in.';
      infoBox.classList.remove('hidden');
    }
  }

  const loginForm = document.getElementById('login-form');
  const errorMsg  = document.getElementById('login-error');
  const loginBtn  = document.getElementById('login-btn');

  // ── Password visibility toggle ─────────────────────────────────────────────
  const togglePassword = document.getElementById('toggle-password');
  const passwordInput  = document.getElementById('password');

  if (togglePassword && passwordInput) {
    togglePassword.addEventListener('click', () => {
      const isHidden = passwordInput.getAttribute('type') === 'password';
      passwordInput.setAttribute('type', isHidden ? 'text' : 'password');
      togglePassword.innerHTML = isHidden
        ? `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>`
        : `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>`;
    });
  }

  // ── Login form submit ──────────────────────────────────────────────────────
  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();

      const email    = document.getElementById('email').value.trim();
      const password = document.getElementById('password').value;

      // Loading state
      const originalText = loginBtn.textContent;
      loginBtn.textContent = 'Logging in...';
      loginBtn.disabled = true;
      loginBtn.classList.add('loading');
      errorMsg.classList.add('hidden');

      try {
        const res  = await fetch('/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        });
        const data = await res.json();

        if (!res.ok) {
          throw new Error(data.error || 'Login failed. Please try again.');
        }

        // Update local app state so navbar name renders immediately (if state engine is loaded)
        if (typeof window.setAppState === 'function') {
          window.setAppState({
            isAuthenticated: true,
            user: {
              name:  data.user.user_metadata?.full_name || '',
              email: data.user.email,
              avatar: data.user.user_metadata?.avatar_url || '',
            },
          });
        }

        window.location.href = '/dashboard';

      } catch (err) {
        errorMsg.textContent = err.message;
        errorMsg.classList.remove('hidden');
        loginForm.classList.add('shake');
        setTimeout(() => loginForm.classList.remove('shake'), 400);

        loginBtn.textContent = originalText;
        loginBtn.disabled = false;
        loginBtn.classList.remove('loading');
      }
    });
  }
});
