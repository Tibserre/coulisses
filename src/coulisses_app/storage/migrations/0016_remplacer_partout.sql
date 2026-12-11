-- « Tout remplacer » (spec §7.6): the text corrections made together share a `batch`, so
-- that one Cmd-Z undoes them all and one Cmd-Shift-Z redoes them all. Each stays an
-- `edit_text` of its own, carried over line by line. None: made alone.
ALTER TABLE edit ADD COLUMN batch TEXT;
