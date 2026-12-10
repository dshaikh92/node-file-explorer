import { Component } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-root',
  imports: [RouterLink, RouterOutlet],
  template: `
    <header class="app-header">
      <div class="shell">
        <a class="brand" routerLink="/folders/root">
          <span class="brand-icon"
            ><span class="icon icon-folder-closed" aria-hidden="true"></span
          ></span>
          <span>File Explorer</span>
        </a>
      </div>
    </header>
    <main class="shell"><router-outlet /></main>
  `,
})
export class App {}
