import { bootstrapApplication } from '@angular/platform-browser';
import { App, appConfig } from '@file-explorer/web/shell';

bootstrapApplication(App, appConfig).catch(console.error);
