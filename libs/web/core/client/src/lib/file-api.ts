import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type {
  ApiErrorResponse,
  CreateEntry,
  Entry,
  FolderPage,
  Page,
  RenameEntry,
  SearchHit,
} from '@file-explorer/shared/domain/files';

@Injectable({ providedIn: 'root' })
export class FileApi {
  private readonly http = inject(HttpClient);

  children(id: string, cursor?: string): Observable<FolderPage> {
    return this.http.get<FolderPage>(this.childrenUrl(id), {
      params: cursor ? { cursor } : {},
    });
  }

  create(id: string, entry: CreateEntry): Observable<Entry> {
    return this.http.post<Entry>(this.childrenUrl(id), entry);
  }

  rename(id: string, entry: RenameEntry): Observable<Entry> {
    return this.http.patch<Entry>(this.entryUrl(id), entry);
  }

  delete(id: string): Observable<void> {
    return this.http.delete<void>(this.entryUrl(id));
  }

  exact(name: string, parentId: string | null, cursor?: string): Observable<Page<SearchHit>> {
    let params = new HttpParams().set('name', name);
    if (parentId !== null) params = params.set('parentId', parentId);
    if (cursor) params = params.set('cursor', cursor);
    return this.http.get<Page<SearchHit>>('/api/files/search', { params });
  }

  suggestions(prefix: string, parentId: string | null): Observable<SearchHit[]> {
    let params = new HttpParams().set('prefix', prefix);
    if (parentId !== null) params = params.set('parentId', parentId);
    return this.http.get<SearchHit[]>('/api/files/suggestions', { params });
  }

  private childrenUrl(id: string): string {
    return `/api/folders/${encodeURIComponent(id)}/children`;
  }

  private entryUrl(id: string): string {
    return `/api/entries/${encodeURIComponent(id)}`;
  }
}

export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof HttpErrorResponse) {
    const body = error.error as Partial<ApiErrorResponse> | null;
    if (typeof body?.message === 'string') return body.message;
  }
  return fallback;
}
