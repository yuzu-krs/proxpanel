import { useState, type FormEvent } from 'react';
import {
  Anchor,
  Badge,
  Button,
  Code,
  Combobox,
  CopyButton,
  Group,
  Input,
  InputBase,
  Paper,
  Radio,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Tabs,
  Text,
  useCombobox,
} from '@mantine/core';
import { ArrowRight, Check, Copy, Globe, KeyRound, Monitor, Network, Server as ServerIcon, Settings } from 'lucide-react';
import { apiFetch } from '../api';
import { dict, type Lang, tr } from '../i18n';
import { navigationHref, publishingTabLabel, publishingTabs, type PublishingTab } from '../navigation';
import type { ExternalAPITunnel, ProxlaneOverview, ReservedEndpoint, Server, ServerPort, User } from '../types';
import { useConfirmDialog } from './ConfirmModal';

type Tunnel = ExternalAPITunnel | ServerPort;
type PublishTarget = 'off' | 'external_api' | 'full_panel';
const publishingIcons = { games: ServerIcon, panel: Monitor, api: KeyRound };
type AddressOptions = {
  assignment_mode: 'dynamic' | 'reserved';
  reserved_endpoint_id?: string;
  expires_in: string;
};

function addressOptions(tunnel?: Tunnel): AddressOptions {
  return {
    assignment_mode: tunnel?.assignment_mode ?? 'dynamic',
    reserved_endpoint_id: tunnel?.reserved_endpoint_id,
    expires_in: tunnel?.expires_in ?? '',
  };
}

function isSameAddress(left: AddressOptions, right: AddressOptions) {
  return left.assignment_mode === right.assignment_mode &&
    left.reserved_endpoint_id === right.reserved_endpoint_id &&
    left.expires_in === right.expires_in;
}

export function canManagePublication(user: User, server: Server) {
  return user.global_role === 'admin' || server.owner_id === user.id || server.permissions?.includes('tunnel.manage') === true;
}

export function gamePublicationPort(ports: ServerPort[]) {
  const primary = ports.find((port) => port.is_primary) ?? ports[0];
  if (primary?.tunnel_enabled) return primary;
  return ports.find((port) => port.tunnel_enabled) ?? primary;
}

export function PublicationAddress({ lang, enabled, address, status }: {
  lang: Lang;
  enabled: boolean;
  address?: string;
  status?: string;
}) {
  if (!enabled) return <Badge variant="light" color="gray">{tr(lang, '外部公開なし', 'Not published')}</Badge>;
  const states = {
    starting: tr(lang, '公開準備中', 'Starting'),
    reconnecting: tr(lang, '再接続中', 'Reconnecting'),
    error: tr(lang, '接続エラー', 'Connection error'),
    connected: tr(lang, '公開中', 'Public'),
  };
  if (status !== 'connected' || !address) {
    const label = states[status as keyof typeof states] ?? tr(lang, '起動待ち', 'Waiting to start');
    return <Badge variant="light" color={status === 'error' ? 'red' : 'yellow'}>{label}</Badge>;
  }
  return (
    <Group gap="xs">
      <Badge variant="light" color="teal">{states.connected}</Badge>
      <Code className="mono-num" style={{ overflowWrap: 'anywhere' }}>{address}</Code>
      <CopyButton value={address}>
        {({ copied, copy }) => (
          <Button
            variant="subtle"
            size="compact-xs"
            leftSection={copied ? <Check size={12} /> : <Copy size={12} />}
            onClick={copy}
          >
            {copied ? dict[lang].copied : dict[lang].copy}
          </Button>
        )}
      </CopyButton>
    </Group>
  );
}

function ListenerAddress({ lang, listen, api }: { lang: Lang; listen?: string; api?: boolean }) {
  if (!listen) {
    return <Text size="xs" c="dimmed">{tr(lang, '待受アドレスは起動設定で指定します。', 'The listen address comes from the startup configuration.')}</Text>;
  }
  const wildcard = listen.startsWith(':') || /^(?:0\.0\.0\.0|\[::\]):/.test(listen);
  const loopback = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]):/i.test(listen);
  const address = wildcard ? `<${tr(lang, 'ホストのLANアドレス', 'host LAN address')}>${listen.slice(listen.lastIndexOf(':'))}` : listen;
  return (
    <Stack gap={4}>
      <Text size="xs" c="dimmed">{loopback ? tr(lang, 'Proxpanel を動かしているPCから接続', 'Connect from the computer running Proxpanel') : tr(lang, 'LANでの接続先', 'LAN address')}</Text>
      <Code w="fit-content" style={{ overflowWrap: 'anywhere' }}>http://{address}{api && '/api/external/v1'}</Code>
    </Stack>
  );
}

function GameLocalAddress({ lang, runtimeName, server }: { lang: Lang; runtimeName: string; server: Server }) {
  if (runtimeName === 'host-java-process' && (!server.node_name || server.node_name === 'local-node')) {
    return (
      <Stack gap={4}>
        <Code w="fit-content">127.0.0.1</Code>
        <Text size="xs" c="dimmed">{tr(lang, 'サーバーを動かしているPCから接続できます。ポート番号は起動ログで確認できます。', 'Connect from the computer running the server. See the startup log for the port.')}</Text>
        <Anchor size="xs" w="fit-content" href={navigationHref({ page: 'server-detail', serverId: server.id, tab: 'console' })}>
          {tr(lang, '起動ログを開く', 'Open startup log')}
        </Anchor>
      </Stack>
    );
  }
  return <Text size="xs" c="dimmed">{tr(lang, '接続先はサーバーの実行環境によって異なります。', 'The local address depends on where the server runs.')}</Text>;
}

function FixedAddressSelect({ lang, value, choices, disabled, invalid, onChange }: {
  lang: Lang;
  value: string;
  choices: { value: string; label: string; disabled?: boolean }[];
  disabled: boolean;
  invalid: boolean;
  onChange: (value: string) => void;
}) {
  const selection = choices.find((choice) => choice.value === value);
  const combobox = useCombobox({
    onDropdownClose: () => combobox.resetSelectedOption(),
    onDropdownOpen: () => combobox.updateSelectedOptionIndex('active', { scrollIntoView: true }),
  });

  return (
    <Combobox store={combobox} onOptionSubmit={(next) => {
      onChange(next);
      combobox.closeDropdown();
    }}>
      <Combobox.Target targetType="button" withExpandedAttribute>
        <InputBase
          component="button"
          type="button"
          size="xs"
          label={tr(lang, '使う固定アドレス', 'Reserved address')}
          error={invalid && tr(lang, '利用できる固定アドレスを選び直してください。', 'Choose an available fixed address.')}
          disabled={disabled}
          rightSection={<Combobox.Chevron />}
          rightSectionPointerEvents="none"
          classNames={{ input: 'publication-endpoint-input' }}
          onClick={() => combobox.toggleDropdown()}
        >
          {selection?.label ?? <Input.Placeholder>{tr(lang, '固定アドレスを選ぶ', 'Select a fixed address')}</Input.Placeholder>}
        </InputBase>
      </Combobox.Target>
      <Combobox.Dropdown>
        <Combobox.Options>
          <ScrollArea.Autosize mah={240} type="auto">
            {choices.map((choice) => (
              <Combobox.Option
                key={choice.value}
                value={choice.value}
                disabled={choice.disabled}
                active={choice.value === value}
                aria-selected={choice.value === value}
                className="publication-endpoint-option"
              >
                <Group gap={6} wrap="nowrap">
                  {choice.value === value && <Check size={13} aria-hidden="true" style={{ flexShrink: 0 }} />}
                  <span>{choice.label}</span>
                </Group>
              </Combobox.Option>
            ))}
          </ScrollArea.Autosize>
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );
}

function AddressForm({ lang, tunnel, endpoints, disabled, shared, onSave }: {
  lang: Lang;
  tunnel: Tunnel;
  endpoints: ReservedEndpoint[];
  disabled: boolean;
  shared?: boolean;
  onSave: (options: AddressOptions) => void;
}) {
  const saved = addressOptions(tunnel);
  const [options, setOptions] = useState(saved);
  const expiries = [
    { value: '', label: tr(lang, '無期限', 'No expiry') },
    { value: '1h', label: tr(lang, '1時間', '1 hour') },
    { value: '3h', label: tr(lang, '3時間', '3 hours') },
    { value: '6h', label: tr(lang, '6時間', '6 hours') },
    { value: '24h', label: tr(lang, '24時間', '24 hours') },
    { value: '7d', label: tr(lang, '7日間', '7 days') },
  ];
  if (!expiries.some((item) => item.value === saved.expires_in)) {
    expiries.push({ value: saved.expires_in, label: saved.expires_in });
  }
  const fixed = options.assignment_mode === 'reserved';
  const endpointOptions = endpoints.map((endpoint) => ({
    value: endpoint.id,
    label: endpoint.protocol === 'http' ? `https://${endpoint.public_host}` : `${endpoint.public_host}:${endpoint.remote_port}`,
  }));
  const validFixed = !fixed || (options.reserved_endpoint_id
    ? endpointOptions.some((endpoint) => endpoint.value === options.reserved_endpoint_id)
    : endpoints.length > 0);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!disabled && validFixed && !isSameAddress(options, saved)) onSave(options);
  };

  return (
    <details className="publication-advanced">
      <summary>{shared
        ? tr(lang, '共通の固定アドレス・公開期限', 'Shared fixed address and expiry')
        : tr(lang, '固定アドレス・公開期限', 'Fixed address and expiry')}</summary>
      <form onSubmit={submit}>
        <Stack mt="sm" gap="sm">
          <Radio.Group
            label={tr(lang, '公開アドレスの割り当て', 'Public address assignment')}
            value={options.assignment_mode}
            onChange={(value) => setOptions({
              ...options,
              assignment_mode: value === 'reserved' ? 'reserved' : 'dynamic',
              reserved_endpoint_id: value === 'reserved' ? saved.reserved_endpoint_id : undefined,
            })}
          >
            <div className="publication-address-choices">
              <Radio.Card className="publication-address-choice" value="dynamic" disabled={disabled}>
                <Radio.Indicator size="xs" />
                {tr(lang, '自動割り当て', 'Automatic')}
              </Radio.Card>
              <Radio.Card className="publication-address-choice" value="reserved" disabled={disabled || endpoints.length === 0}>
                <Radio.Indicator size="xs" />
                {tr(lang, '固定アドレス', 'Fixed address')}
              </Radio.Card>
            </div>
            {endpoints.length === 0 && <Text size="xs" c="dimmed" mt={4}>
              {tr(lang, '利用できる予約枠がありません。', 'No reserved addresses available.')}
            </Text>}
          </Radio.Group>
          {fixed && (
            <FixedAddressSelect
              lang={lang}
              value={options.reserved_endpoint_id ?? ''}
              disabled={disabled || endpoints.length === 0}
              invalid={endpoints.length > 0 && !validFixed}
              onChange={(value) => setOptions({ ...options, reserved_endpoint_id: value || undefined })}
              choices={[
                { value: '', label: tr(lang, '空き枠から自動選択', 'Choose from available slots'), disabled: Boolean(saved.reserved_endpoint_id) },
                ...endpointOptions,
              ]}
            />
          )}
          <Select
            label={tr(lang, '公開期限', 'Expiry')}
            value={options.expires_in}
            allowDeselect={false}
            disabled={disabled}
            onChange={(value) => setOptions({ ...options, expires_in: value ?? '' })}
            data={expiries}
          />
          <Button type="submit" w="fit-content" variant="default" disabled={disabled || !validFixed || isSameAddress(options, saved)}>
            {tr(lang, '変更を保存', 'Save changes')}
          </Button>
        </Stack>
      </form>
    </details>
  );
}

export function PublishingView({ lang, tab, onTabChange, runtimeName, proxlane, servers, onOpenProxlaneSettings, onRefresh, notify }: {
  lang: Lang;
  tab: PublishingTab;
  onTabChange: (tab: PublishingTab) => void;
  runtimeName: string;
  proxlane: ProxlaneOverview | null;
  servers: Server[];
  onOpenProxlaneSettings: () => void;
  onRefresh: () => Promise<void>;
  notify: (message: string, isError?: boolean) => void;
}) {
  const [saving, setSaving] = useState(false);
  const { askConfirm, confirmModal } = useConfirmDialog(lang);
  const tunnel = proxlane?.external_api_tunnel;
  const mode: PublishTarget = tunnel?.enabled ? tunnel.target_surface : 'off';
  const panelEnabled = mode === 'full_panel';
  const apiEnabled = mode !== 'off';
  const hasDedicatedAPI = proxlane?.external_api_listen !== '';
  const availableHTTP = (proxlane?.reserved_endpoints ?? []).filter((endpoint) =>
    endpoint.protocol === 'http' && (!endpoint.assigned_server_id || endpoint.assigned_server_id === '__external_api__')
  );

  const save = async (target: PublishTarget, options: AddressOptions) => {
    setSaving(true);
    try {
      await apiFetch('/api/v1/admin/proxlane/external-tunnel', {
        method: 'PUT',
        body: JSON.stringify({ ...options, enabled: target !== 'off', target_surface: target }),
      });
      await onRefresh();
      notify(tr(lang, '公開設定を保存しました', 'Publishing settings saved'));
    } catch (error) {
      notify(error instanceof Error ? error.message : tr(lang, '公開設定を保存できませんでした', 'Could not save publishing settings'), true);
    } finally {
      setSaving(false);
    }
  };

  const change = (target: PublishTarget) => {
    const descriptions = {
      off: panelEnabled
        ? tr(lang, '外部からのパネル・APIへの接続を閉じます。公開URLでこの画面を開いている場合は接続が切れます。', 'Close internet access to the panel and API. If you opened this page through the public URL, you will be disconnected.')
        : tr(lang, '外部サービスから公開URLへのAPI接続を閉じます。ローカルでは引き続き利用できます。', 'Close API access through the public URL. Local access stays available.'),
      external_api: panelEnabled
        ? tr(lang, '管理パネルの外部公開を停止し、APIは引き続き外部から使える状態にします。公開URLで管理パネルを開いている場合は接続が切れます。', 'The API stays public. If you opened the panel through the public URL, you will be disconnected.')
        : tr(lang, '外部サービスがAPIキーで接続できるように、API用の公開URLを作ります。', 'Create a public URL that external services can access with an API key.'),
      full_panel: tr(lang, '管理パネルのログイン画面とAPIが、同じ公開URLから利用可能になります。', 'The panel sign-in page and API will be reachable from the same public URL.'),
    };
    askConfirm({
      title: target === 'off' ? tr(lang, '外部公開を停止しますか？', 'Stop publishing?')
        : target === 'full_panel' ? tr(lang, 'パネルとAPIを公開しますか？', 'Publish the panel and API?')
          : panelEnabled ? tr(lang, 'パネルの公開を停止しますか？', 'Stop publishing the panel?')
            : tr(lang, 'APIのみ公開しますか？', 'Publish only the API?'),
      message: descriptions[target],
      confirmLabel: target === 'off' ? tr(lang, '公開を停止する', 'Stop publishing') : tr(lang, '切り替える', 'Apply'),
      color: 'yellow',
      onConfirm: () => {
        const options = addressOptions(tunnel);
        return save(target, target === 'off' ? { ...options, reserved_endpoint_id: undefined } : options);
      },
    });
  };

  return (
    <Stack gap="md">
      <Group justify="space-between">
        <Text component="h1" size="lg" fw={700} m={0}>{dict[lang].publishing}</Text>
        <Button variant="default" leftSection={<Settings size={14} />} onClick={onOpenProxlaneSettings}>
          {tr(lang, 'Proxlane 連携・予約枠', 'Proxlane connection & reservations')}
        </Button>
      </Group>

      <Tabs value={tab} onChange={(value) => value && onTabChange(value as PublishingTab)} keepMounted={false} variant="pills">
        <Tabs.List grow className="publication-tabs" aria-label={tr(lang, '公開する対象', 'Publishing categories')}>
          {publishingTabs.map((value) => {
            const Icon = publishingIcons[value];
            return <Tabs.Tab key={value} value={value} leftSection={<Icon size={16} />}>
              {publishingTabLabel(value, lang)}
            </Tabs.Tab>;
          })}
        </Tabs.List>

        <Tabs.Panel value="games" pt="md">
          <Stack gap="sm">
            {servers.length === 0 && (
              <Paper p="md"><Text size="sm" c="dimmed">{tr(lang, 'サーバーがありません。', 'No servers yet.')}</Text></Paper>
            )}
            {servers.map((server) => {
              const port = gamePublicationPort(server.ports);
              const extraPorts = server.ports.filter((item) => item.id !== port?.id && item.tunnel_enabled).length;
              const serverLabel = server.template_name ?? server.template_slug;
              return (
                <Paper p="md" key={server.id} component="article" aria-labelledby={'publishing-server-' + server.id}>
                  <Stack gap="sm">
                    <Group justify="space-between" align="flex-start">
                      <Stack gap={3} miw={0}>
                        <Text component="h2" id={'publishing-server-' + server.id} m={0} size="md" fw={700} style={{ overflowWrap: 'anywhere' }}>{server.name}</Text>
                        <Group gap={6}>
                          {serverLabel && <Text size="xs" c="dimmed">{serverLabel}</Text>}
                          <Code>ID {server.id.slice(-8)}</Code>
                        </Group>
                      </Stack>
                      <Button component="a" variant="default" rightSection={<ArrowRight size={14} />}
                        aria-label={tr(lang, server.name + '（' + server.id.slice(-8) + '）の公開設定', 'Publishing settings for ' + server.name + ' (' + server.id.slice(-8) + ')')}
                        href={navigationHref({ page: 'server-detail', serverId: server.id, tab: 'publishing' })}>
                        {tr(lang, '公開を設定する', 'Manage publishing')}
                      </Button>
                    </Group>
                    <SimpleGrid cols={{ base: 1, sm: 2 }}>
                      <Stack gap={5} className="publication-connection">
                        <Text size="sm" fw={650}>{tr(lang, 'ローカル接続', 'Local connection')}</Text>
                        <GameLocalAddress lang={lang} runtimeName={runtimeName} server={server} />
                      </Stack>
                      <Stack gap={5} className="publication-connection">
                        <Text size="sm" fw={650}>{tr(lang, 'インターネット公開', 'Internet access')}</Text>
                        <PublicationAddress lang={lang} enabled={port?.tunnel_enabled ?? false} status={port?.tunnel_status} address={port?.public_address} />
                        {extraPorts > 0 && <Text size="xs" c="dimmed">
                          {tr(lang, 'ほか ' + extraPorts + ' ポートに公開設定あり', extraPorts + ' more ports configured for publication')}
                        </Text>}
                      </Stack>
                    </SimpleGrid>
                  </Stack>
                </Paper>
              );
            })}
          </Stack>
        </Tabs.Panel>

        {(['panel', 'api'] as const).map((value) => {
          const panel = value === 'panel';
          const enabled = panel ? panelEnabled : apiEnabled;
          const listen = panel || !hasDedicatedAPI ? proxlane?.panel_listen : proxlane?.external_api_listen;
          const address = !tunnel?.public_url || panel ? tunnel?.public_url : tunnel.public_url + '/api/external/v1';
          const canPublish = Boolean(proxlane?.configured && !saving);
          return (
            <Tabs.Panel key={value} value={value} pt="md">
              <SimpleGrid cols={{ base: 1, md: 2 }}>
                <Paper p="md" component="section" aria-labelledby={value + '-local'}>
                  <Stack gap="sm">
                    <Group gap={8}>
                      <Network size={16} />
                      <Text component="h2" id={value + '-local'} fw={700} size="md" m={0}>{tr(lang, 'ローカル接続', 'Local connection')}</Text>
                    </Group>
                    <ListenerAddress lang={lang} listen={listen} api={!panel} />
                  </Stack>
                </Paper>

                <Paper p="md" component="section" aria-labelledby={value + '-internet'}>
                  <Stack gap="sm">
                    <Group gap={8}>
                      <Globe size={16} />
                      <Text component="h2" id={value + '-internet'} fw={700} size="md" m={0}>{tr(lang, 'インターネット公開', 'Internet access')}</Text>
                    </Group>
                    <PublicationAddress lang={lang} enabled={enabled} status={tunnel?.tunnel_status} address={address} />
                    {panel && <Text size="xs" c="dimmed">
                      {tr(lang, '管理パネルを公開すると、外部APIも同じURLで利用できます。', 'Publishing the panel makes the external API available at the same URL.')}
                    </Text>}
                    {!panel && panelEnabled && <Text size="xs" c="dimmed">
                      {tr(lang, '管理パネルと同じURLで公開しています。', 'The API is published at the same URL as the management panel.')}
                    </Text>}

                    {panel && !panelEnabled && (
                      <Button variant="light" disabled={!canPublish} w="fit-content" onClick={() => change('full_panel')}>
                        {tr(lang, '管理パネルを公開する', 'Publish the panel')}
                      </Button>
                    )}
                    {!panel && hasDedicatedAPI && mode !== 'external_api' && (
                      <Button variant={apiEnabled ? 'default' : 'light'} disabled={!canPublish} w="fit-content" onClick={() => change('external_api')}>
                        {panelEnabled ? tr(lang, 'APIだけの公開に切り替える', 'Switch to API only') : tr(lang, 'APIだけを公開する', 'Publish the API only')}
                      </Button>
                    )}
                    {panel && panelEnabled && hasDedicatedAPI && (
                      <Button variant="default" disabled={!canPublish} w="fit-content" onClick={() => change('external_api')}>
                        {tr(lang, 'パネルだけ公開を停止', 'Stop publishing the panel only')}
                      </Button>
                    )}
                    {enabled && (
                      <Button variant="default" disabled={!canPublish} w="fit-content" onClick={() => change('off')}>
                        {panelEnabled ? tr(lang, 'パネルとAPIの公開を停止', 'Stop publishing the panel and API')
                          : tr(lang, 'APIの公開を停止', 'Stop publishing the API')}
                      </Button>
                    )}

                    {!panel && !hasDedicatedAPI && <Text size="xs" c="dimmed">
                      {tr(lang, 'APIだけを公開するには専用の待受設定が必要です。', 'API-only publishing requires a dedicated listener.')}
                    </Text>}
                    {proxlane && !proxlane.configured && <Text size="xs" c="dimmed">
                      {tr(lang, '外部公開を使うには Proxlane を連携してください。', 'Link a Proxlane account to publish externally.')}
                    </Text>}
                    {enabled && tunnel?.last_error_message && <Text size="xs" c="red">{tunnel.last_error_message}</Text>}
                    {proxlane?.configured && tunnel && (
                      <AddressForm
                        key={JSON.stringify(addressOptions(tunnel))}
                        lang={lang}
                        tunnel={tunnel}
                        endpoints={availableHTTP}
                        disabled={saving}
                        shared
                        onSave={(options) => save(mode, options)}
                      />
                    )}
                  </Stack>
                </Paper>
              </SimpleGrid>
            </Tabs.Panel>
          );
        })}
      </Tabs>
      {confirmModal}
    </Stack>
  );
}

export function ServerPublishingView({ lang, user, server, proxlane, runtimeName, onSaved, notify }: {
  lang: Lang;
  user: User;
  server: Server;
  proxlane: ProxlaneOverview | null;
  runtimeName: string;
  onSaved: (updated: Server) => void;
  notify: (message: string, isError?: boolean) => void;
}) {
  const { askConfirm, confirmModal } = useConfirmDialog(lang);
  const [saving, setSaving] = useState(false);
  const canManage = !server.is_suspended && canManagePublication(user, server);
  const primary = server.ports.find((port) => port.is_primary) ?? server.ports[0];
  const ports = primary ? [primary, ...server.ports.filter((port) => port.id !== primary.id)] : [];

  const save = async (port: ServerPort, enabled: boolean, options: AddressOptions) => {
    setSaving(true);
    try {
      const updated = await apiFetch<Server>(`/api/v1/servers/${server.id}/ports/${port.id}/tunnel`, {
        method: 'PUT',
        body: JSON.stringify({ ...options, tunnel_enabled: enabled }),
      });
      onSaved({ ...updated, permissions: server.permissions });
      notify(tr(lang, '公開設定を保存しました', 'Publishing settings saved'));
    } catch (error) {
      notify(error instanceof Error ? error.message : tr(lang, '公開設定を保存できませんでした', 'Could not save publishing settings'), true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack gap="md">
      <Paper p="md" component="section" aria-labelledby="server-local-connection">
        <Stack gap="xs">
          <Group gap={8}>
            <Network size={16} />
            <Text component="h2" id="server-local-connection" fw={700} size="md" m={0}>{tr(lang, 'ローカル接続', 'Local connection')}</Text>
          </Group>
          <GameLocalAddress lang={lang} runtimeName={runtimeName} server={server} />
        </Stack>
      </Paper>
      <Group gap={8}>
        <Globe size={16} />
        <Text component="h2" fw={700} size="md" m={0}>{tr(lang, 'インターネット公開', 'Internet access')}</Text>
      </Group>
      {ports.length === 0 && <Text size="sm" c="dimmed">{tr(lang, '公開用ポートが設定されていません。', 'No game ports are configured.')}</Text>}
      {ports.map((port) => {
        const availableEndpoints = (proxlane?.reserved_endpoints ?? []).filter((endpoint) =>
          endpoint.protocol === port.protocol && (!endpoint.assigned_server_id || endpoint.assigned_server_id === server.id) &&
          !server.ports.some((other) => other.id !== port.id && other.tunnel_enabled && other.reserved_endpoint_id === endpoint.id)
        );
        const canEnable = proxlane?.configured && (port.protocol !== 'udp' || proxlane.udp_allowed);
        const options = addressOptions(port);
        const toggle = () => {
          const enabled = !port.tunnel_enabled;
          askConfirm({
            title: enabled ? tr(lang, 'ゲームサーバーを公開しますか？', 'Publish the game server?')
              : tr(lang, 'ゲームサーバーの公開を停止しますか？', 'Stop publishing the game server?'),
            message: enabled
              ? tr(lang, `${port.name} の外部接続先を作ります。サーバーが起動すると接続できます。`, `Create a public address for ${port.name}. It is reachable when the server is running.`)
              : tr(lang, `${port.name} の外部接続先を閉じます。外部から接続中のプレイヤーは切断されます。`, `Close the public address for ${port.name}. Players using it will be disconnected.`),
            confirmLabel: enabled ? tr(lang, '外部公開する', 'Publish') : tr(lang, '公開を停止する', 'Stop publishing'),
            color: enabled ? 'teal' : 'yellow',
            onConfirm: () => save(port, enabled, options),
          });
        };
        return (
          <Paper key={port.id} p="md">
            <Stack gap="sm">
              <Group justify="space-between">
                <Group gap={8}>
                  <Text fw={700} size="sm">{port.id === primary?.id ? tr(lang, 'ゲーム接続', 'Game connection') : port.name}</Text>
                  <Code>{port.protocol.toUpperCase()} {port.container_port}</Code>
                </Group>
                {canManage && <Button variant={port.tunnel_enabled ? 'default' : 'light'}
                  disabled={saving || (!port.tunnel_enabled && !canEnable)} onClick={toggle}>
                  {port.tunnel_enabled ? tr(lang, '公開を停止', 'Stop publishing') : tr(lang, '外部公開する', 'Publish')}
                </Button>}
              </Group>
              <PublicationAddress lang={lang} enabled={port.tunnel_enabled} status={port.tunnel_status} address={port.public_address} />
              {canManage && !canEnable && !port.tunnel_enabled && (
                <Text size="xs" c="dimmed">
                  {proxlane?.configured ? tr(lang, '現在の Proxlane プランでは UDP を公開できません。', 'The current Proxlane plan does not support UDP publishing.')
                    : tr(lang, '外部公開には Proxlane の連携が必要です。', 'Link a Proxlane account to publish externally.')}
                </Text>
              )}
              {port.last_error_message && port.tunnel_enabled && <Text size="xs" c="red">{port.last_error_message}</Text>}
              {canManage && (canEnable || port.tunnel_enabled) && (
                <AddressForm key={JSON.stringify(options)} lang={lang} tunnel={port} endpoints={availableEndpoints} disabled={saving}
                  onSave={(next) => !port.tunnel_enabled ? save(port, false, next) : askConfirm({
                    title: tr(lang, '公開アドレス・期限を変更しますか？', 'Change the public address or expiry?'),
                    message: tr(lang, '適用時に外部接続が一時的に切れる場合があります。', 'External connections may be briefly interrupted when applying these changes.'),
                    confirmLabel: tr(lang, '変更を保存', 'Save changes'),
                    color: 'yellow',
                    onConfirm: () => save(port, true, next),
                  })} />
              )}
            </Stack>
          </Paper>
        );
      })}
      {confirmModal}
    </Stack>
  );
}
