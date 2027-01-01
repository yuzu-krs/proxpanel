import { Lang, tr } from './i18n';

const mainPages = ['dashboard', 'panel-settings', 'notifications', 'templates', 'audit', 'account'] as const;
export type MainPage = (typeof mainPages)[number];

export const serverTabLabels = {
  console: 'console',
  files: 'files',
  backups: 'backups',
  schedules: 'schedules',
  members: 'subusers',
  settings: 'settings',
} as const;
export type ServerTab = keyof typeof serverTabLabels;

export const serverSettingsSections = ['general', 'startup', 'network'] as const;
export type ServerSettingsSection = (typeof serverSettingsSections)[number];

export function serverSettingsLabel(section: ServerSettingsSection, lang: Lang) {
  return {
    general: tr(lang, '基本設定', 'General'),
    startup: tr(lang, '起動・復旧', 'Startup & recovery'),
    network: tr(lang, '接続・公開', 'Connections'),
  }[section];
}

export const panelSettingsTabs = ['startup', 'publishing', 'api', 'proxlane'] as const;
export type PanelSettingsTab = (typeof panelSettingsTabs)[number];

export function panelSettingsLabel(tab: PanelSettingsTab, lang: Lang) {
  return {
    startup: tr(lang, '自動起動', 'Auto-start'),
    publishing: tr(lang, '管理パネルの公開', 'Panel access'),
    api: tr(lang, '外部API', 'External API'),
    proxlane: tr(lang, 'Proxlane 連携', 'Proxlane'),
  }[tab];
}

export type Navigation =
  | { page: Exclude<MainPage, 'panel-settings'> }
  | { page: 'panel-settings'; tab: PanelSettingsTab }
  | { page: 'server-detail'; serverId: string; tab: ServerTab; settingsSection?: ServerSettingsSection };

export function mainNavigation(page: MainPage): Navigation {
  if (page === 'panel-settings') return { page, tab: 'startup' };
  return { page };
}

export function readNavigation(): Navigation {
  const [page, entity, tab, section] = window.location.hash.startsWith('#/')
    ? window.location.hash.slice(2).split('/')
    : [];
  if (page === 'servers' && entity && /^[\w-]+$/.test(entity)) {
    if (tab === 'publishing') return { page: 'server-detail', serverId: entity, tab: 'settings', settingsSection: 'network' };
    return {
      page: 'server-detail',
      serverId: entity,
      tab: Object.hasOwn(serverTabLabels, tab) ? tab as ServerTab : 'console',
      settingsSection: tab === 'settings' ? serverSettingsSections.find((candidate) => candidate === section) : undefined,
    };
  }
  if (page === 'panel-settings') {
    return { page, tab: panelSettingsTabs.find((candidate) => candidate === entity) ?? 'startup' };
  }
  if (page === 'startup') return { page: 'panel-settings', tab: 'startup' };
  if (page === 'integrations') {
    return entity === 'notifications' ? { page: 'notifications' } : { page: 'panel-settings', tab: 'api' };
  }
  if (page === 'publishing') {
    if (entity === 'panel') return { page: 'panel-settings', tab: 'publishing' };
    if (entity === 'api') return { page: 'panel-settings', tab: 'api' };
    return { page: 'dashboard' };
  }
  if (page === 'users') return { page: 'account' };
  return mainNavigation(mainPages.find((candidate) => candidate === page) ?? 'dashboard');
}

export function navigationHref(navigation: Navigation) {
  switch (navigation.page) {
    case 'dashboard':
      return '#/servers';
    case 'server-detail': {
      const section = navigation.tab === 'settings' && navigation.settingsSection;
      const suffix = section && section !== 'general' ? '/' + section : '';
      return '#/servers/' + encodeURIComponent(navigation.serverId) + '/' + navigation.tab + suffix;
    }
    case 'panel-settings':
      return '#/panel-settings/' + navigation.tab;
    default:
      return '#/' + navigation.page;
  }
}
