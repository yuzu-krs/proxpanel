import React, { useState } from 'react';
import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import { AlertTriangle } from 'lucide-react';
import { Lang, tr } from '../i18n';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  color?: 'red' | 'yellow' | 'teal';
  onConfirm: () => Promise<void> | void;
}

export function useConfirmDialog(lang: Lang) {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const [loading, setLoading] = useState(false);

  const askConfirm = (options: ConfirmOptions) => {
    setOpts(options);
  };

  const close = () => {
    if (loading) return;
    setOpts(null);
  };

  const handleConfirm = async () => {
    if (!opts) return;
    setLoading(true);
    try {
      await opts.onConfirm();
      setOpts(null);
    } finally {
      setLoading(false);
    }
  };

  const modal = (
    <Modal
      opened={Boolean(opts)}
      onClose={close}
      centered
      size="sm"
      title={
        <Group gap={8} wrap="nowrap">
          <AlertTriangle
            size={16}
            color={
              opts?.color === 'yellow'
                ? 'var(--mantine-color-yellow-5)'
                : opts?.color === 'teal'
                  ? 'var(--mantine-color-teal-5)'
                  : 'var(--mantine-color-red-5)'
            }
          />
          <Text fw={700} size="sm">
            {opts?.title}
          </Text>
        </Group>
      }
    >
      <Stack gap="md">
        <Text size="xs" c="dimmed" lh={1.6}>
          {opts?.message}
        </Text>
        <Group justify="flex-end" gap="xs">
          <Button variant="default" size="xs" disabled={loading} onClick={close}>
            {tr(lang, 'キャンセル', 'Cancel')}
          </Button>
          <Button
            size="xs"
            color={opts?.color || 'red'}
            loading={loading}
            onClick={handleConfirm}
          >
            {opts?.confirmLabel || tr(lang, '実行する', 'Confirm')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );

  return { askConfirm, confirmModal: modal };
}
