const { createHash } = require('node:crypto');
const { rmSync } = require('node:fs');
const { mkdtemp, writeFile } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { apiEndpoint, registerDetailIPC } = require('./records.cjs');

const MAX_PDF_BYTES = 20 * 1024 * 1024;
const READABLE_ID_LENGTH = 40;

/**
 * Builds the temporary file name from the agreement ID without trusting it:
 * a fixed prefix, the ID with every other character than A-Z a-z 0-9 . _ -
 * replaced by "_" (shortened, for the viewer's title bar), and a SHA-256 prefix
 * of the original ID so that IDs like "AGR 2026" and "AGR_2026" stay distinct.
 * The result never contains a path separator and never starts with a dot.
 */
function pdfFileName(agreementId) {
  const readable = agreementId.replace(/[^A-Za-z0-9._-]/gu, '_').slice(0, READABLE_ID_LENGTH);
  const hash = createHash('sha256').update(agreementId, 'utf8').digest('hex').slice(0, 8);
  return `agreement-${readable}-${hash}.pdf`;
}

async function readLimited(body, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > maxBytes) {
      throw new Error('Agreement PDF is too large');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function createAgreementsClient({ baseUrl, fetchImpl = fetch, timeoutMs = 10000, maxBytes = MAX_PDF_BYTES } = {}) {
  const endpoint = apiEndpoint('agreements', baseUrl);
  return {
    /** Download one agreement PDF from the configured API and check that it is a PDF. */
    async pdf({ agreementId, signal }) {
      const url = new URL(endpoint);
      url.pathname += `/${encodeURIComponent(agreementId)}/pdf`;
      const response = await fetchImpl(url, {
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
        headers: { Accept: 'application/pdf' },
        redirect: 'error',
      });
      if (!response.ok) {
        throw new Error(`Agreement API returned HTTP ${response.status}`);
      }
      const type = response.headers.get('content-type') ?? '';
      if (type.split(';')[0].trim().toLowerCase() !== 'application/pdf') {
        throw new Error('Agreement API did not return a PDF');
      }
      if (Number(response.headers.get('content-length')) > maxBytes) {
        throw new Error('Agreement PDF is too large');
      }
      const bytes = await readLimited(response.body, maxBytes);
      if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
        throw new Error('Agreement API returned an invalid PDF');
      }
      return bytes;
    },
  };
}

/**
 * Writes PDFs into one private temporary folder per app session and hands them
 * to the system PDF viewer. cleanup() removes the folder when the app quits.
 */
function createPdfOpener({ openPath, tempRoot = os.tmpdir() }) {
  let directory;
  let created;
  return {
    async open(agreementId, bytes) {
      // mkdtemp creates the folder with mode 0700: only this user can enter it.
      directory ??= mkdtemp(path.join(tempRoot, 'company-brain-pdf-')).then((value) => { created = value; return value; });
      const file = path.join(await directory, pdfFileName(agreementId));
      await writeFile(file, bytes, { mode: 0o600 });
      const error = await openPath(file);
      if (error) {
        throw new Error('The PDF viewer could not open the agreement');
      }
    },
    cleanup() {
      if (created) {
        rmSync(created, { recursive: true, force: true });
      }
      directory = undefined;
      created = undefined;
    },
  };
}

// The renderer only sends an agreement ID; URL, file path and viewer stay here.
function registerAgreementsIPC(webContents, client, opener) {
  registerDetailIPC(webContents, 'agreement-pdf', async (agreementId, signal) => {
    const bytes = await client.pdf({ agreementId, signal });
    signal.throwIfAborted();
    await opener.open(agreementId, bytes);
    return true;
  });
}

module.exports = { MAX_PDF_BYTES, createAgreementsClient, createPdfOpener, pdfFileName, registerAgreementsIPC };
