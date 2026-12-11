import { rm } from 'node:fs/promises';

// Electron helpers or the external PDF viewer can retain Windows temp handles
// after the application exits. Give them time to release those handles without
// blocking the event loop; an ephemeral CI runner can remove any leftovers.
export async function removePackageTestDirectory(directory, {
  platform = process.platform,
  remove = rm,
  warn = console.warn,
} = {}) {
  try {
    await remove(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  } catch (error) {
    if (platform !== 'win32' || !['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(error.code)) {
      throw error;
    }
    warn(`Package test cleanup: Windows still holds a temporary file (${error.code}). `
      + `Leaving ${directory} for manual/runner cleanup. Application checks are unchanged.`);
  }
}
