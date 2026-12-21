import type { UserSummaryDTO } from '@hifuu/shared';
import { M3eLinearProgressIndicator } from '@m3e/react/progress-indicator';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Suspense, use, useEffect, useRef, useState } from 'react';
import { ConnectionNotice } from './components/ConnectionNotice.js';
import { PendingOperations } from './components/PendingOperations.js';
import { AppShell } from './components/AppShell.js';
import { formats, t } from './i18n/index.js';
import { subscribeToFeed } from './lib/live-feed.js';
import { resetNavigation, useNavigation } from './lib/use-navigation.js';
import { api, ApiError } from './lib/api.js';
import { PageBoundary } from './components/PageBoundary.js';
import { ExpressiveButton, M3Loading } from './components/m3/ExpressivePrimitives.js';
import { meKey } from './lib/queries.js';
import { usePrepareSession } from './lib/prepare-session.js';
import { PlayerSessionContext, useActiveSession, type PlayerSession } from './lib/player-session.js';
import { showSnackbar } from './lib/snackbar.js';
import { preparePaperGrain } from './prints/stock.js';
import { LoginPage, useInvitation } from './pages/LoginPage.js';

import { HomePage } from './pages/HomePage.js';
import { MarketPage } from './pages/MarketPage.js';
import { CollectionPage } from './pages/CollectionPage.js';
import { RankPage } from './pages/RankPage.js';
import { GiftPage } from './pages/GiftPage.js';

// Only pages that cannot display anything until their first read need
// this barrier. Query failures render the page's normal retry controls.
function FirstRead({ ready }: { ready: Promise<void> }) {
  use(ready);
  return null;
}

const sessionQuery = {
  queryKey: meKey,
  meta: { showRefreshError: true },
  queryFn: api.syncSession,
} as const;

export function App() {
  const qc = useQueryClient();
  const signingOut = useRef<PlayerSession | null>(null);
  const invitation = useInvitation();
  const meQuery = useQuery({
    ...sessionQuery,
    refetchOnReconnect: 'always',
    refetchOnWindowFocus: 'always',
  });
  const playerId = meQuery.data?.user?.uin;
  const { session, accountChanged } = useActiveSession(playerId);
  const { preparing, enterEarly, percent } = usePrepareSession(session, meQuery.data?.user?.catalogRevision);
  // Replace the existing subtitle briefly without moving the wrapper or controls.
  const [homeNotice, setHomeNotice] = useState<{ uin: string; text: string } | null>(null);
  useEffect(() => {
    if (!homeNotice || preparing) return;
    const timeout = window.setTimeout(() => setHomeNotice(null), 5000);
    return () => window.clearTimeout(timeout);
  }, [homeNotice, preparing]);

  useEffect(() => {
    if (session) {
      return subscribeToFeed(session, async () => {
        const current = await qc.fetchQuery({ ...sessionQuery, staleTime: 0 });
        return current.user?.uin === session.uin;
      });
    }
    return;
  }, [session, qc]);

  useEffect(() => (session ? preparePaperGrain() : undefined), [session]);

  // Keep the static entry status until there is something actionable.
  if (meQuery.isLoading || preparing) {
    if (!enterEarly) return null;
    const status = percent === undefined ? t('app.loading', { name: t('brand.name') }) : t('collection.loading');
    return (
      <main className="app-connection-screen ui-arrive flex flex-col items-center gap-4 text-center">
        <M3eLinearProgressIndicator
          mode={percent === undefined ? 'indeterminate' : 'determinate'}
          max={100}
          value={percent ?? 0}
          aria-label={status}
          className="w-full max-w-48"
        />
        <h1 className="m3-title-medium flex flex-wrap items-baseline justify-center gap-x-2">
          {status}
          {percent !== undefined && (
            <span aria-hidden="true" className="min-w-[4ch] text-start tabular-nums">
              {formats.percent(percent / 100)}
            </span>
          )}
        </h1>
        <ExpressiveButton variant="tonal" onClick={enterEarly}>
          {t('app.enterEarly')}
        </ExpressiveButton>
      </main>
    );
  }

  // Keep an existing sign-in form and its draft when a background check fails.
  if (meQuery.data === undefined && meQuery.isError) {
    return (
      <main className="app-connection-screen ui-arrive flex flex-col items-center justify-center gap-3 text-center">
        <h1 className="m3-title-large">{t('app.connectionFailed')}</h1>
        <p>{meQuery.error instanceof ApiError ? meQuery.error.message : t('common.tryLater')}</p>
        <ExpressiveButton variant="tonal" onClick={() => void meQuery.refetch()}>
          {t('app.retryConnection')}
        </ExpressiveButton>
      </main>
    );
  }

  if (!session || !meQuery.data?.user) {
    return (
      <LoginPage
        invitation={invitation}
        passcodeRequired={meQuery.data?.user === null && meQuery.data.passcodeRequired}
        onPasscodeChange={() => void meQuery.refetch()}
        onLoggedIn={(loggedInUser, greeting) => {
          setHomeNotice({ uin: loggedInUser.uin, text: greeting });
          void qc.cancelQueries({ queryKey: meKey });
          qc.setQueryData(meKey, { user: loggedInUser });
          accountChanged();
          resetNavigation();
        }}
      />
    );
  }

  const user = meQuery.data.user;
  const handleLogout = async () => {
    if (signingOut.current === session || !session.isCurrent()) return;
    signingOut.current = session;
    try {
      const signedOut = await api.logout(session);
      if (!session.isCurrent()) return;
      await qc.cancelQueries({ queryKey: meKey });
      if (!session.isCurrent()) return;
      resetNavigation();
      qc.setQueryData(meKey, signedOut);
      accountChanged();
    } catch {
      if (!session.isCurrent()) return;
      showSnackbar(t('app.logoutUnconfirmed'));
      void qc.invalidateQueries({ queryKey: meKey });
    } finally {
      if (signingOut.current === session) signingOut.current = null;
    }
  };

  return (
    <PlayerSessionContext key={user.uin} value={session}>
      <PlayerPages
        user={user}
        meUpdatedAt={meQuery.dataUpdatedAt}
        meRefreshFailed={meQuery.isError}
        greeting={homeNotice?.uin === user.uin ? homeNotice.text : null}
        handleLogout={handleLogout}
      />
    </PlayerSessionContext>
  );
}

interface PlayerPagesProps {
  user: UserSummaryDTO;
  meUpdatedAt: number;
  meRefreshFailed: boolean;
  greeting: string | null;
  handleLogout: () => Promise<void>;
}

function PlayerPages({ user, meUpdatedAt, meRefreshFailed, greeting, handleLogout }: PlayerPagesProps) {
  const navigation = useNavigation();
  const { displayed, changingTab } = navigation;
  return (
    <AppShell navigation={navigation} greeting={greeting} handleLogout={handleLogout}>
      <main className="app-content flex flex-1 flex-col" aria-busy={changingTab} inert={changingTab}>
        <ConnectionNotice />
        <PendingOperations />
        {/* Keep the last frame while a cold panel waits for data. */}
        <Suspense fallback={<M3Loading label={t('app.loadingScreen')} />}>
          {displayed.visited.map((id) => (
            <Activity key={id} mode={displayed.tab === id ? 'visible' : 'hidden'}>
              <section className="app-tab-panel" data-active={displayed.tab === id}>
                <PageBoundary>
                  {id === 'home' && (
                    <HomePage user={user} meUpdatedAt={meUpdatedAt} meRefreshFailed={meRefreshFailed} />
                  )}
                  {id === 'market' && <MarketPage />}
                  {id === 'collection' && <CollectionPage user={user} />}
                  {id === 'rank' && <RankPage />}
                  {id === 'gift' && <GiftPage />}
                </PageBoundary>
              </section>
            </Activity>
          ))}
          {displayed.ready && <FirstRead ready={displayed.ready} />}
        </Suspense>
      </main>
    </AppShell>
  );
}
