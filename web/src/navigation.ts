import { Lang, tr } from './i18n';

const mainPages = ['dashboard', 'publishing', 'startup', 'integrations', 'templates', 'audit', 'account'] as const;
export type MainPage = (typeof mainPages)[number];

export const serverTabLabels = {
  console: 'console',
  files: 'files',
  backups: 'backups',
  schedules: 'schedules',
  publishing: 'publishing',
  members: 'subusers',
  settings: 'settings',
} as const;
export type ServerTab = keyof typeof serverTabLabels;

export type IntegrationTab = 'api' | 'notifications';

export const publishingTabs = ['games', 'panel', 'api'] as const;
export type PublishingTab = (typeof publishingTabs)[number];

export function publishingTabLabel(tab: PublishingTab, lang: Lang) {
  return {
    games: tr(lang, 'ゲームサーバー', 'Game servers'),
    panel: tr(lang, '管理パネル', 'Management panel'),
    api: tr(lang, '外部API', 'External API'),
  }[tab];
}

export function integrationTabLabel(tab: IntegrationTab, lang: Lang) {
  return tab === 'api'
    ? tr(lang, 'API キー・トークン管理', 'API Keys & Tokens')
    : tr(lang, 'Discord・Webhook 通知', 'Discord & Webhooks');
}

export type Navigation =
  | { page: Exclude<MainPage, 'integrations' | 'publishing'> }
  | { page: 'integrations'; tab: IntegrationTab }
  | { page: 'publishing'; tab: PublishingTab }
  | { page: 'server-detail'; serverId: string; tab: ServerTab };

export function mainNavigation(page: MainPage): Navigation {
  if (page === 'integrations') return { page, tab: 'api' };
  if (page === 'publishing') return { page, tab: 'games' };
  return { page };
}

export function readNavigation(): Navigation {
  const [page, entity, tab] = window.location.hash.startsWith('#/')
    ? window.location.hash.slice(2).split('/')
    : [];
  if (page === 'servers' && entity && /^[\w-]+$/.test(entity)) {
    return {
      page: 'server-detail',
      serverId: entity,
      tab: Object.hasOwn(serverTabLabels, tab) ? tab as ServerTab : 'console',
    };
  }
  if (page === 'integrations') {
    return { page, tab: entity === 'notifications' ? 'notifications' : 'api' };
  }
  if (page === 'publishing') {
    return { page, tab: publishingTabs.find((candidate) => candidate === entity) ?? 'games' };
  }
  if (page === 'users') return { page: 'account' };
  return mainNavigation(mainPages.find((candidate) => candidate === page) ?? 'dashboard');
}

export function navigationHref(navigation: Navigation) {
  switch (navigation.page) {
    case 'dashboard':
      return '#/servers';
    case 'server-detail':
      return `#/servers/${encodeURIComponent(navigation.serverId)}/${navigation.tab}`;
    case 'integrations':
      return `#/integrations/${navigation.tab}`;
    case 'publishing':
      return `#/publishing/${navigation.tab}`;
    default:
      return `#/${navigation.page}`;
  }
}
