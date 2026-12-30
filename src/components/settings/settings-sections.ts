import {
  Bell,
  CalendarClock,
  CalendarSync,
  Phone,
  Coins,
  Database,
  Kanban,
  FileText,
  Brush,
  Inbox,
  KeyRound,
  LayoutGrid,
  MessageCircle,
  Palette,
  PlugZap,
  Magnet,
  Mail,
  Shield,
  ShieldCheck,
  Smartphone,
  Tags,
  User,
  UsersRound,
  Zap,
  type LucideIcon,
} from 'lucide-react';

/**
 * Settings information architecture for the redesigned page.
 *
 * The flat tab strip became a grouped left rail with a new Overview
 * landing. The URL query param stays `?tab=` (deep-linkable, and it
 * keeps the existing links in sidebar.tsx / header.tsx working) — we
 * just map the old values onto the new sections.
 */
export const SETTINGS_SECTIONS = [
  'overview',
  'profile',
  'security',
  'appearance',
  'notifications',
  'app',
  'booking',
  'calendars',
  'branding',
  'whatsapp',
  'messenger',
  'email',
  'calling',
  'templates',
  'quick-replies',
  'inbox',
  'fields',
  'deals',
  'lead-stages',
  'lead-sources',
  'data-sources',
  'members',
  'roles',
  'api',
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export const DEFAULT_SECTION: SettingsSection = 'overview';

/** Rail grouping. `adminOnly` items are hidden for non-admins. */
export interface SectionMeta {
  id: SettingsSection;
  label: string;
  icon: LucideIcon;
  group: 'top' | 'account' | 'workspace';
}

export const SECTION_META: Record<SettingsSection, SectionMeta> = {
  overview: { id: 'overview', label: 'Overview', icon: LayoutGrid, group: 'top' },
  profile: { id: 'profile', label: 'Your profile', icon: User, group: 'account' },
  security: { id: 'security', label: 'Login & security', icon: Shield, group: 'account' },
  appearance: { id: 'appearance', label: 'Appearance', icon: Palette, group: 'account' },
  notifications: { id: 'notifications', label: 'Notifications', icon: Bell, group: 'account' },
  app: { id: 'app', label: 'Install app', icon: Smartphone, group: 'account' },
  booking: { id: 'booking', label: 'Booking page', icon: CalendarClock, group: 'account' },
  calendars: { id: 'calendars', label: 'Calendar sync', icon: CalendarSync, group: 'account' },
  branding: { id: 'branding', label: 'Branding', icon: Brush, group: 'workspace' },
  whatsapp: { id: 'whatsapp', label: 'WhatsApp', icon: PlugZap, group: 'workspace' },
  messenger: { id: 'messenger', label: 'Messenger', icon: MessageCircle, group: 'workspace' },
  email: { id: 'email', label: 'Email', icon: Mail, group: 'workspace' },
  calling: { id: 'calling', label: 'Calling', icon: Phone, group: 'workspace' },
  templates: { id: 'templates', label: 'Templates', icon: FileText, group: 'workspace' },
  'quick-replies': { id: 'quick-replies', label: 'Quick replies', icon: Zap, group: 'workspace' },
  inbox: { id: 'inbox', label: 'Inbox', icon: Inbox, group: 'workspace' },
  fields: { id: 'fields', label: 'Fields & tags', icon: Tags, group: 'workspace' },
  deals: { id: 'deals', label: 'Deals & currency', icon: Coins, group: 'workspace' },
  'lead-stages': { id: 'lead-stages', label: 'Lead stages', icon: Kanban, group: 'workspace' },
  'lead-sources': { id: 'lead-sources', label: 'Lead sources', icon: Magnet, group: 'workspace' },
  'data-sources': { id: 'data-sources', label: 'Data sources', icon: Database, group: 'workspace' },
  members: { id: 'members', label: 'Team members', icon: UsersRound, group: 'workspace' },
  roles: { id: 'roles', label: 'Roles & permissions', icon: ShieldCheck, group: 'workspace' },
  api: { id: 'api', label: 'API keys', icon: KeyRound, group: 'workspace' },
};

export const RAIL_GROUPS: { label: string | null; group: SectionMeta['group'] }[] = [
  { label: null, group: 'top' },
  { label: 'Account', group: 'account' },
  { label: 'Workspace', group: 'workspace' },
];

function isSection(value: string | null): value is SettingsSection {
  return !!value && (SETTINGS_SECTIONS as readonly string[]).includes(value);
}

/**
 * Resolve a raw `?tab=` value to a section. Legacy tabs from the old
 * flat layout collapse onto their new home (Tags + Custom fields → the
 * merged "Fields & tags" section). Anything unknown falls back to the
 * Overview landing.
 */
export function resolveSection(raw: string | null): SettingsSection {
  if (raw === 'tags' || raw === 'custom-fields') return 'fields';
  if (isSection(raw)) return raw;
  return DEFAULT_SECTION;
}
