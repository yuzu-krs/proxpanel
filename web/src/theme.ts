import {
  ActionIcon,
  Badge,
  Button,
  createTheme,
  Modal,
  NumberInput,
  Paper,
  PasswordInput,
  Select,
  Table,
  Tabs,
  Textarea,
  TextInput,
} from '@mantine/core';

export const panelTheme = createTheme({
  primaryColor: 'teal',
  primaryShade: { light: 7, dark: 6 },
  defaultRadius: 'xs',
  radius: {
    xs: '3px',
    sm: '4px',
    md: '4px',
    lg: '4px',
    xl: '6px',
  },
  fontFamily:
    '"Inter", "Noto Sans JP", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  fontFamilyMonospace:
    '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  headings: {
    fontFamily:
      '"Inter", "Noto Sans JP", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    fontWeight: '600',
  },
  colors: {
    dark: [
      '#e5e7eb',
      '#c2c6ce',
      '#8f95a2',
      '#5f6573',
      '#353942',
      '#252830',
      '#181a20',
      '#111317',
      '#0c0e11',
      '#08090b',
    ],
  },
  components: {
    Paper: Paper.extend({
      defaultProps: {
        withBorder: true,
        radius: 'xs',
        shadow: 'none',
      },
    }),
    Button: Button.extend({
      defaultProps: {
        size: 'xs',
        radius: 'xs',
      },
    }),
    ActionIcon: ActionIcon.extend({
      defaultProps: {
        radius: 'xs',
        variant: 'default',
      },
    }),
    Badge: Badge.extend({
      defaultProps: {
        radius: 'xs',
        size: 'sm',
        variant: 'light',
      },
      styles: {
        root: {
          letterSpacing: '0.03em',
          fontWeight: 600,
        },
      },
    }),
    TextInput: TextInput.extend({
      defaultProps: {
        size: 'xs',
        radius: 'xs',
      },
    }),
    PasswordInput: PasswordInput.extend({
      defaultProps: {
        size: 'xs',
        radius: 'xs',
      },
    }),
    NumberInput: NumberInput.extend({
      defaultProps: {
        size: 'xs',
        radius: 'xs',
      },
    }),
    Select: Select.extend({
      defaultProps: {
        size: 'xs',
        radius: 'xs',
      },
    }),
    Textarea: Textarea.extend({
      defaultProps: {
        size: 'xs',
        radius: 'xs',
      },
    }),
    Modal: Modal.extend({
      defaultProps: {
        radius: 'xs',
        centered: true,
        overlayProps: { backgroundOpacity: 0.65, blur: 1 },
      },
    }),
    Table: Table.extend({
      defaultProps: {
        verticalSpacing: 'xs',
        horizontalSpacing: 'sm',
        highlightOnHover: true,
      },
    }),
    Tabs: Tabs.extend({
      defaultProps: {
        radius: 'xs',
      },
    }),
  },
});
