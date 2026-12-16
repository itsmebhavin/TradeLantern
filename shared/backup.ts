export const BACKUP_SCHEDULES = [
  { id: 'off', label: 'Never', days: null },
  { id: 'daily', label: 'Every day', days: 1 },
  { id: 'weekly', label: 'Every week', days: 7 },
  { id: 'monthly', label: 'Every month', days: 30 }
] as const;

export interface BackupSettings {
  schedule: (typeof BACKUP_SCHEDULES)[number]['id'];
  /** How many backups to keep; older ones are deleted. */
  keep: number;
}

export interface BackupStatus extends BackupSettings {
  /** Newest first. */
  backups: { name: string; size: number; createdAt: string }[];
  error: string | null;
}

export const DEFAULT_BACKUP: BackupSettings = { schedule: 'weekly', keep: 3 };
export const MAX_BACKUPS = 60;
