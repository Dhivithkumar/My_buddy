import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { AppStatus, CampaignRecord } from '../shared/schemas';
import { AppShell, type AppRoute } from './components/AppShell';
import { CampaignBuilderPage } from './routes/campaigns/CampaignBuilderPage';
import { CampaignsListPage } from './routes/campaigns/CampaignsListPage';
import { TemplatesPage } from './routes/campaigns/TemplatesPage';
import { PlaybooksPage } from './routes/catalog/PlaybooksPage';
import { ServicesPage } from './routes/catalog/ServicesPage';
import { ProfileSettingsPage } from './routes/settings/ProfileSettingsPage';
import { SystemDiagnosticsPage } from './routes/system/SystemDiagnosticsPage';

export default function App() {
  const queryClient = useQueryClient();
  const [route, setRoute] = useState<AppRoute>('catalog-services');
  const [editingCampaign, setEditingCampaign] = useState<CampaignRecord | null>(null);
  const [liveStatus, setLiveStatus] = useState<AppStatus | null>(null);

  const statusQuery = useQuery({
    queryKey: ['app-status'],
    queryFn: () => window.buddy.app.getStatus(),
    refetchInterval: 3000,
  });

  useEffect(() => {
    const unsubscribe = window.buddy.events.onStatusUpdate((nextStatus) => {
      setLiveStatus(nextStatus);
      queryClient.setQueryData(['app-status'], nextStatus);
      void queryClient.invalidateQueries({ queryKey: ['recent-jobs'] });
    });
    return unsubscribe;
  }, [queryClient]);

  const navigate = (nextRoute: AppRoute) => {
    if (nextRoute === 'campaigns-builder' && route !== 'campaigns-builder') {
      setEditingCampaign(null);
    }
    setRoute(nextRoute);
  };

  const status = liveStatus ?? statusQuery.data;

  return (
    <AppShell activeRoute={route} onNavigate={navigate} status={status}>
      {route === 'catalog-services' && <ServicesPage />}
      {route === 'catalog-playbooks' && <PlaybooksPage />}
      {route === 'campaigns-list' && (
        <CampaignsListPage
          onNewCampaign={() => {
            setEditingCampaign(null);
            setRoute('campaigns-builder');
          }}
          onEditCampaign={(campaign) => {
            setEditingCampaign(campaign);
            setRoute('campaigns-builder');
          }}
          onOpenTemplates={() => setRoute('campaigns-templates')}
        />
      )}
      {route === 'campaigns-builder' && (
        <CampaignBuilderPage
          editingCampaign={editingCampaign}
          onSaved={() => {
            setEditingCampaign(null);
            setRoute('campaigns-list');
          }}
          onCancel={() => {
            setEditingCampaign(null);
            setRoute('campaigns-list');
          }}
          onGoToServices={() => setRoute('catalog-services')}
        />
      )}
      {route === 'campaigns-templates' && (
        <TemplatesPage onCampaignCreated={() => setRoute('campaigns-list')} />
      )}
      {route === 'settings-profile' && <ProfileSettingsPage />}
      {route === 'system-diagnostics' && <SystemDiagnosticsPage />}
    </AppShell>
  );
}
