CREATE TABLE games (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE players (
  id INTEGER PRIMARY KEY,
  uid TEXT NOT NULL UNIQUE,
  nickname TEXT NOT NULL,
  nickname_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE scores (
  id INTEGER PRIMARY KEY,
  player_id INTEGER NOT NULL REFERENCES players(id),
  game_id TEXT NOT NULL REFERENCES games(id),
  distance REAL NOT NULL,
  seed INTEGER NOT NULL,
  duration REAL NOT NULL,
  inputs TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX scores_game_distance ON scores (game_id, distance DESC);
CREATE INDEX scores_game_created ON scores (game_id, created_at);
CREATE INDEX scores_player_game_created ON scores (player_id, game_id, created_at);

INSERT INTO games (id, name, created_at) VALUES ('mirrorline', 'Mirrorline', CAST(unixepoch('subsec') * 1000 AS INTEGER));
