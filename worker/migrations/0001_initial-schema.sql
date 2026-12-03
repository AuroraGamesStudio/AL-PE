-- D1 Migration: 0001_initial_schema
-- 执行：npx wrangler d1 migrations apply --remote

CREATE TABLE IF NOT EXISTS users (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    username    TEXT UNIQUE NOT NULL,
    email       TEXT UNIQUE,
    password    TEXT NOT NULL,
    avatar_url  TEXT DEFAULT '',
    created_at  INTEGER NOT NULL,
    role        TEXT DEFAULT 'user'
);

CREATE TABLE IF NOT EXISTS tokens (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id  INTEGER NOT NULL,
    token    TEXT UNIQUE NOT NULL,
    expires  INTEGER NOT NULL,
    created  INTEGER NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS skins (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    tid         TEXT UNIQUE NOT NULL,
    uploader_id INTEGER NOT NULL,
    name        TEXT NOT NULL,
    description TEXT DEFAULT '',
    model       TEXT DEFAULT 'classic',
    image_url   TEXT NOT NULL,
    price       REAL DEFAULT 0,
    likes       INTEGER DEFAULT 0,
    downloads   INTEGER DEFAULT 0,
    wechat_qr   TEXT DEFAULT '',
    alipay_qr   TEXT DEFAULT '',
    created_at  INTEGER NOT NULL,
    FOREIGN KEY(uploader_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS capes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    tid         TEXT UNIQUE NOT NULL,
    uploader_id INTEGER NOT NULL,
    name        TEXT NOT NULL,
    description TEXT DEFAULT '',
    image_url   TEXT NOT NULL,
    price       REAL DEFAULT 0,
    likes       INTEGER DEFAULT 0,
    downloads   INTEGER DEFAULT 0,
    wechat_qr   TEXT DEFAULT '',
    alipay_qr   TEXT DEFAULT '',
    created_at  INTEGER NOT NULL,
    FOREIGN KEY(uploader_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_skins_model   ON skins(model);
CREATE INDEX IF NOT EXISTS idx_skins_created ON skins(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_capes_created ON capes(created_at DESC);
