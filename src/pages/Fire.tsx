import { useEffect, useMemo, useState } from 'react';
import { api, useApi } from '../lib/api';
import { money, pct } from '../lib/format';
import { setState, toast, useSettings } from '../lib/store';
import { PageHead } from '../components/Layout';
import { Field, Loading, Stat } from '../components/ui';
import { LineChart, Legend } from '../charts/LineChart';
import type { Summary } from '../lib/types';

export default function Fire() {
  const settings = useSettings();
  const summary = useApi<Summary>('/portfolio/summary?range=1Y');
  const [f, setF] = useState(settings.fire);
  const [start, setStart] = useState<number | null>(null);
  useEffect(() => {
    if (summary.data && start === null) setStart(Math.round(summary.data.totals.netWorth + summary.data.totals.liabilities));
  }, [summary.data, start]);
  const cur = settings.baseCurrency;
  const set = (k: keyof typeof f, v: number | null) => setF({ ...f, [k]: v });

  const plan = useMemo(() => {
    const target = f.withdrawalRate > 0 ? f.annualExpenses / f.withdrawalRate : Infinity;
    const real = (1 + f.expectedReturn) / (1 + f.inflation) - 1;
    const months: number[] = [];
    let v = start ?? 0;
    let reached: number | null = v >= target ? 0 : null;
    const yearly: number[] = [v];
    for (let m = 1; m <= 50 * 12; m++) {
      v = v * Math.pow(1 + real, 1 / 12) + f.monthlySavings;
      months.push(v);
      if (reached === null && v >= target) reached = m;
      if (m % 12 === 0) yearly.push(v);
    }
    // Coast FIRE: what you need today to reach the target by 65 with no more saving.
    const yearsTo65 = f.currentAge ? Math.max(0, 65 - f.currentAge) : 30;
    const coast = target / Math.pow(1 + real, yearsTo65);
    return { target, real, reached, yearly, coast, yearsTo65 };
  }, [f, start]);

  const save = async () => {
    try {
      const r = await api<{ settings: any }>('/settings', { method: 'PUT', body: { fire: f } });
      setState((s) => ({ user: s.user ? { ...s.user, settings: r.settings } : s.user }));
      toast('Plan saved');
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  if (summary.loading || start === null) return <Loading rows={6} />;
  const years = plan.reached === null ? null : plan.reached / 12;
  const now = new Date().getFullYear();
  const horizon = Math.min(50, Math.max(15, Math.ceil((years ?? 30) * 1.4)));
  const dates = Array.from({ length: horizon + 1 }, (_, i) => `${now + i}-12-31`);
  return (
    <div className="page">
      <PageHead
        title="FIRE calculator"
        intro="When could your investments pay for your life? In today’s money: growth is after inflation, so the target stays what your expenses cost now."
        tools={
          <button className="btn" onClick={save}>
            Save these numbers
          </button>
        }
      />
      <div className="stats">
        <Stat label="Target" value={money(plan.target, cur, { digits: 0 })} note={`${pct(f.withdrawalRate, 1)} of it covers your spending`} />
        <Stat label="You have" value={money(start, cur, { digits: 0 })} note={`${pct(Math.min(1, start / plan.target), 1)} of the target`} />
        <Stat
          label="Reached in"
          value={years === null ? 'Over 50 years' : years === 0 ? 'Already there' : `${Math.floor(years)} y ${Math.round((years % 1) * 12)} m`}
          note={years !== null && years > 0 ? `around ${now + Math.ceil(years)}${f.currentAge ? `, at ${f.currentAge + Math.ceil(years)}` : ''}` : undefined}
        />
        <Stat label="Coast number" value={money(plan.coast, cur, { digits: 0 })} help="What you would need invested today to reach the target by 65 without saving more." note={start >= plan.coast ? 'You are past it' : `${money(plan.coast - start, cur, { digits: 0 })} to go`} />
      </div>
      <div className="grid-2">
        <section className="section">
          <LineChart
            dates={dates}
            series={[
              { id: 'p', label: 'Projected investments', values: plan.yearly.slice(0, horizon + 1), color: 'var(--series-1)', area: true },
              { id: 't', label: 'Target', values: dates.map(() => plan.target), color: 'var(--series-2)', dashed: true }
            ]}
            height={300}
            yFormat={(v) => money(v, cur, { compact: true, force: true })}
            tipFormat={(v) => money(v, cur, { digits: 0, force: true })}
            ariaLabel="Projected investments against your FIRE target"
          />
          <Legend items={[{ label: 'Projected investments', color: 'var(--series-1)' }, { label: 'Target', color: 'var(--series-2)', dashed: true }]} />
        </section>
        <div className="form-grid" style={{ alignContent: 'start' }}>
          <Field label="Starting amount" hint="Your net worth before debts, from your portfolio." className="span-2">
            <input className="input num" inputMode="decimal" value={start} onChange={(e) => setStart(Number(e.target.value) || 0)} />
          </Field>
          <Field label="Yearly spending">
            <input className="input num" inputMode="decimal" value={f.annualExpenses} onChange={(e) => set('annualExpenses', Number(e.target.value) || 0)} />
          </Field>
          <Field label="Saved each month">
            <input className="input num" inputMode="decimal" value={f.monthlySavings} onChange={(e) => set('monthlySavings', Number(e.target.value) || 0)} />
          </Field>
          <Field label="Expected return, %/year">
            <input className="input num" inputMode="decimal" value={+(f.expectedReturn * 100).toFixed(2)} onChange={(e) => set('expectedReturn', (Number(e.target.value) || 0) / 100)} />
          </Field>
          <Field label="Inflation, %/year">
            <input className="input num" inputMode="decimal" value={+(f.inflation * 100).toFixed(2)} onChange={(e) => set('inflation', (Number(e.target.value) || 0) / 100)} />
          </Field>
          <Field label="Withdrawal rate, %" hint="4% is the common rule of thumb.">
            <input className="input num" inputMode="decimal" value={+(f.withdrawalRate * 100).toFixed(2)} onChange={(e) => set('withdrawalRate', (Number(e.target.value) || 0) / 100)} />
          </Field>
          <Field label="Your age (optional)">
            <input className="input num" inputMode="numeric" value={f.currentAge ?? ''} onChange={(e) => set('currentAge', e.target.value ? Number(e.target.value) : null)} />
          </Field>
          <p className="small faint span-2">Real return used: {pct(plan.real, 2)} a year. Projections are arithmetic, not a forecast.</p>
        </div>
      </div>
    </div>
  );
}
