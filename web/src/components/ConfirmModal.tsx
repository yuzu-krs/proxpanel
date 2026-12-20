import React, { useState } from 'react';
import { Box, Button, Divider, Group, Modal, Stack, Text, ThemeIcon } from '@mantine/core';
import { AlertOctagon, AlertTriangle, CheckCircle2 } from 'lucide-react';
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

  const tone = opts?.color || 'red';
  const StatusIcon =
    tone === 'teal' ? CheckCircle2 : tone === 'yellow' ? AlertTriangle : AlertOctagon;

  const modal = (
    <Modal
      opened={Boolean(opts)}
      onClose={close}
      centered
      size={420}
      withCloseButton={!loading}
      overlayProps={{ backgroundOpacity: 0.65, blur: 3 }}
      styles={{
        content: {
          border: '1px solid var(--mantine-color-default-border)',
        },
        header: {
          paddingBottom: 10,
        },
      }}
      title={
        <Group gap={10} wrap="nowrap">
          <ThemeIcon size={28} radius="xs" variant="light" color={tone}>
            <StatusIcon size={15} />
          </ThemeIcon>
          <Text fw={700} size="sm" lh={1.3}>
            {opts?.title}
          </Text>
        </Group>
      }
    >
      <Stack gap="sm">
        <Box pl={38}>
          <Text size="xs" c="dimmed" lh={1.65}>
            {opts?.message}
          </Text>
        </Box>
        <Divider mt={4} />
        <Group justify="flex-end" gap={8}>
          <Button variant="default" size="xs" disabled={loading} onClick={close}>
            {tr(lang, 'キャンセル', 'Cancel')}
          </Button>
          <Button size="xs" color={tone} loading={loading} onClick={handleConfirm}>
            {opts?.confirmLabel || tr(lang, '実行する', 'Confirm')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );

  return { askConfirm, confirmModal: modal };
}
