const { execFileSync, spawnSync } = require('node:child_process');
const path = require('node:path');
const { loadClientEnvironment } = require('../src/main/environment.cjs');
loadClientEnvironment();
const root = path.join(__dirname, '../..');
const compose = (...args) => execFileSync('docker', [
  'compose', '-f', 'compose.client-test.yaml', ...args,
], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
let result = 1;
try {
  compose('up', '--build', '--wait', '--wait-timeout', '180');
  compose('exec', '-T', 'api', 'python', '-m', 'app.seed');
  compose('cp', path.join(root, 'sample-data'), 'api:/tmp/customer-ui-fixtures');
  compose('exec', '-T', 'api', 'python', '-m', 'app.import_data', '/tmp/customer-ui-fixtures',
    '--only', 'customers', 'laptops');
  compose('exec', '-T', 'api', 'python', '-c', [
    'from app.customers import Customer, create_customer',
    'create_customer(Customer(customer_id="LIVE-907", organisation_name="Östergård & <script>stored</script>", support_email="live@example.test", site="Database test office"))',
  ].join('; '));
  const address = compose('port', 'api', '8000').trim();
  const electron = require('electron');
  const run = spawnSync(electron, [path.join(__dirname, 'customers-screen.cjs'), ...process.argv.slice(2)], {
    cwd: path.join(root, 'client'), stdio: 'inherit',
    env: { ...process.env, COMPANY_BRAIN_API_URL: `http://${address}`, CUSTOMERS_DISPOSABLE_TEST: '1' },
  });
  if (run.error) { throw run.error; }
  result = run.status ?? 1;
} catch (error) {
  console.error(error);
} finally {
  try { compose('down'); } catch (error) { console.error(error); result = 1; }
}
process.exitCode = result;
