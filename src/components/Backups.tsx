import { api, useApi } from '../lib/api';
import { ago } from '../lib/format';
import { toast } from '../lib/store';
import { ErrorNote, Field, Icon, Loading, Notice } from './ui';
import { BACKUP_SCHEDULES, MAX_BACKUPS, type BackupSettings, type BackupStatus } from '../../shared/backup';

const KEEP_CHOICES = [1, 2, 3, 5, 7, 14, 30, MAX_BACKUPS];
const megabytes = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;

/** Backup schedule, for the admin. */
export function Backups() {
  const { data, error, reload } = useApi<BackupStatus>('/backup');
  if (error) return <ErrorNote error={error} retry={reload} />;
  if (!data) return <Loading rows={2} />;

  const send = async (method: 'PUT' | 'POST', body: Partial<BackupSettings>, message: string) => {
    try {
      await api('/backup', { method, body });
      toast(message);
    } catch (e: any) {
      toast(e.message, 'error');
    }
    reload();
  };
  const changeKeep = (keep: number) => {
    const extra = data.backups.length - keep;
    if (extra > 0 && !confirm(`This deletes the ${extra === 1 ? 'oldest backup' : `${extra} oldest backups`}. Continue?`)) return;
    send('PUT', { keep }, 'Backup settings saved');
  };
  const [newest] = data.backups;

  return (
    <section className="section">
      <h2>Backups</h2>
      <p className="muted">
        Copies of the whole database: every user’s accounts, activities, settings and logins. They are saved in the <code>backups</code> folder inside the app’s data folder, on the same
        disk as the app, so download one now and then and keep it somewhere private.
      </p>
      {data.error && <Notice kind="error">The last backup failed. {data.error}</Notice>}
      <div className="form-grid">
        <Field label="Back up">
          <select className="select" value={data.schedule} onChange={(e) => send('PUT', { schedule: e.target.value as BackupSettings['schedule'] }, 'Backup settings saved')}>
            {BACKUP_SCHEDULES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Backups to keep" hint="Older ones are deleted.">
          <select className="select" value={data.keep} onChange={(e) => changeKeep(Number(e.target.value))}>
            {[...new Set([...KEEP_CHOICES, data.keep])]
              .sort((a, b) => a - b)
              .map((n) => (
                <option key={n}>{n}</option>
              ))}
          </select>
        </Field>
      </div>
      <p className="small">
        {newest ? `${data.backups.length} saved. The newest is from ${ago(Date.parse(newest.createdAt))} (${megabytes(newest.size)}).` : 'No backups yet.'}
      </p>
      <div className="row">
        <button className="btn" onClick={() => send('POST', {}, 'Backup saved')}>
          Back up now
        </button>
        {newest && (
          <a className="btn" href="/api/backup/latest">
            <Icon name="download" size={16} /> Download the newest
          </a>
        )}
      </div>
    </section>
  );
}
