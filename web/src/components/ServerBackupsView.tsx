import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ActionIcon, Alert, Badge, Button, Code, Group, Modal, Paper, Stack, Table, Text, TextInput } from '@mantine/core';
import { Lock, Trash2, Unlock } from 'lucide-react';
import { apiFetch } from '../api';
import { formatBytes, formatDateTime, type Lang, tr } from '../i18n';
import type { Backup, Server } from '../types';
import { useConfirmDialog } from './ConfirmModal';

function defaultBackupName(now: Date) {
  const pad = (value: number) => String(value).padStart(2, '0');
  const date = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-');
  const time = [pad(now.getHours()), pad(now.getMinutes())].join(':');
  return `Backup ${date} ${time}`;
}

export function ServerBackupsView({ lang, server, notify }: {
  lang: Lang;
  server: Server;
  notify: (message: string, isError?: boolean) => void;
}) {
  const url = '/api/v1/servers/' + server.id + '/backups';
  const [backups, setBackups] = useState<Backup[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [createError, setCreateError] = useState('');
  const [createOpened, setCreateOpened] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const latestRequest = useRef(0);
  const { askConfirm, confirmModal } = useConfirmDialog(lang);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const request = ++latestRequest.current;
    try {
      const result = await apiFetch<{ data: Backup[] }>(url, { signal });
      if (request === latestRequest.current && !signal?.aborted) {
        setBackups(result.data);
        setLoadError('');
      }
    } catch (error) {
      if (request === latestRequest.current && !signal?.aborted) {
        setLoadError(error instanceof Error ? error.message : tr(lang, 'バックアップ一覧を読み込めませんでした。', 'Could not load backups.'));
      }
    }
  }, [lang, url]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    const poll = async () => {
      await refresh(controller.signal);
      if (!controller.signal.aborted) timer = window.setTimeout(poll, 2000);
    };
    void poll();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [refresh]);

  const busy = creating || backups?.some((backup) => backup.status === 'creating');

  const openCreate = () => {
    if (!name.trim()) setName(defaultBackupName(new Date()));
    setCreateOpened(true);
  };

  const closeCreate = () => {
    setName('');
    setCreateOpened(false);
  };

  const createBackup = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setCreateOpened(false);
    setCreating(true);
    setCreateError('');
    try {
      await apiFetch<Backup>(url, { method: 'POST', body: JSON.stringify({ name: name.trim() }) });
      setName('');
      notify(tr(lang, 'スナップショットを作成しました', 'Snapshot created'));
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : tr(lang, 'スナップショットを作成できませんでした。', 'Could not create the snapshot.'));
    } finally {
      await refresh();
      setCreating(false);
    }
  };

  const changeBackup = async (id: string, init: RequestInit) => {
    try {
      await apiFetch(url + '/' + id, init);
      await refresh();
    } catch (error) {
      notify(error instanceof Error ? error.message : tr(lang, 'バックアップの操作に失敗しました。', 'Could not update the backup.'), true);
    }
  };

  const toggleProtection = (backup: Backup) => {
    const apply = () => changeBackup(backup.id, {
      method: 'PATCH',
      body: JSON.stringify({ is_locked: !backup.is_locked }),
    });
    if (!backup.is_locked) {
      void apply();
      return;
    }

    askConfirm({
      title: tr(lang, 'バックアップの保護ロックを解除しますか？', 'Unlock backup?'),
      message: tr(lang, '保護を解除すると、手動削除と世代管理の対象になります。', 'The backup can be deleted manually or rotated out by retention limits.'),
      confirmLabel: tr(lang, 'ロックを解除', 'Unlock'),
      color: 'yellow',
      onConfirm: apply,
    });
  };

  const restoreBackup = (backup: Backup) => {
    askConfirm({
      title: tr(lang, 'バックアップから復元しますか？', 'Restore from backup?'),
      message: tr(lang, '「' + backup.name + '」の時点に復元します。サーバーを停止し、現在のファイルを上書きします。',
        'Restore "' + backup.name + '"? The server will stop, and current files will be overwritten.'),
      confirmLabel: tr(lang, '復元する', 'Restore'),
      color: 'yellow',
      onConfirm: async () => {
        try {
          await apiFetch(url + '/' + backup.id + '/restore', { method: 'POST' });
          notify(tr(lang, '復元しました', 'Backup restored'));
        } catch (error) {
          notify(error instanceof Error ? error.message : tr(lang, 'バックアップを復元できませんでした。', 'Could not restore the backup.'), true);
        }
      },
    });
  };

  const deleteBackup = (backup: Backup) => {
    askConfirm({
      title: tr(lang, 'バックアップを削除しますか？', 'Delete backup?'),
      message: tr(lang, '「' + backup.name + '」を削除します。この操作は元に戻せません。',
        'Delete "' + backup.name + '"? This cannot be undone.'),
      confirmLabel: tr(lang, '削除する', 'Delete'),
      color: 'red',
      onConfirm: () => changeBackup(backup.id, { method: 'DELETE' }),
    });
  };

  const backupStates: Record<string, { label: string; color: string }> = {
    creating: { label: tr(lang, '作成中', 'Creating'), color: 'yellow' },
    completed: { label: tr(lang, '完了', 'Complete'), color: 'teal' },
    failed: { label: tr(lang, '失敗', 'Failed'), color: 'red' },
  };

  return (
    <Paper p="sm">
      <Stack gap="sm">
        <Group justify="space-between">
          <Text size="xs" c="dimmed">
            {server.max_backups > 0
              ? tr(lang, '完了したバックアップを ' + server.max_backups + ' 世代保持（保護済みを除く）',
                'Keep ' + server.max_backups + ' completed backups (excluding locked backups)')
              : tr(lang, '保持世代数は無制限です', 'Backup retention is unlimited')}
          </Text>
          <Button loading={creating} disabled={busy} onClick={openCreate}>
            {tr(lang, 'スナップショット作成', 'Create snapshot')}
          </Button>
        </Group>
        {busy && (
          <Alert role="status" color="blue" variant="light">
            {tr(lang, 'スナップショットを作成しています。一覧は自動で更新されます。', 'Creating a snapshot. The list refreshes automatically.')}
          </Alert>
        )}
        {createError && <Alert color="red" title={tr(lang, 'スナップショット作成に失敗しました', 'Snapshot creation failed')}>{createError}</Alert>}
        {loadError && <Alert color="red" title={tr(lang, '一覧の取得に失敗しました', 'Could not refresh the list')}>{loadError}</Alert>}

        <Table.ScrollContainer minWidth={610} type="native">
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{tr(lang, '名前・状態', 'Name and status')}</Table.Th>
                <Table.Th>{tr(lang, 'サイズ', 'Size')}</Table.Th>
                <Table.Th>SHA-256</Table.Th>
                <Table.Th>{tr(lang, '作成日時', 'Created')}</Table.Th>
                <Table.Th ta="right">{tr(lang, '操作', 'Actions')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {!loadError && !backups?.length && (
                <Table.Tr>
                  <Table.Td colSpan={5} ta="center">
                    <Text size="xs" c="dimmed" py="sm">
                      {backups
                        ? tr(lang, 'バックアップがありません', 'No backups yet')
                        : tr(lang, 'バックアップを読み込んでいます…', 'Loading backups…')}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
              {backups?.map((backup) => {
                const completed = backup.status === 'completed';
                const pending = backup.status === 'creating';
                const state = backupStates[backup.status] ?? { label: tr(lang, '不明', 'Unknown'), color: 'gray' };
                return (
                  <Table.Tr key={backup.id}>
                    <Table.Td>
                      <Group gap={6}>
                        <Text size="xs" fw={600} style={{ overflowWrap: 'anywhere' }}>{backup.name}</Text>
                        <Badge size="xs" color={state.color} variant="light">{state.label}</Badge>
                        {backup.is_locked && <Badge size="xs" color="yellow" variant="outline">{tr(lang, '保護中', 'Locked')}</Badge>}
                      </Group>
                    </Table.Td>
                    <Table.Td><Text size="xs" className="mono-num">{completed ? formatBytes(backup.size_bytes) : '—'}</Text></Table.Td>
                    <Table.Td>
                      {completed && backup.checksum_sha256
                        ? <Code className="mono-num" title={backup.checksum_sha256}>{backup.checksum_sha256.slice(0, 12)}</Code>
                        : '—'}
                    </Table.Td>
                    <Table.Td><Text size="xs" className="mono-num" c="dimmed">{formatDateTime(backup.created_at, lang)}</Text></Table.Td>
                    <Table.Td ta="right">
                      <Group gap={6} justify="flex-end" wrap="nowrap">
                        <ActionIcon size="sm" disabled={pending || (!completed && !backup.is_locked)}
                          aria-label={backup.is_locked ? tr(lang, '保護を解除', 'Unlock backup') : tr(lang, 'バックアップを保護', 'Lock backup')}
                          onClick={() => toggleProtection(backup)}>
                          {backup.is_locked ? <Unlock size={13} /> : <Lock size={13} />}
                        </ActionIcon>
                        <Button size="compact-xs" color="yellow" variant="light" disabled={!completed}
                          onClick={() => restoreBackup(backup)}>{tr(lang, '復元', 'Restore')}</Button>
                        <ActionIcon size="sm" color="red" variant="subtle" disabled={pending || backup.is_locked}
                          aria-label={tr(lang, 'バックアップを削除', 'Delete backup')}
                          onClick={() => deleteBackup(backup)}>
                          <Trash2 size={13} />
                        </ActionIcon>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Stack>

      <Modal centered opened={createOpened} onClose={closeCreate}
        title={tr(lang, 'スナップショットを作成', 'Create a snapshot')}>
        <form onSubmit={createBackup}>
          <Stack gap="sm">
            <TextInput label={tr(lang, 'バックアップ名（任意）', 'Backup name (optional)')}
              value={name} onChange={(event) => setName(event.currentTarget.value)} />
            <Group justify="flex-end">
              <Button variant="default" onClick={closeCreate}>{tr(lang, 'キャンセル', 'Cancel')}</Button>
              <Button type="submit" disabled={busy}>{tr(lang, '作成する', 'Create')}</Button>
            </Group>
          </Stack>
        </form>
      </Modal>
      {confirmModal}
    </Paper>
  );
}
