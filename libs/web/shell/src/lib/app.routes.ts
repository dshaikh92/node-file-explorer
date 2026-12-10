import type { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'folders/root' },
  {
    path: 'folders/:id',
    loadComponent: () =>
      import('@file-explorer/web/features/explorer').then((feature) => feature.Explorer),
  },
  { path: '**', redirectTo: 'folders/root' },
];
