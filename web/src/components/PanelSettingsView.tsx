import { Stack, Tabs, Text } from '@mantine/core';
import { KeyRound, Monitor, Plug, Power } from 'lucide-react';
import { dict, type Lang } from '../i18n';
import { panelSettingsLabel, panelSettingsTabs, type PanelSettingsTab } from '../navigation';
import type { ProxlaneOverview } from '../types';
import { ExternalAPIKeysView } from './AdminViews';
import { ProxlaneSettingsView } from './DashboardAndWizard';
import { ControlPlanePublishingView } from './PublishingView';
import { StartupAdminView } from './StartupAdminView';

const tabIcons = { startup: Power, publishing: Monitor, api: KeyRound, proxlane: Plug };

export function PanelSettingsView({ lang, tab, onTabChange, proxlane, onRefresh, notify }: {
  lang: Lang;
  tab: PanelSettingsTab;
  onTabChange: (tab: PanelSettingsTab) => void;
  proxlane: ProxlaneOverview | null;
  onRefresh: () => Promise<void>;
  notify: (message: string, isError?: boolean) => void;
}) {
  return (
    <Stack gap="md">
      <Text component="h1" size="lg" fw={700} m={0}>{dict[lang].panelSettings}</Text>
      <Tabs variant="pills" value={tab} onChange={(value) => value && onTabChange(value as PanelSettingsTab)} keepMounted={false}>
        <Tabs.List className="settings-tabs" aria-label={dict[lang].panelSettings}>
          {panelSettingsTabs.map((value) => {
            const Icon = tabIcons[value];
            return <Tabs.Tab key={value} value={value} leftSection={<Icon size={15} />}>{panelSettingsLabel(value, lang)}</Tabs.Tab>;
          })}
        </Tabs.List>
        <Tabs.Panel value="startup" pt="md">
          <StartupAdminView lang={lang} notify={notify} />
        </Tabs.Panel>
        <Tabs.Panel value="publishing" pt="md">
          <ControlPlanePublishingView lang={lang} surface="panel" proxlane={proxlane} onRefresh={onRefresh} notify={notify} />
        </Tabs.Panel>
        <Tabs.Panel value="api" pt="md">
          <Stack gap="md">
            <ControlPlanePublishingView lang={lang} surface="api" proxlane={proxlane} onRefresh={onRefresh} notify={notify} />
            <ExternalAPIKeysView lang={lang} notify={notify} />
          </Stack>
        </Tabs.Panel>
        <Tabs.Panel value="proxlane" pt="md">
          <ProxlaneSettingsView lang={lang} proxlane={proxlane} onRefresh={onRefresh} notify={notify} />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
