-- CreateTable
CREATE TABLE `short_links` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(32) NOT NULL,
    `title` VARCHAR(64) NOT NULL,
    `description` VARCHAR(160) NOT NULL,
    `cover_image` VARCHAR(500) NOT NULL,
    `channel` VARCHAR(32) NOT NULL DEFAULT 'douyin_group',
    `jump_type` VARCHAR(32) NOT NULL DEFAULT 'wechat_pool',
    `wecom_url` VARCHAR(500) NULL,
    `wechat_pool` JSON NOT NULL,
    `rotate_index` INTEGER NOT NULL DEFAULT 0,
    `backup_domain` VARCHAR(255) NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `user_id` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `short_links_code_key`(`code`),
    INDEX `short_links_user_id_idx`(`user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `link_events` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `short_link_id` INTEGER NOT NULL,
    `event_type` VARCHAR(32) NOT NULL,
    `assigned_wechat` VARCHAR(64) NULL,
    `client_env` VARCHAR(32) NOT NULL DEFAULT 'browser',
    `ip` VARCHAR(64) NULL,
    `user_agent` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `link_events_short_link_id_event_type_created_at_idx`(`short_link_id`, `event_type`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `short_links` ADD CONSTRAINT `short_links_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `link_events` ADD CONSTRAINT `link_events_short_link_id_fkey` FOREIGN KEY (`short_link_id`) REFERENCES `short_links`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
