// ============================================================================
// public/js/auth.js — shared logic for the signup and signin forms
//
// Both signup.html and signin.html call initAuthForm() with slightly
// different config (which endpoint to POST to, how to build the request
// body from the form fields). This avoids duplicating the same fetch/
// error-handling/loading-spinner code in two places.
// ============================================================================

function initAuthForm({ formId, msgId, submitBtnId, endpoint, buildPayload, onSuccess }) {
  const form = document.getElementById(formId);
  const msgEl = document.getElementById(msgId);
  const btn = document.getElementById(submitBtnId);
  const originalBtnText = btn.textContent;

  function showMsg(text, type) {
    msgEl.textContent = text;
    msgEl.className = 'form-msg ' + type; // toggles the .error/.success styling
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault(); // stop the browser's default full-page-reload form submit
    msgEl.className = 'form-msg';
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';

    try {
      const fd = new FormData(form);
      const payload = buildPayload(fd); // e.g. { username, email, password }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        // Server sent back a validation/auth error — show it and re-enable the form.
        showMsg(data.error || 'Something went wrong. Please try again.', 'error');
        btn.disabled = false;
        btn.textContent = originalBtnText;
        return;
      }

      // Success: the server has already set the session cookie at this
      // point, so all that's left is to redirect (handled by the caller).
      showMsg('Success! Redirecting…', 'success');
      onSuccess(data);
    } catch (err) {
      // Network-level failure (server down, no connection, etc.)
      showMsg('Could not reach the server. Please try again.', 'error');
      btn.disabled = false;
      btn.textContent = originalBtnText;
    }
  });
}
