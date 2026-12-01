-- Company Brain (#23): application database and API account.
-- Run as the MariaDB root user on the database LXC. Never commit a real password;
-- see deploy/db/README.md for how the password is generated and passed in.

CREATE DATABASE IF NOT EXISTS company_brain
    CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Only the API container (10.0.3.102) may log in with this account.
CREATE USER IF NOT EXISTS 'company_brain_app'@'10.0.3.102'
    IDENTIFIED BY '__APP_PASSWORD__';

-- SELECT: read queries. INSERT and UPDATE: seed uses INSERT ... ON DUPLICATE KEY UPDATE.
-- CREATE: init_db runs CREATE TABLE IF NOT EXISTS. No DROP, DELETE or global rights.
GRANT SELECT, INSERT, UPDATE, CREATE ON company_brain.* TO 'company_brain_app'@'10.0.3.102';
