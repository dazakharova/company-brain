-- Only in the disposable test database: match the existing API account grants.
CREATE USER 'migration_test'@'%' IDENTIFIED BY 'migration-test-password';
GRANT SELECT, INSERT, UPDATE, CREATE ON company_brain_storage_test.* TO 'migration_test'@'%';
