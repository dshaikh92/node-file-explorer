export const ROOT_ID = '00000000-0000-0000-0000-000000000000';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function isEntryId(value: string): boolean {
  return uuid.test(value);
}

export function validName(name: string): boolean {
  return entryNameError(name) === null;
}

export function entryNameError(name: string): string | null {
  if (!name.trim()) return 'Enter a name.';
  if ([...name].length > 255) return 'Use 255 characters or fewer.';
  if (name === '.' || name === '..') return 'Names cannot be a single dot or two dots.';
  if (/[/\\]/u.test(name)) return 'Names cannot contain slashes or backslashes.';
  if (/[\p{Cc}\p{Cs}]/u.test(name)) return 'Names cannot contain control or invalid characters.';
  return null;
}
