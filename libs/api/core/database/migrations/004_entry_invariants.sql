ALTER TABLE entries
  ADD CONSTRAINT entries_valid_name CHECK (
    name NOT IN ('.', '..')
    AND strpos(name, '/') = 0
    AND strpos(name, chr(92)) = 0
    AND name !~ U&'[\0001-\001F\007F-\009F]'
    AND btrim(name, U&'\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') <> ''
  ),
  ADD CONSTRAINT entries_root_name CHECK (
    parent_id IS NOT NULL OR name = 'Root'
  );

-- Check existing rows while ALTER TABLE holds the table lock.
DO $$
DECLARE
  reachable_count bigint;
BEGIN
  WITH RECURSIVE tree AS (
    SELECT id, kind FROM entries WHERE parent_id IS NULL
    UNION ALL
    SELECT child.id, child.kind
    FROM entries AS child
    JOIN tree AS parent ON child.parent_id = parent.id
    WHERE parent.kind = 'folder'
  )
  SELECT count(*) INTO reachable_count FROM tree;

  IF reachable_count = 0 OR reachable_count <> (SELECT count(*) FROM entries) THEN
    RAISE EXCEPTION 'Existing entries must form a single tree under the root with folder-only parents.';
  END IF;
END;
$$;

CREATE FUNCTION entries_require_folder_parent() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  parent_exists boolean;
BEGIN
  -- Qualify the actual trigger relation even if the caller uses a different search path.
  EXECUTE format(
    'SELECT EXISTS (SELECT FROM %I.%I WHERE id = $1 AND kind = $2 FOR KEY SHARE)',
    TG_TABLE_SCHEMA,
    TG_TABLE_NAME
  ) INTO parent_exists USING NEW.parent_id, 'folder'::text;

  IF NOT parent_exists THEN
    RAISE EXCEPTION 'The parent must be an existing folder.'
      USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'entries_folder_parent';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION entries_reject_structure_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The entry ID, parent, and kind cannot be changed.'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'entries_structure_immutable';
END;
$$;

CREATE FUNCTION entries_reject_root_removal() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The root folder cannot be removed.'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'entries_root_protected';
END;
$$;

-- Parents must be inserted first and their structure is immutable. The
-- existing foreign key protects insert/delete races and cascades deletions.
CREATE TRIGGER entries_folder_parent
BEFORE INSERT ON entries
FOR EACH ROW WHEN (NEW.parent_id IS NOT NULL)
EXECUTE FUNCTION entries_require_folder_parent();

CREATE TRIGGER entries_structure_immutable
BEFORE UPDATE OF id, parent_id, kind ON entries
FOR EACH ROW WHEN (
  NEW.id IS DISTINCT FROM OLD.id
  OR NEW.parent_id IS DISTINCT FROM OLD.parent_id
  OR NEW.kind IS DISTINCT FROM OLD.kind
)
EXECUTE FUNCTION entries_reject_structure_update();

CREATE TRIGGER entries_root_protected
BEFORE DELETE ON entries
FOR EACH ROW WHEN (OLD.parent_id IS NULL)
EXECUTE FUNCTION entries_reject_root_removal();

CREATE TRIGGER entries_truncate_protected
BEFORE TRUNCATE ON entries
FOR EACH STATEMENT
EXECUTE FUNCTION entries_reject_root_removal();
