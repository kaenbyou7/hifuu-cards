import { Component, type ReactNode } from 'react';
import { t } from '../i18n/index.js';
import { ExpressiveButton } from './m3/ExpressivePrimitives.js';

// Recovery is local to one panel. Keep other tabs and pending operations alive.
export class PageBoundary extends Component<{ children: ReactNode }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (this.state.failed) {
      return (
        <div className="flex flex-col items-center gap-3 px-4 py-12 text-center">
          <div role="alert">
            <h2 className="m3-title-large">{t('app.pageFailed')}</h2>
            <p className="m3-body-medium mt-2">{t('app.pageRecovery')}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <ExpressiveButton onClick={() => this.setState({ failed: false })}>{t('app.retryPage')}</ExpressiveButton>
            <ExpressiveButton variant="outlined" onClick={() => window.location.reload()}>
              {t('app.reloadSite')}
            </ExpressiveButton>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
