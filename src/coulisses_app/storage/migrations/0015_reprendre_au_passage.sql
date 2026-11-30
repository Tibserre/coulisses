-- ADR 0097: a correction not carried over to a new version is answered at its passage.
-- `settled`: put back (« oui », the copy made is `carried_edit_id`) or dismissed (« non »,
-- the user's explicit decision; the original stays on the version before). None: still to
-- take back. Nothing is removed.
ALTER TABLE edit_carryover ADD COLUMN settled TEXT CHECK (settled IN ('put_back', 'dismissed'));
ALTER TABLE edit_carryover ADD COLUMN settled_at TEXT;
