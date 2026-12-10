import {
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import type { Page, SearchHit } from '@file-explorer/shared/domain/files';
import {
  BehaviorSubject,
  catchError,
  combineLatest,
  map,
  of,
  startWith,
  switchMap,
  timer,
} from 'rxjs';
import { errorMessage, FileApi } from '@file-explorer/web/core/client';

interface SearchQuery {
  name: string;
  parentId: string | null;
}

@Component({
  selector: 'app-file-search',
  imports: [RouterLink],
  templateUrl: './file-search.html',
})
export class FileSearch {
  readonly folderId = input.required<string>();
  readonly revision = input.required<number>();

  private readonly api = inject(FileApi);
  private readonly destroyRef = inject(DestroyRef);
  private readonly submitted = new BehaviorSubject<SearchQuery | null>(null);
  protected readonly text = signal('');
  protected readonly hasSearchText = computed(() => this.text().trim().length > 0);
  protected readonly scope = signal<'all' | 'folder'>('all');
  protected readonly showSuggestions = signal(false);
  protected readonly selected = linkedSignal<number, SearchHit | null>({
    source: this.revision,
    computation: () => null,
  });
  private readonly parentId = computed(() => (this.scope() === 'folder' ? this.folderId() : null));
  private readonly suggestionQuery = computed(() =>
    this.showSuggestions() && this.text() !== ''
      ? { prefix: this.text(), parentId: this.parentId(), revision: this.revision() }
      : null,
  );
  private readonly suggestionsState = toSignal(
    toObservable(this.suggestionQuery).pipe(
      switchMap((query) =>
        query === null
          ? of(null)
          : timer(200).pipe(
              switchMap(() => this.api.suggestions(query.prefix, query.parentId)),
              map((items) => ({ query, items, error: '' })),
              catchError((error: unknown) =>
                of({ query, items: [], error: errorMessage(error, 'Could not load suggestions.') }),
              ),
            ),
      ),
    ),
  );
  protected readonly suggestions = computed(() => {
    const state = this.suggestionsState();
    return state?.query === this.suggestionQuery() ? state : null;
  });

  protected readonly exactState = toSignal(
    combineLatest([this.submitted, toObservable(this.revision)]).pipe(
      switchMap(([query]) =>
        query === null
          ? of(null)
          : this.api.exact(query.name, query.parentId).pipe(
              map((page) => ({ query, page, loading: false, error: '' })),
              catchError((error: unknown) =>
                of({
                  query,
                  page: null,
                  loading: false,
                  error: errorMessage(error, 'Search failed.'),
                }),
              ),
              startWith({ query, page: null, loading: true, error: '' }),
            ),
      ),
    ),
  );
  protected readonly results = linkedSignal(() => this.exactState()?.page ?? null);
  protected readonly loadingPage = signal(false);
  protected readonly pageError = linkedSignal({ source: this.exactState, computation: () => '' });

  protected changeText(text: string): void {
    this.text.set(text);
    this.clearSelection();
    this.showSuggestions.set(true);
  }

  protected changeScope(scope: string): void {
    this.scope.set(scope === 'folder' ? 'folder' : 'all');
    this.clearSelection();
    this.showSuggestions.set(true);
  }

  private clearSelection(): void {
    this.selected.set(null);
    this.submitted.next(null);
  }

  protected search(event: SubmitEvent): void {
    event.preventDefault();
    if (!this.text().trim()) return;
    this.showSuggestions.set(false);
    this.selected.set(null);
    this.submitted.next({ name: this.text(), parentId: this.parentId() });
  }

  protected select(hit: SearchHit): void {
    this.submitted.next(null);
    this.showSuggestions.set(false);
    this.selected.set(hit);
    this.text.set(hit.name);
  }

  protected loadMore(page: Page<SearchHit>): void {
    const query = this.exactState()?.query;
    if (!query || !page.nextCursor || this.loadingPage()) return;
    this.loadingPage.set(true);
    this.pageError.set('');
    this.api
      .exact(query.name, query.parentId, page.nextCursor)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (nextPage) => {
          if (this.results() === page)
            this.results.set({ ...nextPage, items: [...page.items, ...nextPage.items] });
          this.loadingPage.set(false);
        },
        error: (error: unknown) => {
          if (this.results() === page)
            this.pageError.set(errorMessage(error, 'Could not load more results.'));
          this.loadingPage.set(false);
        },
      });
  }
}
