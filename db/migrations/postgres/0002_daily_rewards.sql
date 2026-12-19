CREATE TABLE daily_rewards (
  user_id text PRIMARY KEY REFERENCES profiles(user_id) ON DELETE CASCADE,
  xp integer NOT NULL CHECK (xp >= 0),
  streak integer NOT NULL CHECK (streak >= 1),
  last_day date NOT NULL
);
