import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { AppStatus, LeadsQuickFilter } from '../shared/schemas';
import { AppShell, type AppRouteId } from './components/AppShell';
import { BusinessDetailPage } from './routes/businesses/BusinessDetailPage';
import { FindClientsPage } from './routes/find-clients/FindClientsPage';
import { HomePage } from './routes/home/HomePage';
import { LeadsPage } from './routes/leads/LeadsPage';
import { OutreachHubPage } from './routes/outreach/OutreachHubPage';
import { SettingsHubPage, type SettingsTabId } from './routes/settings/SettingsHubPage';

export default function App() {
  const queryClient = useQueryClient();
  const [route, setRoute] = useState<AppRouteId>('home');
  const [findClientsCampaignId, setFindClientsCampaignId] = useState<string | null>(null);
  const [findClientsMode, setFindClientsMode] = useState<'search' | 'monitor' | 'csv' | undefined>(
    undefined,
  );
  const [leadsQuickFilter, setLeadsQuickFilter] = useState<LeadsQuickFilter | null>(null);
  const [leadsCampaignFilter, setLeadsCampaignFilter] = useState<string | null>(null);
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>('business');
  const [liveStatus, setLiveStatus] = useState<AppStatus | null>(null);

  const statusQuery = useQuery({
    queryKey: ['app-status'],
    queryFn: () => window.buddy.app.getStatus(),
    refetchInterval: 3000,
  });

  const homeSummaryQuery = useQuery({
    queryKey: ['home-summary'],
    queryFn: () => window.buddy.home.getSummary(),
    refetchInterval: 4000,
  });

  useEffect(() => {
    const unsubscribeStatus = window.buddy.events.onStatusUpdate((nextStatus) => {
      setLiveStatus(nextStatus);
      queryClient.setQueryData(['app-status'], nextStatus);
      void queryClient.invalidateQueries({ queryKey: ['recent-jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['home-summary'] });
    });

    const unsubscribeDiscovery = window.buddy.events.onDiscoveryProgress((payload) => {
      void queryClient.invalidateQueries({
        queryKey: ['discovery-status', payload.campaignId],
      });
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
      void queryClient.invalidateQueries({ queryKey: ['businesses'] });
      void queryClient.invalidateQueries({ queryKey: ['merge-candidates'] });
      void queryClient.invalidateQueries({ queryKey: ['home-summary'] });
    });

    const unsubscribeResearch = window.buddy.events.onResearchProgress((payload) => {
      if (payload.businessId) {
        void queryClient.invalidateQueries({
          queryKey: ['business-research', payload.businessId],
        });
      }
      void queryClient.invalidateQueries({ queryKey: ['research-summaries'] });
      void queryClient.invalidateQueries({ queryKey: ['prospects'] });
      void queryClient.invalidateQueries({ queryKey: ['recent-jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['home-summary'] });
    });

    const unsubscribeScoring = window.buddy.events.onScoringProgress((payload) => {
      if (payload.businessId) {
        void queryClient.invalidateQueries({
          queryKey: ['business-intel', payload.businessId],
        });
      }
      void queryClient.invalidateQueries({ queryKey: ['prospects'] });
      void queryClient.invalidateQueries({ queryKey: ['recent-jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['home-summary'] });
    });

    const unsubscribeDrafts = window.buddy.events.onDraftProgress((payload) => {
      if (payload.businessId) {
        void queryClient.invalidateQueries({
          queryKey: ['business-drafts', payload.businessId],
        });
      }
      void queryClient.invalidateQueries({ queryKey: ['outbox'] });
      void queryClient.invalidateQueries({ queryKey: ['home-summary'] });
    });

    return () => {
      unsubscribeStatus();
      unsubscribeDiscovery();
      unsubscribeResearch();
      unsubscribeScoring();
      unsubscribeDrafts();
    };
  }, [queryClient]);

  const navigate = (nextRoute: AppRouteId) => {
    if (nextRoute === 'find-clients') {
      setFindClientsMode(undefined);
    }
    if (nextRoute === 'leads') {
      setLeadsQuickFilter(null);
      setLeadsCampaignFilter(null);
    }
    setRoute(nextRoute);
  };

  const status = liveStatus ?? statusQuery.data ?? null;
  const homeSummary = homeSummaryQuery.data;

  return (
    <AppShell
      activeRoute={route}
      onNavigate={navigate}
      appStatus={status}
      followUpsDueCount={homeSummary?.followUpsDueCount ?? 0}
      pendingDraftsCount={homeSummary?.pendingDraftsCount ?? 0}
      activeJobsCount={homeSummary?.activeJobsCount ?? 0}
    >
      {route === 'home' && (
        <HomePage
          onFindClients={(campaignId) => {
            setFindClientsCampaignId(campaignId ?? null);
            setFindClientsMode(campaignId ? 'monitor' : 'search');
            setRoute('find-clients');
          }}
          onViewLeads={(quickFilter) => {
            setLeadsQuickFilter(quickFilter ?? null);
            setLeadsCampaignFilter(null);
            setRoute('leads');
          }}
          onOpenLead={(id) => {
            setSelectedLeadId(id);
            setRoute('lead-detail');
          }}
          onOpenOutreach={() => setRoute('outreach')}
          onOpenSettings={(tab) => {
            setSettingsTab(tab ?? 'business');
            setRoute('settings');
          }}
        />
      )}

      {route === 'find-clients' && (
        <FindClientsPage
          initialCampaignId={findClientsCampaignId}
          initialMode={findClientsMode}
          onViewLeadsForCampaign={(cid) => {
            setLeadsCampaignFilter(cid ?? null);
            setLeadsQuickFilter(null);
            setRoute('leads');
          }}
        />
      )}

      {route === 'leads' && (
        <LeadsPage
          initialQuickFilter={leadsQuickFilter}
          initialCampaignId={leadsCampaignFilter}
          onSelectLead={(id) => {
            setSelectedLeadId(id);
            setRoute('lead-detail');
          }}
          onOpenCsvImport={() => {
            setFindClientsMode('csv');
            setRoute('find-clients');
          }}
        />
      )}

      {route === 'lead-detail' && selectedLeadId && (
        <BusinessDetailPage
          businessId={selectedLeadId}
          onBack={() => setRoute('leads')}
          onSelectBusiness={(id) => setSelectedLeadId(id)}
        />
      )}

      {route === 'outreach' && (
        <OutreachHubPage
          onOpenGmailSettings={() => {
            setSettingsTab('gmail');
            setRoute('settings');
          }}
          onOpenSendingRules={() => {
            setSettingsTab('rules');
            setRoute('settings');
          }}
        />
      )}

      {route === 'settings' && <SettingsHubPage initialTab={settingsTab} appStatus={status} />}
    </AppShell>
  );
}
