import { useState, type FormEvent } from 'react';
import { Badge, Button, Code, CopyButton, Group, Paper, Select, SimpleGrid, Stack, Text } from '@mantine/core';
import { Check, Copy, Globe, KeyRound, Monitor, Server as ServerIcon, Settings } from 'lucide-react';
import { apiFetch } from '../api';
import { dict, type Lang, tr } from '../i18n';
import { navigationHref } from '../navigation';
import type { ExternalAPITunnel, ProxlaneOverview, ReservedEndpoint, Server, ServerPort, User } from '../types';
import { useConfirmDialog } from './ConfirmModal';

type Tunnel = ExternalAPITunnel | ServerPort;
type PublishTarget = 'off' | 'external_api' | 'full_panel';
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
      <Text size="xs" c="dimmed">{loopback ? tr(lang, 'このPCで接続', 'Connect on this computer') : tr(lang, 'ローカル接続', 'Local connection')}</Text>
      <Code w="fit-content" style={{ overflowWrap: 'anywhere' }}>http://{address}{api && '/api/external/v1'}</Code>
    </Stack>
  );
}

function AddressForm({ lang, tunnel, endpoints, disabled, onSave }: {
  lang: Lang;
  tunnel: Tunnel;
  endpoints: ReservedEndpoint[];
  disabled: boolean;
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
  const validFixed = options.assignment_mode === 'dynamic' ||
    (options.reserved_endpoint_id
      ? endpoints.some((endpoint) => endpoint.id === options.reserved_endpoint_id)
      : endpoints.length > 0);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!disabled && validFixed && !isSameAddress(options, saved)) onSave(options);
  };

  return (
    <details className="publication-advanced">
      <summary>{tr(lang, '固定アドレス・公開期限', 'Fixed address and expiry')}</summary>
      <form onSubmit={submit}>
        <Stack mt="sm" gap="sm">
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
            <Select
              label={tr(lang, '公開アドレス', 'Public address')}
              value={options.assignment_mode}
              allowDeselect={false}
              onChange={(value) => setOptions({
                ...options,
                assignment_mode: value === 'reserved' ? 'reserved' : 'dynamic',
                reserved_endpoint_id: value === 'reserved' ? saved.reserved_endpoint_id : undefined,
              })}
              data={[
                { value: 'dynamic', label: tr(lang, '自動割り当て', 'Automatic') },
                { value: 'reserved', label: tr(lang, '予約した固定アドレス', 'Reserved address'), disabled: endpoints.length === 0 },
              ]}
            />
            {options.assignment_mode === 'reserved' && (
              <Select
                label={tr(lang, '使う固定アドレス', 'Reserved address')}
                value={options.reserved_endpoint_id ?? ''}
                allowDeselect={false}
                onChange={(value) => setOptions({ ...options, reserved_endpoint_id: value || undefined })}
                data={[
                  { value: '', label: tr(lang, '空き枠から自動で選ぶ', 'Choose a free address automatically'), disabled: Boolean(saved.reserved_endpoint_id) },
                  ...endpoints.map((endpoint) => ({
                    value: endpoint.id,
                    label: endpoint.protocol === 'http' ? `https://${endpoint.public_host}` : `${endpoint.public_host}:${endpoint.remote_port}`,
                  })),
                ]}
              />
            )}
            <Select
              label={tr(lang, '公開期限', 'Expiry')}
              value={options.expires_in}
              allowDeselect={false}
              onChange={(value) => setOptions({ ...options, expires_in: value ?? '' })}
              data={expiries}
            />
          </SimpleGrid>
          <Button type="submit" w="fit-content" variant="default" disabled={disabled || !validFixed || isSameAddress(options, saved)}>
            {tr(lang, '変更を保存', 'Save changes')}
          </Button>
        </Stack>
      </form>
    </details>
  );
}

export function PublishingView({ lang, proxlane, servers, onOpenProxlaneSettings, onRefresh, notify }: {
  lang: Lang;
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
  const panelTarget = hasDedicatedAPI ? 'external_api' : 'off';
  const panelStopLabel = hasDedicatedAPI ? tr(lang, 'パネルの公開を停止', 'Stop publishing the panel')
    : tr(lang, 'パネルとAPIの公開を停止', 'Stop publishing the panel and API');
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
        <Text component="h1" size="md" fw={700} m={0}>{dict[lang].publishing}</Text>
        <Button variant="default" leftSection={<Settings size={14} />} onClick={onOpenProxlaneSettings}>
          {tr(lang, 'Proxlane 連携・予約枠', 'Proxlane connection & reservations')}
        </Button>
      </Group>

      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <Paper p="md" component="section" aria-labelledby="panel-publication">
          <Stack gap="sm">
            <Group gap={8}><Monitor size={16} /><Text component="h2" id="panel-publication" fw={700} size="sm" m={0}>{tr(lang, '管理パネル', 'Management panel')}</Text></Group>
            <ListenerAddress lang={lang} listen={proxlane?.panel_listen} />
            <PublicationAddress lang={lang} enabled={panelEnabled} status={tunnel?.tunnel_status} address={tunnel?.public_url} />
            <Button
              variant={panelEnabled ? 'default' : 'light'}
              disabled={!proxlane?.configured || saving}
              w="fit-content"
              onClick={() => change(panelEnabled ? panelTarget : 'full_panel')}
            >
              {panelEnabled ? panelStopLabel : tr(lang, 'パネルとAPIを公開', 'Publish panel and API')}
            </Button>
          </Stack>
        </Paper>

        <Paper p="md" component="section" aria-labelledby="api-publication">
          <Stack gap="sm">
            <Group gap={8}><KeyRound size={16} /><Text component="h2" id="api-publication" fw={700} size="sm" m={0}>{tr(lang, '外部API', 'External API')}</Text></Group>
            <ListenerAddress lang={lang} listen={hasDedicatedAPI ? proxlane?.external_api_listen : proxlane?.panel_listen} api />
            <PublicationAddress lang={lang} enabled={apiEnabled} status={tunnel?.tunnel_status}
              address={tunnel?.public_url ? `${tunnel.public_url}/api/external/v1` : undefined} />
            {(!panelEnabled || hasDedicatedAPI) && <Button variant={apiEnabled ? 'default' : 'light'} disabled={!proxlane?.configured || saving || (!apiEnabled && !hasDedicatedAPI)} w="fit-content"
              onClick={() => change(apiEnabled ? 'off' : 'external_api')}>
              {panelEnabled ? tr(lang, 'パネルとAPIの公開を停止', 'Stop publishing the panel and API')
                : apiEnabled ? tr(lang, 'APIの公開を停止', 'Stop publishing the API') : tr(lang, 'APIだけを公開', 'Publish the API only')}
            </Button>}
            {!hasDedicatedAPI && <Text size="xs" c="dimmed">
              {tr(lang, 'APIだけを公開するには専用の待受設定が必要です。', 'API-only publishing requires a dedicated listener.')}
            </Text>}
          </Stack>
        </Paper>
      </SimpleGrid>

      <Text size="xs" c="dimmed">
        {tr(lang, '管理パネルとAPIは公開用のHTTP枠を1つ共有します。管理パネルを公開するとAPIも同じURLから使えます。',
          'The panel and API share one HTTP slot. Publishing the panel makes the API available at the same URL.')}
      </Text>
      {proxlane && !proxlane.configured && (
        <Text size="sm">{tr(lang, '外部公開を使うには Proxlane を連携してください。', 'Link a Proxlane account to publish externally.')}</Text>
      )}
      {apiEnabled && tunnel?.last_error_message && <Text size="xs" c="red">{tunnel.last_error_message}</Text>}
      {proxlane?.configured && tunnel && (
        <AddressForm
          key={JSON.stringify(addressOptions(tunnel))}
          lang={lang}
          tunnel={tunnel}
          endpoints={availableHTTP}
          disabled={saving}
          onSave={(options) => save(mode, options)}
        />
      )}

      <Paper p="md" component="section" aria-labelledby="game-publication">
        <Stack gap="sm">
          <Group gap={8}><ServerIcon size={16} /><Text component="h2" id="game-publication" fw={700} size="sm" m={0}>{tr(lang, 'ゲームサーバー', 'Game servers')}</Text></Group>
          {servers.length === 0 && <Text size="sm" c="dimmed">{tr(lang, 'サーバーがありません。', 'No servers yet.')}</Text>}
          {servers.map((server) => {
            const port = gamePublicationPort(server.ports);
            const additionalPublished = server.ports.filter((item) => item.id !== port?.id && item.tunnel_enabled).length;
            return (
              <Group key={server.id} justify="space-between" gap="sm" className="publication-server-row">
                <Stack gap={3} miw={0}>
                  <Text size="sm" fw={600} style={{ overflowWrap: 'anywhere' }}>{server.name}</Text>
                  <PublicationAddress lang={lang} enabled={port?.tunnel_enabled ?? false} status={port?.tunnel_status} address={port?.public_address} />
                  {additionalPublished > 0 && <Text size="xs" c="dimmed">
                    {tr(lang, `追加ポート ${additionalPublished}件に公開設定あり`, `${additionalPublished} additional ports configured for publication`)}
                  </Text>}
                </Stack>
                <Button component="a" variant="default" leftSection={<Globe size={14} />}
                  href={navigationHref({ page: 'server-detail', serverId: server.id, tab: 'publishing' })}>
                  {dict[lang].publishing}
                </Button>
              </Group>
            );
          })}
        </Stack>
      </Paper>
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
      <Paper p="md">
        <Text fw={700} size="sm">{tr(lang, 'ローカル接続', 'Local connection')}</Text>
        <Text size="xs" c="dimmed" mt={4}>
          {runtimeName === 'host-java-process'
            ? tr(lang, 'このPCからは 127.0.0.1 と、コンソールの起動ログに表示されるポートで接続します。', 'On this computer, connect to 127.0.0.1 using the port in the console startup log.')
            : tr(lang, 'ローカルの接続先は、実行環境のネットワーク設定で決まります。', 'Local connections depend on your runtime network configuration.')}
        </Text>
      </Paper>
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
                  <Text fw={700} size="sm">{port.id === primary?.id ? tr(lang, 'ゲームの外部公開', 'Game publication') : port.name}</Text>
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
