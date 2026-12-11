// Read-only check of the actual Electron/Node TLS stack against the deployed API.
const assert = require('node:assert/strict');
const path = require('node:path');
const { app } = require('electron');
const { createBackendTransport, DEPLOYED_API_URL } = require('../src/main/backend.cjs');

app.whenReady().then(async () => {
  const transport = createBackendTransport({ certificateFile: path.join(__dirname, '../../deploy/proxy/company-brain.crt') });
  try {
    await assert.rejects(fetch(`${DEPLOYED_API_URL}/health`, { signal: AbortSignal.timeout(15000) }));
    for (const endpoint of ['health', 'health/db', 'customers', 'laptops', `guides?on_date=${new Date().toISOString().slice(0, 10)}`]) {
      const response = await transport.fetchImpl(`${DEPLOYED_API_URL}/${endpoint}`, {
        redirect: 'error', signal: AbortSignal.timeout(15000),
      });
      assert.equal(response.status, 200, endpoint);
      await response.json();
      console.log(`PASS Electron bundled certificate: ${endpoint}`);
    }
  } finally {
    await transport.close();
  }
  app.quit();
}).catch((error) => { console.error(error); app.exit(1); });
