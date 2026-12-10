export type EntryKind = 'file' | 'folder';

export interface Entry {
  id: string;
  parentId: string | null;
  kind: EntryKind;
  name: string;
}

export interface CreateEntry {
  kind: EntryKind;
  name: string;
}

export interface RenameEntry {
  name: string;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface FolderPage extends Page<Entry> {
  folder: Entry;
  breadcrumbs: Entry[];
}

export interface SearchHit extends Entry {
  kind: 'file';
  parentPath: string;
}

export interface ApiErrorResponse {
  code: string;
  message: string;
}
