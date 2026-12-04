ALTER TABLE guestbook_messages ADD COLUMN owner_note TEXT NOT NULL DEFAULT '';
ALTER TABLE guestbook_messages ADD COLUMN owner_note_at TEXT NOT NULL DEFAULT '';
