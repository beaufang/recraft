import { useLayoutEffect, useState } from 'preact/hooks';
import type { SavedScope } from '../core';
import type { BrowseFilter, NavigationRequest, SessionOptions, WorkspaceProps, WorkspaceTab } from './host';
import { InsightsView } from './components/InsightsView';
import { BrowseView } from './components/BrowseView';
import { HubView } from './components/HubView';
import { IdentityPanel } from './components/IdentityPanel';
import { DraftTriageView } from './components/DraftTriageView';
import { RewriteQueueView } from './components/RewriteQueueView';
import { ReviewSessionView } from './components/ReviewSessionView';
import { SmoothReschedulePanel } from './components/SmoothReschedulePanel';
import { SavedScopeEditor } from './components/SavedScopeEditor';

export interface AppProps extends WorkspaceProps {
  navigationRequest?: NavigationRequest;
}

type Panel = { kind: 'scope'; scope?: SavedScope } | { kind: 'reschedule' } | { kind: 'identity' };
const globalSession: SessionOptions = { scope: { kind: 'all' }, label: '全局混合', budget: { kind: 'unlimited' } };

export function App(props: AppProps) {
  const [tab, setTab] = useState<WorkspaceTab>('hub');
  const [session, setSession] = useState(globalSession);
  const [filter, setFilter] = useState<BrowseFilter>();
  const [panel, setPanel] = useState<Panel>();
  const close = () => setPanel(undefined);
  function navigate(next: WorkspaceTab, initialFilter?: BrowseFilter) {
    setFilter(initialFilter);
    close();
    setTab(next);
  }
  const { navigationRequest, settings, host } = props;
  useLayoutEffect(() => {
    if (!navigationRequest) return;
    if (navigationRequest.tab === 'review') {
      if (tab === 'review') return;
      setSession(globalSession);
    }
    navigate(navigationRequest.tab);
    if (navigationRequest.panel) setPanel({ kind: navigationRequest.panel });
  }, [navigationRequest]);

  async function save(scope: SavedScope) {
    const scopes = settings.savedScopes;
    const saved = await host.updateSettings({ savedScopes: panel?.kind === 'scope' && panel.scope
      ? scopes.map(item => item.id === scope.id ? scope : item) : [...scopes, scope] });
    if (saved) close();
  }

  return <div class="recraft-root">
    {tab === 'review'
      ? <ReviewSessionView {...props} options={session} home={() => navigate('hub')} />
      : tab === 'browse' ? <BrowseView {...props} initialFilter={filter} home={() => navigate('hub')} navigate={navigate} />
      : <HubView {...props} tab={tab} navigate={navigate}
        start={options => { setSession(options); navigate('review'); }}
        editScope={scope => setPanel({ kind: 'scope', scope })} reschedule={() => setPanel({ kind: 'reschedule' })}
        identity={() => setPanel({ kind: 'identity' })}>
        {tab === 'insights' ? <InsightsView {...props} />
          : tab === 'drafts' ? <DraftTriageView {...props} />
          : tab === 'rewrite' ? <RewriteQueueView {...props} />
          : panel?.kind === 'scope' ? <SavedScopeEditor scope={panel.scope} save={save} close={close} />
          : panel?.kind === 'reschedule' ? <SmoothReschedulePanel {...props} close={close} />
          : panel?.kind === 'identity' ? <IdentityPanel {...props} close={close} /> : null}
      </HubView>}
  </div>;
}
