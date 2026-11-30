const { readFileSync } = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');

const CLIENT_ENV_KEYS = ['COMPANY_BRAIN_API_URL', 'CLIENT_TEST_API_PORT'];

// Resolve from the source file so startup does not depend on the shell's cwd.
function loadClientEnvironment({ envFile = path.join(__dirname, '../../../.env'), env = process.env } = {}) {
  let contents;
  try {
    contents = readFileSync(envFile, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return;
    }
    throw error;
  }
  const values = parseEnv(contents);
  for (const key of CLIENT_ENV_KEYS) {
    if (env[key] === undefined && Object.hasOwn(values, key)) {
      env[key] = values[key];
    }
  }
}

module.exports = { loadClientEnvironment };
