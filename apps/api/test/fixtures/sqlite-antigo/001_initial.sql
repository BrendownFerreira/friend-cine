-- Datas: TEXT ISO 8601 com Z, preenchidas pela aplicação (new Date().toISOString()). Booleanos: INTEGER 0/1.

CREATE TABLE titles (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('movie','series','anime','other')),
  name TEXT NOT NULL,
  original_name TEXT,
  year INTEGER,
  overview TEXT,
  poster_path TEXT,
  backdrop_path TEXT,
  genres TEXT NOT NULL DEFAULT '[]',
  tmdb_id INTEGER,
  tmdb_kind TEXT CHECK (tmdb_kind IN ('movie','tv')),
  runtime INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE seasons (
  id INTEGER PRIMARY KEY,
  title_id INTEGER NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  name TEXT,
  overview TEXT,
  poster_path TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (title_id, number)
);

CREATE TABLE episodes (
  id INTEGER PRIMARY KEY,
  season_id INTEGER NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  name TEXT,
  overview TEXT,
  still_path TEXT,
  air_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (season_id, number)
);

CREATE TABLE playables (
  id INTEGER PRIMARY KEY,
  title_id INTEGER NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  episode_id INTEGER REFERENCES episodes(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (title_id, episode_id)
);
-- SQLite trata NULL como distinto em UNIQUE: o filme (episode_id nulo) precisa do índice parcial.
CREATE UNIQUE INDEX playables_movie ON playables(title_id) WHERE episode_id IS NULL;

CREATE TABLE sources (
  id INTEGER PRIMARY KEY,
  playable_id INTEGER NOT NULL REFERENCES playables(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('original','custom')),
  slot TEXT CHECK (slot IN ('2160p','1080p','720p','360p')),
  path TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  probe TEXT,
  duration REAL,
  video_codec TEXT,
  width INTEGER,
  height INTEGER,
  pix_fmt TEXT,
  hdr INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((role = 'original' AND slot IS NULL) OR (role = 'custom' AND slot IS NOT NULL))
);
CREATE INDEX sources_playable ON sources(playable_id);
-- Trocar a original = apagar e inserir na mesma transação.
CREATE UNIQUE INDEX sources_one_original ON sources(playable_id) WHERE role = 'original';
CREATE UNIQUE INDEX sources_one_custom_per_slot ON sources(playable_id, slot) WHERE role = 'custom';

CREATE TABLE versions (
  id INTEGER PRIMARY KEY,
  playable_id INTEGER NOT NULL REFERENCES playables(id) ON DELETE CASCADE,
  slot TEXT NOT NULL CHECK (slot IN ('original','2160p','1080p','720p','360p')),
  state TEXT NOT NULL DEFAULT 'off' CHECK (state IN ('off','queued','processing','ready','failed')),
  origin TEXT CHECK (origin IN ('passthrough','generated','custom')),
  source_id INTEGER REFERENCES sources(id) ON DELETE SET NULL,
  codec TEXT,
  width INTEGER,
  height INTEGER,
  bitrate INTEGER,
  hls_dir TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (playable_id, slot)
);

-- A fonte de uma versão precisa ser do mesmo playable.
CREATE TRIGGER versions_source_same_playable_ins BEFORE INSERT ON versions
WHEN NEW.source_id IS NOT NULL AND (SELECT playable_id FROM sources WHERE id = NEW.source_id) IS NOT NEW.playable_id
BEGIN
  SELECT RAISE(ABORT, 'A fonte pertence a outro playable');
END;
CREATE TRIGGER versions_source_same_playable_upd BEFORE UPDATE OF source_id, playable_id ON versions
WHEN NEW.source_id IS NOT NULL AND (SELECT playable_id FROM sources WHERE id = NEW.source_id) IS NOT NEW.playable_id
BEGIN
  SELECT RAISE(ABORT, 'A fonte pertence a outro playable');
END;
-- Apagar uma fonte (custom) desliga a versão que dependia dela; sem isso sobraria hls_dir apontando para nada.
CREATE TRIGGER sources_before_delete BEFORE DELETE ON sources
BEGIN
  UPDATE versions SET state = 'off', origin = NULL, hls_dir = NULL, source_id = NULL WHERE source_id = OLD.id;
END;

CREATE TABLE audio_tracks (
  id INTEGER PRIMARY KEY,
  source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  stream_index INTEGER NOT NULL,
  language TEXT NOT NULL,
  label TEXT,
  codec TEXT,
  channels INTEGER,
  is_original INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  is_default INTEGER NOT NULL DEFAULT 0,
  rendition_dir TEXT,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','processing','ready','failed','unsupported')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX audio_tracks_source ON audio_tracks(source_id);

CREATE TABLE subtitle_tracks (
  id INTEGER PRIMARY KEY,
  source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  stream_index INTEGER NOT NULL,
  language TEXT NOT NULL,
  label TEXT,
  format TEXT,
  forced INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  is_default INTEGER NOT NULL DEFAULT 0,
  supported INTEGER NOT NULL DEFAULT 1,
  vtt_path TEXT,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','processing','ready','failed','unsupported')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX subtitle_tracks_source ON subtitle_tracks(source_id);

CREATE TABLE jobs (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('probe','video','audio','subtitle','thumbnails','preview')),
  resource TEXT NOT NULL CHECK (resource IN ('gpu','cpu','io')),
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','failed','canceled')),
  progress REAL NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 1),
  fps REAL,
  eta_seconds REAL,
  payload TEXT,
  error TEXT,
  pid INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  finished_at TEXT,
  target_type TEXT CHECK (target_type IN ('source','version','audio_track','subtitle_track')),
  target_id INTEGER,
  -- apagar o playable não apaga o job: a fila cancela os jobs e espera o processo terminar antes de remover pastas
  playable_id INTEGER REFERENCES playables(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX jobs_state_resource ON jobs(state, resource);
CREATE INDEX jobs_playable ON jobs(playable_id);

CREATE TABLE activity (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  entity TEXT NOT NULL CHECK (entity IN ('title','season','episode','playable','source','version','audio_track','subtitle_track','job','incoming','room')),
  entity_id INTEGER,
  action TEXT NOT NULL CHECK (action IN ('create','update','delete','classify','discard','upload','replace','activate','deactivate','cancel','retry')),
  before TEXT,
  after TEXT,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX activity_entity ON activity(entity, entity_id);

CREATE TABLE incoming_files (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  suggested_kind TEXT NOT NULL DEFAULT 'movie' CHECK (suggested_kind IN ('movie','series','anime','other')),
  suggestion TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
