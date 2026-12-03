import { DoBootstrap, Injector, NgModule } from '@angular/core';
import { InputDebouncerApplicationNodeComponent } from './components/input-debouncer-application-node/input-debouncer-application-node.component';
import { InputDebouncerSidebarComponent } from './components/input-debouncer-sidebar/input-debouncer-sidebar.component';

import { UIAngularComponentsModule } from '@universal-robots/ui-angular-components';
import { BrowserModule } from '@angular/platform-browser';
import { createCustomElement } from '@angular/elements';
import { HttpBackend, HttpClientModule } from '@angular/common/http';
import { TranslateLoader, TranslateModule } from '@ngx-translate/core';
import {MultiTranslateHttpLoader} from 'ngx-translate-multi-http-loader';
import { PATH } from '../generated/contribution-constants';
import {BrowserAnimationsModule} from "@angular/platform-browser/animations";

export const httpLoaderFactory = (http: HttpBackend) =>
    new MultiTranslateHttpLoader(http, [
      { prefix: PATH + '/assets/i18n/', suffix: '.json' },
      { prefix: './ui/assets/i18n/', suffix: '.json' },
    ]);

@NgModule({

  declarations: [
      InputDebouncerApplicationNodeComponent,
      InputDebouncerSidebarComponent
],
    imports: [
      BrowserModule,
      BrowserAnimationsModule,
      UIAngularComponentsModule,
      HttpClientModule,
      TranslateModule.forRoot({
        loader: { provide: TranslateLoader, useFactory: httpLoaderFactory, deps: [HttpBackend] },
        useDefaultLang: false,
      })
    ],
    providers: [],
})

export class AppModule implements DoBootstrap {
  constructor(private injector: Injector) {
  }

  ngDoBootstrap() {
    const inputdebouncerapplicationnodeComponent = createCustomElement(InputDebouncerApplicationNodeComponent, {injector: this.injector});
    customElements.define('com-universal-robots-input-debouncer-input-debouncer-application-node', inputdebouncerapplicationnodeComponent);
    const inputdebouncersidebarComponent = createCustomElement(InputDebouncerSidebarComponent, {injector: this.injector});
    customElements.define('com-universal-robots-input-debouncer-input-debouncer-sidebar', inputdebouncersidebarComponent);
  }

  // This function is never called, because we don't want to actually use the workers, just tell webpack about them
  registerWorkersWithWebPack() {
    new Worker(new URL('./components/input-debouncer-application-node/input-debouncer-application-node.behavior.worker.ts'
        /* webpackChunkName: "input-debouncer-application-node.worker" */, import.meta.url), {
      name: 'input-debouncer-application-node',
      type: 'module'
    });new Worker(new URL('./components/input-debouncer-sidebar/input-debouncer-sidebar.behavior.worker.ts'
        /* webpackChunkName: "input-debouncer-sidebar.worker" */, import.meta.url), {
      name: 'input-debouncer-sidebar',
      type: 'module'
    });
  }
}
