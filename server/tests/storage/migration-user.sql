-- Only in the disposable test database: match the existing API account grants.
-- The caller selects the database (Compose and CI use different names).
CREATE USER 'migration_test'@'%' IDENTIFIED BY 'migration-test-password';
SET @migration_test_grant = CONCAT(
    'GRANT SELECT, INSERT, UPDATE, CREATE ON `',
    REPLACE(DATABASE(), '`', '``'),
    '`.* TO ''migration_test''@''%'''
);
PREPARE migration_test_grant FROM @migration_test_grant;
EXECUTE migration_test_grant;
DEALLOCATE PREPARE migration_test_grant;
