CREATE TABLE IF NOT EXISTS customers (
    customer_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    organisation_name VARCHAR(255) NOT NULL,
    support_email VARCHAR(254) NOT NULL,
    site VARCHAR(255) NOT NULL,
    PRIMARY KEY (customer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
