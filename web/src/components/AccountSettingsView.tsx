import React, { useState } from 'react';
import { ActionIcon, Badge, Button, Code, CopyButton, Group, Modal, Paper, PasswordInput, Stack, Text, TextInput } from '@mantine/core';
import { Check, Copy, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../api';
import { dict, Lang, tr } from '../i18n';
import { User } from '../types';
import { useConfirmDialog } from './ConfirmModal';

interface AccountSettingsProps {
  lang: Lang;
  user: User;
  onUserUpdated: (user: User) => void;
  onPasswordChanged: () => void;
  notify: (message: string, isError?: boolean) => void;
}

export function AccountSettingsView({ dialog, ...props }: AccountSettingsProps & {
  dialog?: { opened: boolean; onClose: () => void };
}) {
  if (!dialog) return <AccountSettingsForm {...props} />;

  return (
    <Modal.Stack>
      <Modal
        {...dialog}
        stackId="account-settings"
        title={dict[props.lang].accountSettings}
        size="md"
        closeButtonProps={{ 'aria-label': tr(props.lang, '自分の設定を閉じる', 'Close My Settings') }}
      >
        <AccountSettingsForm {...props} confirmStackId="account-settings-confirm" />
      </Modal>
    </Modal.Stack>
  );
}

function AccountSettingsForm({ lang, user, onUserUpdated, onPasswordChanged, notify, confirmStackId }: AccountSettingsProps & {
  confirmStackId?: string;
}) {
  const { askConfirm, confirmModal } = useConfirmDialog(lang, confirmStackId);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [totpSecret, setTotpSecret] = useState('');
  const [totpUri, setTotpUri] = useState('');
  const [totpVerifyCode, setTotpVerifyCode] = useState('');
  const [totpDisablePw, setTotpDisablePw] = useState('');

  return (
    <Stack gap="md" maw={560}>
      <Paper p="md">
        <Text fw={600} size="sm" mb="xs">
          {tr(lang, 'パスワード変更', 'Change Password')}
        </Text>
        <PasswordInput
          mb="xs"
          autoComplete="current-password"
          placeholder={tr(lang, '現在のパスワード', 'Current password')}
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.currentTarget.value)}
        />
        <Group gap="xs">
          <PasswordInput
            style={{ flex: 1 }}
            autoComplete="new-password"
            minLength={8}
            placeholder={tr(
              lang,
              '新しいパスワード (8文字以上)',
              'New password (8+ characters)'
            )}
            value={newPassword}
            onChange={(e) => setNewPassword(e.currentTarget.value)}
          />
          <Button
            disabled={!currentPassword || newPassword.length < 8}
            onClick={() =>
              askConfirm({
                title: tr(lang, 'パスワードを変更しますか？', 'Change Password?'),
                message: tr(
                  lang,
                  '変更するとすべての端末からログアウトし、個人アクセストークンも失効します。',
                  'Changing your password signs you out on all devices and revokes your personal access tokens.'
                ),
                confirmLabel: tr(lang, '変更する', 'Update Password'),
                color: 'yellow',
                onConfirm: async () => {
                  try {
                    await apiFetch('/api/v1/auth/password', {
                      method: 'POST',
                      body: JSON.stringify({
                        current_password: currentPassword,
                        new_password: newPassword,
                      }),
                    });
                    onPasswordChanged();
                    notify(tr(lang, 'パスワードを更新しました。再ログインしてください。', 'Password updated. Sign in again.'));
                  } catch (ex: any) {
                    notify(ex.message, true);
                  }
                },
              })
            }
          >
            {tr(lang, '更新', 'Update')}
          </Button>
        </Group>
      </Paper>

      <Paper p="md">
        <Group justify="space-between" mb="xs">
          <Group gap={6}>
            <ShieldCheck size={15} color="var(--mantine-color-teal-5)" />
            <Text fw={600} size="sm">
              {tr(lang, '二要素認証 (TOTP 2FA)', 'Two-Factor Authentication (TOTP 2FA)')}
            </Text>
          </Group>
          <Badge color={user.totp_enabled ? 'teal' : 'gray'} variant="outline">
            {user.totp_enabled
              ? tr(lang, '有効', 'ENABLED')
              : tr(lang, '無効', 'DISABLED')}
          </Badge>
        </Group>

        {user.totp_enabled ? (
          <Stack gap="xs">
            <Text size="xs" c="dimmed">
              {tr(
                lang,
                '現在二要素認証が有効です。無効化する場合は現在のパスワードを入力してください。',
                '2FA is currently active. Enter your current password to disable it.'
              )}
            </Text>
            <Group gap="xs">
              <PasswordInput
                style={{ flex: 1 }}
                placeholder={tr(lang, '現在のパスワード', 'Current password')}
                value={totpDisablePw}
                onChange={(e) => setTotpDisablePw(e.currentTarget.value)}
              />
              <Button
                color="red"
                variant="outline"
                disabled={!totpDisablePw}
                onClick={() =>
                  askConfirm({
                    title: tr(
                      lang,
                      '二要素認証を無効化しますか？',
                      'Disable Two-Factor Authentication?'
                    ),
                    message: tr(
                      lang,
                      'TOTP ワンタイムコード保護を解除すると、パスワードのみでログイン可能になりセキュリティ強度が低下します。',
                      'Disabling TOTP 2FA allows sign-in with only your password and lowers account security.'
                    ),
                    confirmLabel: tr(lang, '無効化する', 'Disable 2FA'),
                    color: 'red',
                    onConfirm: async () => {
                      try {
                        const res = await apiFetch<{ user: User }>(
                          '/api/v1/auth/totp/disable',
                          {
                            method: 'POST',
                            body: JSON.stringify({ password: totpDisablePw }),
                          }
                        );
                        onUserUpdated(res.user);
                        setTotpDisablePw('');
                        notify(
                          tr(
                            lang,
                            '二要素認証を無効化しました',
                            'Two-factor authentication disabled'
                          )
                        );
                      } catch (ex: any) {
                        notify(ex.message, true);
                      }
                    },
                  })
                }
              >
                {tr(lang, '無効化', 'Disable')}
              </Button>
            </Group>
          </Stack>
        ) : totpSecret ? (
          <Stack gap="xs">
            <Text size="xs" c="dimmed">
              {tr(
                lang,
                '認証アプリ（Google Authenticator / 1Password / Authy）に以下のシークレットキーまたは URI を登録し、6桁コードを入力してください。',
                'Register the secret key or otpauth URI below in your authenticator app (Google Authenticator / 1Password / Authy) and enter the 6-digit code.'
              )}
            </Text>
            <Group gap={6}>
              <Code className="mono-num" fw={600}>
                {totpSecret}
              </Code>
              <CopyButton value={totpSecret}>
                {({ copied, copy }) => (
                  <ActionIcon size="xs" variant="subtle" onClick={copy}>
                    {copied ? <Check size={12} /> : <Copy size={12} />}
                  </ActionIcon>
                )}
              </CopyButton>
              <CopyButton value={totpUri}>
                {({ copied, copy }) => (
                  <Button size="compact-xs" variant="default" onClick={copy}>
                    {copied
                      ? tr(lang, 'URI コピー済み', 'URI Copied')
                      : tr(lang, 'otpauth URI コピー', 'Copy otpauth URI')}
                  </Button>
                )}
              </CopyButton>
            </Group>
            <Group gap="xs">
              <TextInput
                style={{ flex: 1 }}
                placeholder={tr(
                  lang,
                  '6桁確認コード (例: 123456)',
                  '6-digit code (e.g. 123456)'
                )}
                maxLength={6}
                value={totpVerifyCode}
                onChange={(e) => setTotpVerifyCode(e.currentTarget.value)}
                styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
              />
              <Button
                onClick={async () => {
                  try {
                    const res = await apiFetch<{ user: User }>('/api/v1/auth/totp/enable', {
                      method: 'POST',
                      body: JSON.stringify({ code: totpVerifyCode }),
                    });
                    onUserUpdated(res.user);
                    setTotpSecret('');
                    setTotpUri('');
                    setTotpVerifyCode('');
                    notify(
                      tr(
                        lang,
                        '二要素認証を有効化しました',
                        'Two-factor authentication enabled'
                      )
                    );
                  } catch (ex: any) {
                    notify(ex.message, true);
                  }
                }}
              >
                {tr(lang, '有効化を確定', 'Confirm & Enable')}
              </Button>
            </Group>
          </Stack>
        ) : (
          <Group justify="space-between">
            <Text size="xs" c="dimmed">
              {tr(
                lang,
                'RFC 6238 標準の認証アプリによる6桁ワンタイムパスワード保護を追加します。',
                'Protect your account with RFC 6238 6-digit one-time verification codes.'
              )}
            </Text>
            <Button
              variant="default"
              onClick={async () => {
                try {
                  const res = await apiFetch<{ secret: string; otpauth_uri: string }>(
                    '/api/v1/auth/totp/setup',
                    { method: 'POST' }
                  );
                  setTotpSecret(res.secret);
                  setTotpUri(res.otpauth_uri);
                } catch (ex: any) {
                  notify(ex.message, true);
                }
              }}
            >
              {tr(lang, 'セットアップ開始', 'Set Up 2FA')}
            </Button>
          </Group>
        )}
      </Paper>
      {confirmModal}
    </Stack>
  );
}
