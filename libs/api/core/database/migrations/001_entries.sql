CREATE TABLE entries (
  id uuid PRIMARY KEY,
  parent_id uuid REFERENCES entries(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('file', 'folder')),
  name text COLLATE "C" NOT NULL CHECK (char_length(name) BETWEEN 1 AND 255),
  CONSTRAINT entries_root CHECK (
    (id = '00000000-0000-0000-0000-000000000000'
      AND parent_id IS NULL AND kind = 'folder')
    OR (id <> '00000000-0000-0000-0000-000000000000' AND parent_id IS NOT NULL)
  ),
  CONSTRAINT entries_sibling_name UNIQUE (parent_id, name)
);

INSERT INTO entries (id, kind, name)
VALUES ('00000000-0000-0000-0000-000000000000', 'folder', 'Root');
