CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  player_id INTEGER NOT NULL REFERENCES players(id),
  game_id TEXT NOT NULL REFERENCES games(id),
  seed INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE INDEX runs_player_open ON runs (player_id, used_at, started_at);
CREATE INDEX runs_open_started ON runs (used_at, started_at);

ALTER TABLE scores ADD COLUMN run_id TEXT;
ALTER TABLE scores ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX scores_run ON scores (run_id) WHERE run_id IS NOT NULL;
