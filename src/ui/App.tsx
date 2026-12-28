import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { projectScope, type SavedScope } from '../core';
import type { BrowseFilter, NavigationRequest, SessionOptions, TopicAddTarget, WorkspaceProps, WorkspaceTab } from './host';
import { InsightsView } from './components/InsightsView';
import { BrowseView, type BrowseMemory } from './components/BrowseView';
import { HubView } from './components/HubView';
import { IdentityPanel } from './components/IdentityPanel';
import { DraftTriageView } from './components/DraftTriageView';
import { RewriteQueueView } from './components/RewriteQueueView';
import { ReviewSessionView } from './components/ReviewSessionView';
import { SmoothReschedulePanel } from './components/SmoothReschedulePanel';
import { SavedScopeEditor } from './components/SavedScopeEditor';
import { TopicAddCardsPanel } from './components/TopicAddCardsPanel';

export interface AppProps extends WorkspaceProps {
  navigationRequest?: NavigationRequest;
}

type Panel =
  | { kind: 'scope'; scope?: SavedScope }
  | { kind: 'reschedule' }
  | { kind: 'identity' }
  | { kind: 'add-cards'; target: TopicAddTarget };
const globalSession: SessionOptions = { scope: { kind: 'all' }, label: '全局混合', budget: { kind: 'unlimited' } };

export function App(props: AppProps) {
  const [tab, setTab] = useState<WorkspaceTab>('hub');
  const [session, setSession] = useState(globalSession);
  const browser = useRef<BrowseMemory>({});
  const [visit, setVisit] = useState(0);
  const [panel, setPanel] = useState<Panel>();
  const close = () => setPanel(undefined);
  function navigate(next: WorkspaceTab, initialFilter?: BrowseFilter) {
    if (initialFilter) {
      browser.current = { ...initialFilter, filtering: false };
      setVisit(value => value + 1);
    }
    close();
    setTab(next);
  }
  const { navigationRequest, settings, host } = props;
  useLayoutEffect(() => {
    if (!navigationRequest) return;
    const { project, cardPath } = navigationRequest;
    if (cardPath && navigationRequest.tab === 'browse') {
      navigate('browse', { path: cardPath, single: true });
      return;
    }
    if (project && navigationRequest.tab === 'browse') {
      navigate('browse', { topic: 'project:' + project });
      return;
    }
    if (navigationRequest.tab === 'review') {
      if (tab === 'review' && !project) return;
      setVisit(value => value + 1);
      setSession(project ? { ...globalSession, scope: projectScope(project, settings.savedScopes), label: project } : globalSession);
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
      ? <ReviewSessionView key={visit} {...props} options={session} home={() => navigate(session.selection ? 'browse' : 'hub')} />
      : tab === 'browse' ? <BrowseView key={visit} {...props} memory={browser.current}
        start={options => { setSession(options); navigate('review'); }} home={() => navigate('hub')} navigate={navigate} />
      : <HubView {...props} tab={tab} navigate={navigate}
        start={options => { setSession(options); navigate('review'); }}
        editScope={scope => setPanel({ kind: 'scope', scope })}
        addCards={target => setPanel({ kind: 'add-cards', target })}
        reschedule={() => setPanel({ kind: 'reschedule' })}
        identity={() => setPanel({ kind: 'identity' })}>
        {tab === 'insights' ? <InsightsView {...props} />
          : tab === 'drafts' ? <DraftTriageView {...props} />
          : tab === 'rewrite' ? <RewriteQueueView {...props} />
          : panel?.kind === 'scope' ? <SavedScopeEditor scope={panel.scope} save={save} close={close} />
          : panel?.kind === 'add-cards' ? <TopicAddCardsPanel {...props} target={panel.target} close={close} />
          : panel?.kind === 'reschedule' ? <SmoothReschedulePanel {...props} close={close} />
          : panel?.kind === 'identity' ? <IdentityPanel {...props} close={close} /> : null}
      </HubView>}
  </div>;
}
