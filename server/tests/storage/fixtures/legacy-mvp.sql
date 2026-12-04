CREATE TABLE IF NOT EXISTS customers (
    customer_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    organisation_name VARCHAR(255) NOT NULL,
    support_email VARCHAR(254) NOT NULL,
    site VARCHAR(255) NOT NULL,
    PRIMARY KEY (customer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS laptops (
    device_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    customer_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    manufacturer VARCHAR(100) NOT NULL,
    model VARCHAR(255) NOT NULL,
    serial_number VARCHAR(255) NOT NULL,
    operating_system VARCHAR(255) NOT NULL,
    site VARCHAR(255) NOT NULL,
    status VARCHAR(32) NOT NULL,
    PRIMARY KEY (device_id),
    UNIQUE KEY customer_device (customer_id, device_id),
    CONSTRAINT laptop_customer FOREIGN KEY (customer_id) REFERENCES customers (customer_id)
        ON DELETE RESTRICT ON UPDATE RESTRICT,
    CHECK (status IN ('active', 'in_repair', 'retired'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS support_agreements (
    agreement_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    customer_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    title VARCHAR(255) NOT NULL,
    support_plan VARCHAR(64) NOT NULL,
    valid_from DATE NOT NULL,
    valid_until DATE NOT NULL,
    pdf_path VARCHAR(1024) NOT NULL,
    PRIMARY KEY (agreement_id),
    KEY customer_validity (customer_id, valid_from, valid_until),
    CONSTRAINT agreement_customer FOREIGN KEY (customer_id) REFERENCES customers (customer_id)
        ON DELETE RESTRICT ON UPDATE RESTRICT,
    CHECK (valid_until >= valid_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS support_tickets (
    ticket_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    customer_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    device_id VARCHAR(64) COLLATE utf8mb4_bin NULL,
    opened_at DATETIME NOT NULL,
    title VARCHAR(255) NOT NULL,
    description TEXT NOT NULL,
    status VARCHAR(32) NOT NULL,
    resolution TEXT NULL,
    PRIMARY KEY (ticket_id),
    KEY customer_device (customer_id, device_id),
    KEY customer_opened (customer_id, opened_at),
    KEY device_opened (device_id, opened_at),
    CONSTRAINT ticket_customer FOREIGN KEY (customer_id) REFERENCES customers (customer_id)
        ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT ticket_customer_device FOREIGN KEY (customer_id, device_id)
        REFERENCES laptops (customer_id, device_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CHECK (status IN ('open', 'resolved')),
    CHECK (status <> 'resolved' OR
        (resolution IS NOT NULL AND CHAR_LENGTH(TRIM(resolution)) > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS support_guides (
    guide_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    version VARCHAR(32) COLLATE utf8mb4_bin NOT NULL,
    title VARCHAR(255) NOT NULL,
    content_markdown LONGTEXT NOT NULL,
    status VARCHAR(32) NOT NULL,
    effective_from DATE NULL,
    effective_until DATE NULL,
    updated DATE NULL,
    source_path VARCHAR(512) COLLATE utf8mb4_bin NOT NULL,
    PRIMARY KEY (guide_id, version),
    UNIQUE KEY guide_source_path (source_path),
    KEY status_effective (status, effective_from),
    CHECK (status IN ('published', 'archived', 'draft')),
    CHECK (status = 'draft' OR effective_from IS NOT NULL),
    CHECK (effective_until IS NULL OR
        (effective_from IS NOT NULL AND effective_until >= effective_from))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
