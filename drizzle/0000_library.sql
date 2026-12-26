CREATE TABLE profiles (
 owner TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL, snapshot TEXT, saved INTEGER
);
--> statement-breakpoint
CREATE TABLE contacts (
 sender TEXT NOT NULL, recipient TEXT NOT NULL, accepted INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (sender,recipient)
);
