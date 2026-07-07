document.addEventListener('DOMContentLoaded', () => {
  const signupForm = document.getElementById('signup-form');
  const errorMsg = document.getElementById('signup-error');
  const signupBtn = document.getElementById('signup-btn');

  // ── Password visibility toggles ────────────────────────────────────────────
  document.querySelectorAll('.visibility-toggle').forEach(toggle => {
    toggle.addEventListener('click', () => {
      const input = toggle.previousElementSibling;
      const hidden = input.getAttribute('type') === 'password';
      input.setAttribute('type', hidden ? 'text' : 'password');
      toggle.innerHTML = hidden
        ? `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>`
        : `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>`;
    });
  });

  // ── Helpers ─────────────────────────────────────────────────────────────────
  function showError(msg) {
    errorMsg.textContent = msg;
    errorMsg.classList.remove('hidden');
    signupForm.classList.add('shake');
    setTimeout(() => signupForm.classList.remove('shake'), 400);
  }

  function resetBtn(text) {
    signupBtn.textContent = text;
    signupBtn.disabled = false;
    signupBtn.classList.remove('loading');
  }

  // ── Signup form submit ──────────────────────────────────────────────────────
  if (signupForm) {
    signupForm.addEventListener('submit', async (e) => {
      e.preventDefault();

      const name = document.getElementById('name').value.trim();
      const email = document.getElementById('email').value.trim();
      const password = document.getElementById('password').value;
      const confirmPassword = document.getElementById('confirm-password').value;

      errorMsg.classList.add('hidden');

      // Client-side validation
      if (password !== confirmPassword) return showError('Passwords do not match.');
      if (password.length < 6) return showError('Password must be at least 6 characters.');

      const originalText = signupBtn.textContent;
      signupBtn.textContent = 'Creating account...';
      signupBtn.disabled = true;
      signupBtn.classList.add('loading');

      try {
        const res = await fetch('/auth/signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, email, password }),
        });
        const data = await res.json();

        if (!res.ok) {
          throw new Error(data.error || 'Signup failed. Please try again.');
        }

        signupBtn.textContent = 'Account Created! ✓';
        signupBtn.style.background = 'var(--success-color, #10b981)';

        // Update local state immediately (if state engine is loaded)
        if (typeof window.setAppState === 'function') {
          window.setAppState({
            isAuthenticated: true,
            user: { name, email, avatar: "" },
          });
        }

        setTimeout(() => {
          window.location.href = '/connect-accounts';
        }, 900);

      } catch (err) {
        showError(err.message);
        resetBtn(originalText);
      }
    });
  }
});
