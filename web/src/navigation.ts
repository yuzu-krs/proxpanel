import { Lang, tr } from './i18n';

const mainPages = ['dashboard', 'startup', 'integrations', 'templates', 'audit', 'account'] as const;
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

export type IntegrationTab = 'api' | 'notifications';
export type AccountTab = 'settings' | 'users';

export function integrationTabLabel(tab: IntegrationTab, lang: Lang) {
  return tab === 'api'
    ? tr(lang, 'API キー・トークン管理', 'API Keys & Tokens')
    : tr(lang, 'Discord・Webhook 通知', 'Discord & Webhooks');
}

export type Navigation =
  | { page: Exclude<MainPage, 'integrations' | 'account'> }
  | { page: 'integrations'; tab: IntegrationTab }
  | { page: 'account'; tab: AccountTab }
  | { page: 'server-detail'; serverId: string; tab: ServerTab };

export function mainNavigation(page: MainPage): Navigation {
  if (page === 'integrations') return { page, tab: 'api' };
  if (page === 'account') return { page, tab: 'settings' };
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
  if (page === 'account' || page === 'users') {
    return { page: 'account', tab: page === 'users' || entity === 'users' ? 'users' : 'settings' };
  }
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
    case 'account':
      return navigation.tab === 'users' ? '#/account/users' : '#/account';
    default:
      return `#/${navigation.page}`;
  }
}
