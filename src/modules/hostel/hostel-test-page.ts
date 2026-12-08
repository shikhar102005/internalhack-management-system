export const hostelTestPage = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Hostel WhatsApp test</title>
    <style>
      :root { color-scheme: light; font-family: Inter, ui-sans-serif, system-ui, sans-serif; color: #172033; background: #f3f5fa; }
      * { box-sizing: border-box; }
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; }
      main { width: min(100%, 520px); padding: 32px; border: 1px solid #e1e6f0; border-radius: 20px; background: white; box-shadow: 0 16px 48px #18264a12; }
      .eyebrow { color: #5b62d6; font-size: 12px; font-weight: 750; letter-spacing: .12em; text-transform: uppercase; }
      h1 { margin: 10px 0 8px; font-size: clamp(26px, 6vw, 34px); letter-spacing: -.04em; }
      .intro { margin: 0 0 24px; color: #65708a; line-height: 1.55; }
      label { display: block; margin: 17px 0 7px; font-size: 13px; font-weight: 700; }
      input, select { width: 100%; min-height: 44px; padding: 10px 12px; border: 1px solid #d8deea; border-radius: 10px; background: #fff; color: inherit; font: inherit; }
      input:focus, select:focus { outline: 3px solid #686be52b; border-color: #686be5; }
      .hint { margin: 7px 0 0; color: #778198; font-size: 12px; line-height: 1.45; }
      button { width: 100%; min-height: 48px; margin-top: 24px; border: 0; border-radius: 11px; background: #5558d8; color: white; font: inherit; font-weight: 750; cursor: pointer; }
      button:hover { background: #4548c4; }
      button:disabled { opacity: .6; cursor: wait; }
      #result { min-height: 22px; margin: 18px 0 0; font-size: 14px; line-height: 1.5; }
      #result[data-state="success"] { color: #13734a; }
      #result[data-state="error"] { color: #b42335; }
      .hint[data-state="error"] { color: #b42335; }
      .notice { margin-top: 22px; padding: 12px 14px; border-radius: 10px; background: #f5f6fb; color: #65708a; font-size: 12px; line-height: 1.5; }
      .hidden { display: none; }
    </style>
  </head>
  <body>
    <main>
      <div class="eyebrow">Hostel module · live message test</div>
      <h1>Test cleaning message</h1>
      <p class="intro">Sign in with an admin account, upload the cleaning WhatsApp group invite QR, then tap once to send the fixed test message.</p>
      <form id="login-form">
        <label for="admin-email">Admin email</label>
        <input id="admin-email" type="email" autocomplete="username" required>
        <label for="admin-password">Password</label>
        <input id="admin-password" type="password" autocomplete="current-password" required>
        <button id="sign-in" type="submit">Sign in as admin</button>
        <p id="login-status" class="hint" role="status" aria-live="polite"></p>
      </form>
      <button id="sign-out" class="hidden" type="button">Sign out</button>
      <section id="group-panel">
        <label for="group-qr">Cleaning group invite QR image</label>
        <input id="group-qr" type="file" accept="image/*">
        <button id="configure-group" type="button" disabled>Set cleaning group</button>
      </section>
      <p id="group-status" class="hint" role="status" aria-live="polite">Checking cleaning group setup…</p>
      <div class="notice">The test message is fixed to “Room cleaning required”. This no-login test does not identify a student or include a room number. A normal room-specific request uses the signed-in student's VTOP profile.</div>
      <button id="send" type="button" disabled>Send “Room cleaning required”</button>
      <p id="result" role="status" aria-live="polite"></p>
      <div class="notice">This sends a real WhatsApp message to the configured group, but does not create a hostel request. Only use it when the group expects a test message.</div>
    </main>
    <script src="/hostel-test/qr-decoder.js"></script>
    <script>
      const button = document.getElementById('send');
      const result = document.getElementById('result');
      const groupQr = document.getElementById('group-qr');
      const configureGroup = document.getElementById('configure-group');
      const loginForm = document.getElementById('login-form');
      const loginStatus = document.getElementById('login-status');
      const signIn = document.getElementById('sign-in');
      const signOut = document.getElementById('sign-out');
      let groupConfigured = false;
      let accessToken = '';

      async function refreshGroupStatus() {
        loginForm.classList.toggle('hidden', Boolean(accessToken));
        signOut.classList.toggle('hidden', !accessToken);
        document.getElementById('group-panel').classList.toggle('hidden', !accessToken || groupConfigured);
        groupQr.disabled = !accessToken || groupConfigured;
        configureGroup.disabled = !accessToken || groupConfigured || !groupQr.dataset.inviteUrl;
        button.disabled = !accessToken || !groupConfigured;
        document.getElementById('group-status').textContent = !accessToken
          ? 'Sign in with an admin account to configure the cleaning group.'
          : groupConfigured
            ? 'Cleaning group configured for this page session.'
            : 'Upload the WhatsApp cleaning-group invite QR to configure the destination.';
      }

      void refreshGroupStatus();

      loginForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!loginForm.reportValidity()) return;
        signIn.disabled = true;
        loginStatus.dataset.state = '';
        loginStatus.textContent = 'Signing in…';
        try {
          const response = await fetch('/api/v1/auth/login', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: document.getElementById('admin-email').value.trim(),
              password: document.getElementById('admin-password').value
            })
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(payload.error?.message || 'Sign-in failed.');
          if (payload.user?.role !== 'ADMIN' || typeof payload.session?.accessToken !== 'string') {
            throw new Error('This account does not have admin access.');
          }
          accessToken = payload.session.accessToken;
          loginStatus.textContent = 'Signed in as admin.';
          document.getElementById('admin-password').value = '';
          await refreshGroupStatus();
        } catch (error) {
          loginStatus.dataset.state = 'error';
          loginStatus.textContent = error instanceof Error ? error.message : 'Unable to sign in.';
        } finally {
          signIn.disabled = false;
        }
      });

      signOut.addEventListener('click', () => {
        accessToken = '';
        groupConfigured = false;
        groupQr.value = '';
        groupQr.dataset.inviteUrl = '';
        loginStatus.textContent = 'Signed out.';
        void refreshGroupStatus();
      });

      button.addEventListener('click', async () => {
        button.disabled = true;
        result.dataset.state = '';
        result.textContent = 'Sending WhatsApp message…';
        try {
          const response = await fetch('/api/v1/hostel/test-delivery', {
            method: 'POST',
            headers: {
              authorization: 'Bearer ' + accessToken,
              'content-type': 'application/json'
            },
            body: JSON.stringify({ target: 'cleaning', text: 'Room cleaning required' })
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(payload.error?.message || 'Sender request failed (' + response.status + ').');
          result.dataset.state = 'success';
          result.textContent = 'Message sent by the sender. Check the cleaning WhatsApp group on your phone.';
        } catch (error) {
          result.dataset.state = 'error';
          result.textContent = error instanceof Error ? error.message : 'Unable to send test message.';
        } finally {
          await refreshGroupStatus();
        }
      });

      groupQr.addEventListener('change', async () => {
        configureGroup.disabled = true;
        const file = groupQr.files?.[0];
        if (!file) return;
        try {
          const bitmap = await createImageBitmap(file);
          const maxDimension = 1600;
          const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(bitmap.width * scale));
          canvas.height = Math.max(1, Math.round(bitmap.height * scale));
          const context = canvas.getContext('2d', { willReadFrequently: true });
          if (!context || typeof window.jsQR !== 'function') {
            throw new Error('The local QR decoder could not be loaded. Reload this page and try again.');
          }
          context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
          const decoded = window.jsQR(pixels.data, pixels.width, pixels.height, {
            inversionAttempts: 'attemptBoth'
          });
          const inviteUrl = decoded?.data || '';
          bitmap.close();
          if (!inviteUrl) throw new Error('No QR code was found. Use a clear, well-lit image of the group invite QR.');
          let parsedInvite;
          try {
            parsedInvite = new URL(inviteUrl);
          } catch {
            throw new Error('That QR is not a WhatsApp group invite QR.');
          }
          const inviteCodeParts = parsedInvite.pathname.split('/').filter(Boolean);
          if (
            parsedInvite.protocol !== 'https:' ||
            parsedInvite.hostname !== 'chat.whatsapp.com' ||
            inviteCodeParts.length !== 1 ||
            !Array.from(inviteCodeParts[0]).every((character) =>
              'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'.includes(character)
            )
          ) {
            throw new Error('That QR is not a WhatsApp group invite QR.');
          }
          groupQr.dataset.inviteUrl = inviteUrl;
          document.getElementById('group-status').textContent = 'Cleaning group invite QR recognized.';
          configureGroup.disabled = false;
        } catch (error) {
          groupQr.dataset.inviteUrl = '';
          document.getElementById('group-status').textContent =
            error instanceof Error ? error.message : 'Unable to read the QR image.';
        }
      });

      configureGroup.addEventListener('click', async () => {
        configureGroup.disabled = true;
        const status = document.getElementById('group-status');
        status.textContent = 'Adding the sender to the cleaning group…';
        try {
          const response = await fetch('/api/v1/hostel/groups/cleaning/invite', {
            method: 'POST',
            headers: {
              authorization: 'Bearer ' + accessToken,
              'content-type': 'application/json'
            },
            body: JSON.stringify({ inviteUrl: groupQr.dataset.inviteUrl })
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(payload.error?.message || 'Group setup failed (' + response.status + ').');
          status.textContent = 'Cleaning group configured. You can send the test message now.';
          groupConfigured = true;
          await refreshGroupStatus();
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : 'Unable to configure the group.';
          configureGroup.disabled = false;
        }
      });
    </script>
  </body>
</html>`;
