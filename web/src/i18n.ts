export type Lang = 'ja' | 'en';

export function tr(lang: Lang, ja: string, en: string): string {
  return lang === 'ja' ? ja : en;
}

export const dict = {
  ja: {
    dashboard: 'サーバー一覧',
    startup: '起動設定',
    publishing: '公開設定',
    autoStartServer: 'Proxpanel 起動時にこのサーバーを自動起動',
    users: 'ユーザー管理',
    integrations: 'API・通知連携',
    templates: 'ゲームテンプレート',
    auditLogs: '操作監査ログ',
    account: 'アカウント',
    accountSettings: '自分の設定',
    logout: 'ログアウト',
    newServer: '新規サーバー作成',
    plan: '契約プラン',
    tunnelUsage: 'トンネル使用数',
    availableSlots: '空き枠',
    reservedSlots: '予約固定枠',
    bandwidth: '月間転送量',
    publicAddress: '公開アドレス',
    externalPublish: '外部公開',
    copy: 'コピー',
    copied: 'コピーしました',
    start: '起動',
    stop: '停止',
    restart: '再起動',
    kill: '強制終了',
    console: 'コンソール',
    files: 'ファイル管理',
    backups: 'バックアップ',
    schedules: 'スケジュール',
    subusers: 'サブユーザー',
    settings: '設定',
    unconfigured: '未連携',
  },
  en: {
    dashboard: 'Servers',
    startup: 'Startup Settings',
    publishing: 'Publishing',
    autoStartServer: 'Start this server when Proxpanel starts',
    users: 'User Management',
    integrations: 'API & Alerts',
    templates: 'Game Templates',
    auditLogs: 'Audit Logs',
    account: 'Account',
    accountSettings: 'My Settings',
    logout: 'Sign Out',
    newServer: 'Create Server',
    plan: 'Plan',
    tunnelUsage: 'Active Tunnels',
    availableSlots: 'Avail',
    reservedSlots: 'Reserved Slots',
    bandwidth: 'Monthly Bandwidth',
    publicAddress: 'Public Address',
    externalPublish: 'Public Tunnel',
    copy: 'Copy',
    copied: 'Copied!',
    start: 'Start',
    stop: 'Stop',
    restart: 'Restart',
    kill: 'Kill',
    console: 'Console',
    files: 'Files',
    backups: 'Backups',
    schedules: 'Schedules',
    subusers: 'Sub-users',
    settings: 'Settings',
    unconfigured: 'Not Linked',
  },
} as const;

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatDateTime(iso?: string, lang: Lang = 'ja'): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(lang === 'ja' ? 'ja-JP' : 'en-US');
}
