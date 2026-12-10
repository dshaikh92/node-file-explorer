import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  inject,
  Injector,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import type { ElementRef } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { entryNameError } from '@file-explorer/shared/domain/files';
import type { Entry, EntryKind, FolderPage } from '@file-explorer/shared/domain/files';
import {
  BehaviorSubject,
  catchError,
  combineLatest,
  distinctUntilChanged,
  map,
  of,
  scan,
  startWith,
  switchMap,
} from 'rxjs';
import { errorMessage, FileApi } from '@file-explorer/web/core/client';
import { FileSearch } from '@file-explorer/web/features/search';

interface FolderState {
  id: string;
  page: FolderPage | null;
  error: string;
  loading: boolean;
}

interface RenameDraft {
  entry: Entry;
  name: string;
  error: string;
}

@Component({
  selector: 'app-explorer',
  imports: [RouterLink, FileSearch],
  templateUrl: './explorer.html',
})
export class Explorer {
  private readonly api = inject(FileApi);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly cancelButton = viewChild<ElementRef<HTMLButtonElement>>('cancelDelete');
  private readonly renameInput = viewChild<ElementRef<HTMLInputElement>>('renameInput');
  private deleteTrigger?: HTMLButtonElement;
  private renameTrigger?: HTMLButtonElement;
  private readonly updates = new BehaviorSubject(0);
  private readonly folderIds = inject(ActivatedRoute).paramMap.pipe(
    map((params) => params.get('id') ?? 'root'),
    distinctUntilChanged(),
  );

  protected readonly folderId = toSignal(this.folderIds, { requireSync: true });
  protected readonly listing = toSignal(
    combineLatest([this.folderIds, this.updates]).pipe(
      switchMap(([id]) =>
        this.api.children(id).pipe(
          map((page) => ({ id, page, error: '', loading: false })),
          catchError((error: unknown) =>
            of({
              id,
              page: null,
              error: errorMessage(error, 'Could not open this folder.'),
              loading: false,
            }),
          ),
          startWith({ id, page: null, error: '', loading: true }),
        ),
      ),
      scan((previous: FolderState, current: FolderState) =>
        current.loading && previous.id === current.id
          ? { ...current, page: previous.page }
          : current,
      ),
    ),
    { requireSync: true },
  );

  protected readonly page = linkedSignal(() => this.listing().page);
  protected readonly revision = toSignal(this.updates, { requireSync: true });
  protected readonly name = linkedSignal({ source: this.folderId, computation: () => '' });
  protected readonly nameError = computed(() => entryNameError(this.name()));
  protected readonly kind = linkedSignal<string, EntryKind>({
    source: this.folderId,
    computation: () => 'folder',
  });
  protected readonly formError = linkedSignal({ source: this.folderId, computation: () => '' });
  protected readonly pageError = linkedSignal({ source: this.listing, computation: () => '' });
  protected readonly deletion = linkedSignal<string, Entry | null>({
    source: this.folderId,
    computation: () => null,
  });
  protected readonly renameDraft = linkedSignal<string, RenameDraft | null>({
    source: this.folderId,
    computation: () => null,
  });
  protected readonly renameNameError = computed(() => {
    const draft = this.renameDraft();
    return draft ? entryNameError(draft.name) : null;
  });
  protected readonly saving = signal(false);
  protected readonly loadingPage = signal(false);
  protected readonly canCreate = computed(
    () => !this.saving() && !this.listing().loading && this.nameError() === null,
  );
  protected readonly canRename = computed(() => {
    const draft = this.renameDraft();
    return (
      draft !== null &&
      draft.name !== draft.entry.name &&
      this.renameNameError() === null &&
      !this.saving() &&
      !this.listing().loading
    );
  });

  protected reload(): void {
    this.updates.next(this.updates.value + 1);
  }

  protected changeKind(value: string): void {
    this.kind.set(value === 'file' ? 'file' : 'folder');
  }

  protected changeName(value: string): void {
    this.name.set(value);
    this.formError.set('');
  }

  protected requestRename(entry: Entry, trigger: HTMLButtonElement): void {
    this.deletion.set(null);
    this.deleteTrigger = undefined;
    this.renameTrigger = trigger;
    this.renameDraft.set({ entry, name: entry.name, error: '' });
    afterNextRender(
      () => {
        const input = this.renameInput()?.nativeElement;
        input?.focus();
        input?.select();
      },
      { injector: this.injector },
    );
  }

  protected changeRenameName(name: string): void {
    const draft = this.renameDraft();
    if (draft && !this.saving()) this.renameDraft.set({ ...draft, name, error: '' });
  }

  protected cancelRename(): void {
    if (this.saving()) return;
    const trigger = this.renameTrigger;
    this.renameDraft.set(null);
    this.renameTrigger = undefined;
    afterNextRender(() => trigger?.focus(), { injector: this.injector });
  }

  protected requestDeletion(entry: Entry, trigger: HTMLButtonElement): void {
    this.renameDraft.set(null);
    this.renameTrigger = undefined;
    this.deleteTrigger = trigger;
    this.deletion.set(entry);
    afterNextRender(() => this.cancelButton()?.nativeElement.focus(), { injector: this.injector });
  }

  protected cancelDeletion(): void {
    if (this.saving()) return;
    this.deletion.set(null);
    this.deleteTrigger?.focus();
    this.deleteTrigger = undefined;
  }

  protected loadMore(page: FolderPage): void {
    if (!page.nextCursor || this.loadingPage() || this.listing().loading) return;
    this.loadingPage.set(true);
    this.pageError.set('');
    this.api
      .children(page.folder.id, page.nextCursor)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (nextPage) => {
          if (this.page() === page) {
            const nextIds = new Set(nextPage.items.map((entry) => entry.id));
            const previousItems = page.items.filter((entry) => !nextIds.has(entry.id));
            this.page.set({ ...nextPage, items: [...previousItems, ...nextPage.items] });
          }
          this.loadingPage.set(false);
        },
        error: (error: unknown) => {
          if (this.page() === page)
            this.pageError.set(errorMessage(error, 'Could not load more entries.'));
          this.loadingPage.set(false);
        },
      });
  }

  protected create(event: SubmitEvent): void {
    event.preventDefault();
    const folderId = this.folderId();
    const name = this.name();
    if (!this.canCreate()) return;

    this.saving.set(true);
    this.formError.set('');
    this.api
      .create(folderId, { name, kind: this.kind() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          if (folderId === this.folderId() && this.name() === name) this.name.set('');
          this.saving.set(false);
          this.reload();
        },
        error: (error: unknown) => {
          if (folderId === this.folderId() && this.name() === name)
            this.formError.set(errorMessage(error, 'Could not create the entry.'));
          this.saving.set(false);
        },
      });
  }

  protected rename(event: SubmitEvent): void {
    event.preventDefault();
    const draft = this.renameDraft();
    if (!draft || !this.canRename()) return;

    const pending = { ...draft, error: '' };
    this.renameDraft.set(pending);
    this.saving.set(true);
    this.api
      .rename(draft.entry.id, { name: draft.name })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.saving.set(false);
          if (this.renameDraft() === pending) this.cancelRename();
          this.reload();
        },
        error: (error: unknown) => {
          if (this.renameDraft() === pending) {
            this.renameDraft.set({
              ...pending,
              error: errorMessage(error, 'Could not rename the entry.'),
            });
          }
          this.saving.set(false);
        },
      });
  }

  protected delete(entry: Entry): void {
    if (this.saving() || this.listing().loading) return;
    const folderId = this.folderId();
    this.saving.set(true);
    this.formError.set('');
    this.api
      .delete(entry.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.deletion.set(null);
          this.deleteTrigger = undefined;
          this.saving.set(false);
          this.reload();
        },
        error: (error: unknown) => {
          if (folderId === this.folderId()) {
            this.deletion.set(null);
            this.formError.set(errorMessage(error, 'Could not delete the entry.'));
          }
          this.saving.set(false);
        },
      });
  }
}
