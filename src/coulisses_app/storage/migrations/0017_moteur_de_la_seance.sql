-- The engine chosen for a session (ADR 0100): the name of a product profile of the engine.
-- None: nothing chosen, it takes the default one when its processing is queued. Once a
-- processing is asked for, its own parameters say which engine it runs with.
ALTER TABLE session ADD COLUMN profile TEXT;
