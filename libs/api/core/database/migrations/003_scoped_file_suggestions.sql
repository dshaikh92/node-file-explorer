CREATE INDEX entries_files_parent_name_idx ON entries (parent_id, name) WHERE kind = 'file';
