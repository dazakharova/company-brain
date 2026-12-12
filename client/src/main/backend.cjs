const { readFileSync } = require('node:fs');
const { Agent } = require('undici');
const { apiEndpoint } = require('./records.cjs');

const DEPLOYED_API_URL = 'https://vamk.net:33001';

function backendApiUrl({ isPackaged, env = process.env }) {
  const apiUrl = env.COMPANY_BRAIN_API_URL ?? (isPackaged ? DEPLOYED_API_URL : 'http://127.0.0.1:8000');
  // Validate once at startup, using the same rules as every API adapter.
  apiEndpoint('health', apiUrl);
  return apiUrl;
}

function createBackendTransport({ certificateFile, fetchImpl = fetch }) {
  // This anchor is used only for the school's exact HTTPS origin. It never
  // changes global Node/OS trust or disables hostname/expiry verification.
  const dispatcher = new Agent({ connect: { ca: readFileSync(certificateFile, 'utf8') } });
  return {
    fetchImpl(url, options) {
      return fetchImpl(url, new URL(url).origin === DEPLOYED_API_URL
        ? { ...options, dispatcher } : options);
    },
    close: () => dispatcher.close(),
  };
}

module.exports = { DEPLOYED_API_URL, backendApiUrl, createBackendTransport };
