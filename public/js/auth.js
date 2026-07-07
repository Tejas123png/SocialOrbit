(function() {
  // Client-side auth guard.
  //
  // IMPORTANT: localStorage state can be stale (e.g. server session expired
  // but localStorage still says isAuthenticated=true). We must NOT redirect
  // to /dashboard based solely on localStorage — that causes infinite
  // redirect loops when the server-side session has expired.
  //
  // Instead, we only redirect AWAY from protected pages if we know the user
  // is NOT authenticated. The server-side middleware (requireAuth) handles
  // the authoritative redirect for protected pages.

  let state = null;
  const savedState = localStorage.getItem("socialOrbitState");
  if (savedState) {
    try {
      state = JSON.parse(savedState);
    } catch(e) {}
  }

  const isAuthenticated = state && state.isAuthenticated;
  const pathname = window.location.pathname;

  // Client-side auth guard removed:
  // We no longer redirect to /login based on localStorage.
  // The server-side 'requireAuth' middleware is the source of truth for
  // protecting routes, and will redirect unauthenticated users to /login safely.
})();
