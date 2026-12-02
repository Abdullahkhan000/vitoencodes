CREATE TABLE shows (
 id TEXT PRIMARY KEY,
 kind TEXT NOT NULL CHECK (kind IN ('ott','anime')),
 slug TEXT NOT NULL UNIQUE,
 title TEXT NOT NULL,
 original_title TEXT NOT NULL DEFAULT '',
 year INTEGER,
 synopsis TEXT NOT NULL DEFAULT '',
 poster TEXT NOT NULL DEFAULT '',
 backdrop TEXT NOT NULL DEFAULT '',
 genres TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
 details TEXT NOT NULL DEFAULT '{}',
 created_at TEXT NOT NULL DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS.MS'),
 updated_at TEXT
);
CREATE INDEX shows_public_kind ON shows(status,kind,title);
CREATE TABLE show_seasons (
 id TEXT PRIMARY KEY,
 show_id TEXT NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
 season_number INTEGER NOT NULL,
 title TEXT NOT NULL DEFAULT '',
 synopsis TEXT NOT NULL DEFAULT '',
 poster TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'published',
 UNIQUE(show_id,season_number)
);
CREATE INDEX show_seasons_order ON show_seasons(show_id,season_number);
CREATE TABLE show_episodes (
 id TEXT PRIMARY KEY,
 season_id TEXT NOT NULL REFERENCES show_seasons(id) ON DELETE CASCADE,
 episode_number INTEGER NOT NULL,
 title TEXT NOT NULL,
 synopsis TEXT NOT NULL DEFAULT '',
 air_date TEXT NOT NULL DEFAULT '',
 runtime TEXT NOT NULL DEFAULT '',
 still TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'published',
 UNIQUE(season_id,episode_number)
);
CREATE INDEX show_episodes_order ON show_episodes(season_id,episode_number);
CREATE TABLE episode_encodes (
 id TEXT PRIMARY KEY,
 episode_id TEXT NOT NULL REFERENCES show_episodes(id) ON DELETE CASCADE,
 filename TEXT NOT NULL DEFAULT '',
 resolution TEXT NOT NULL DEFAULT '1080p',
 category TEXT NOT NULL DEFAULT 'WEB-DL',
 size TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'draft',
 links TEXT NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(links::jsonb)='array'),
 details TEXT NOT NULL DEFAULT '{}',
 created_at TEXT NOT NULL DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS.MS')
);
CREATE INDEX episode_encodes_episode ON episode_encodes(episode_id,status);
