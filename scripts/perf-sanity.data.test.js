/**
 * Phase 12 performance sanity helper (implementation plan §14).
 *
 * Run through `node scripts/perf-sanity.mjs` (or the Jest data project with
 * `--testMatch` pointed at this file).
 * It applies the exact committed migrations, seeds 20,000 entries across the
 * preset categories and 25 months plus budget versions, and measures the real
 * service/repository queries used by Today, History, Budgets, and budget advice.
 * This is a reproducible local sanity check, not a CI timing gate.
 */
import { expect, test } from '@jest/globals';
import { categoryTarget, OVERALL_TARGET } from '@/domain/budgets';
import { createServiceEnv } from '../tests/data/services/helpers';

const ENTRY_COUNT = 20_000;
const FIRST_MONTH = 202801;
const LAST_MONTH = 203001;

const PRESET_EXPENSE_CATEGORY_IDS = [
  'preset_expense_food_drink',
  'preset_expense_groceries',
  'preset_expense_transport',
  'preset_expense_rent_housing',
  'preset_expense_bills_utilities',
  'preset_expense_mobile_internet',
  'preset_expense_health',
  'preset_expense_education',
  'preset_expense_shopping',
  'preset_expense_entertainment',
  'preset_expense_family_gifts',
  'preset_expense_travel',
  'preset_expense_other',
];

const PRESET_INCOME_CATEGORY_IDS = [
  'preset_income_salary',
  'preset_income_business',
  'preset_income_freelance',
  'preset_income_allowance',
  'preset_income_gifts',
  'preset_income_other',
];

function monthKeys() {
  const months = [];
  const firstYear = Math.floor(FIRST_MONTH / 100);
  const firstMonth = FIRST_MONTH % 100;
  const lastYear = Math.floor(LAST_MONTH / 100);
  const lastMonth = LAST_MONTH % 100;
  for (let year = firstYear; year <= lastYear; year += 1) {
    const start = year === firstYear ? firstMonth : 1;
    const end = year === lastYear ? lastMonth : 12;
    for (let month = start; month <= end; month += 1) {
      months.push(year * 100 + month);
    }
  }
  return months;
}

function daysInMonth(monthKey) {
  const year = Math.floor(monthKey / 100);
  const month = monthKey % 100;
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function pad(value, width) {
  return String(value).padStart(width, '0');
}

/** Deterministic LCG so every run seeds identical data. */
function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function seed(env, random) {
  const months = monthKeys();
  env.raw.run(
    "UPDATE app_settings SET onboarding_completed_at = '2028-01-01T00:00:00.000Z', tracking_started_on = '2028-01-01', updated_at = '2030-01-01T00:00:00.000Z'",
  );

  const insertEntry = env.raw.prepare(
    `INSERT INTO entries
      (id, kind, amount_minor, category_id, note, occurred_on, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  env.raw.run('BEGIN');
  try {
    for (let index = 0; index < ENTRY_COUNT; index += 1) {
      const monthKey = months[index % months.length];
      const year = Math.floor(monthKey / 100);
      const month = monthKey % 100;
      const maxDay = daysInMonth(monthKey);
      const day = 1 + Math.floor(random() * maxDay);
      const occurredOn = `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
      const isIncome = index % 10 === 0;
      const categoryId = isIncome
        ? PRESET_INCOME_CATEGORY_IDS[index % PRESET_INCOME_CATEGORY_IDS.length]
        : PRESET_EXPENSE_CATEGORY_IDS[index % PRESET_EXPENSE_CATEGORY_IDS.length];
      const amountMinor = isIncome
        ? 10_000_000 + Math.floor(random() * 40_000_000)
        : 1_000 + Math.floor(random() * 250_000);
      const note = index % 5 === 0 ? `perf note ${index}` : null;
      const createdAt = '2030-01-01T10:00:00.000Z';
      insertEntry.run([
        `perf-entry-${pad(index, 6)}`,
        isIncome ? 'income' : 'expense',
        amountMinor,
        categoryId,
        note,
        occurredOn,
        createdAt,
        createdAt,
      ]);
    }
    env.raw.run('COMMIT');
  } catch (error) {
    env.raw.run('ROLLBACK');
    throw error;
  } finally {
    insertEntry.free();
  }

  const insertBudget = env.raw.prepare(
    `INSERT INTO budget_versions
      (id, target_key, scope, category_id, effective_from_month, amount_minor, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const nowUtc = '2030-01-01T10:00:00.000Z';
  let versionCounter = 0;
  const insertVersion = (targetKey, scope, categoryId, month, amountMinor) => {
    insertBudget.run([
      `perf-budget-${pad(versionCounter, 4)}`,
      targetKey,
      scope,
      categoryId,
      month,
      amountMinor,
      nowUtc,
      nowUtc,
    ]);
    versionCounter += 1;
  };
  try {
    const overallMonths = [
      [202801, 5_500_000],
      [202901, 6_000_000],
      [202907, 6_500_000],
      [203001, 7_000_000],
    ];
    for (const [month, amount] of overallMonths) {
      insertVersion('overall', 'overall', null, month, amount);
    }
    const categoryBudgets = [
      ['preset_expense_food_drink', 1_000_000],
      ['preset_expense_transport', 300_000],
      ['preset_expense_health', 250_000],
      ['preset_expense_shopping', 500_000],
    ];
    for (const [categoryId, amount] of categoryBudgets) {
      insertVersion(categoryId, 'category', categoryId, 202801, amount);
      insertVersion(categoryId, 'category', categoryId, 202901, Math.round(amount * 1.1));
      insertVersion(categoryId, 'category', categoryId, 203001, Math.round(amount * 1.2));
    }
  } finally {
    insertBudget.free();
  }
  return versionCounter;
}

async function measure(label, iterations, action) {
  const timings = [];
  let lastValue;
  for (let attempt = 0; attempt < iterations; attempt += 1) {
    const started = process.hrtime.bigint();
    const result = await action();
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1_000_000;
    if (!result.ok) {
      throw new Error(`${label} failed: ${result.error.kind}`);
    }
    lastValue = result.value;
    timings.push(elapsedMs);
  }
  const sorted = [...timings].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  return { label, timings, median, lastValue };
}

function roundMs(value) {
  return Math.round(value * 100) / 100;
}

test('seeds 20,000 entries and reports query timings', async () => {
  const env = await createServiceEnv();
  try {
    const random = createRandom(20261218);
    const seedStarted = process.hrtime.bigint();
    const budgetVersionCount = seed(env, random);
    const seedMs = Number(process.hrtime.bigint() - seedStarted) / 1_000_000;

    const results = [];
    results.push(
      await measure('Today view (entries + totals + categories)', 3, () =>
        env.services.entries.getTodayView({ source: 'today', trigger: 'screen_load' }),
      ),
    );
    results.push(
      await measure('History current month (all)', 3, () =>
        env.services.entries.getHistoryView({
          monthKey: 203001,
          source: 'history',
          trigger: 'screen_load',
        }),
      ),
    );
    results.push(
      await measure('History current month (expenses, Food & Drink)', 3, () =>
        env.services.entries.getHistoryView({
          monthKey: 203001,
          kind: 'expense',
          categoryId: 'preset_expense_food_drink',
          source: 'history',
          trigger: 'screen_load',
        }),
      ),
    );
    results.push(
      await measure('Budgets this month (current budgets + rows)', 3, () =>
        env.services.budgets.getThisMonthView({
          source: 'budgets',
          trigger: 'screen_load',
        }),
      ),
    );
    results.push(
      await measure('Budget editor + advice (overall, 3 complete months)', 3, () =>
        env.services.budgets.getBudgetEditorView({
          target: OVERALL_TARGET,
          source: 'budgets',
          trigger: 'screen_load',
        }),
      ),
    );
    results.push(
      await measure('Budget editor + advice (Food & Drink category)', 3, () =>
        env.services.budgets.getBudgetEditorView({
          target: categoryTarget('preset_expense_food_drink'),
          source: 'budgets',
          trigger: 'screen_load',
        }),
      ),
    );
    results.push(
      await measure('Budgets history (overall, 6+ complete months)', 3, () =>
        env.services.budgets.getBudgetHistoryView({
          target: OVERALL_TARGET,
          source: 'budgets',
          trigger: 'screen_load',
        }),
      ),
    );

    const todayView = results[0].lastValue;
    const historyView = results[1].lastValue;
    const thisMonthView = results[3].lastValue;
    const editorView = results[4].lastValue;
    expect(todayView.totals.spent).toBeGreaterThan(0);
    expect(historyView.summary.spent).toBeGreaterThan(0);
    expect(thisMonthView.hasAnyBudget).toBe(true);
    expect(editorView.advice.status).toBe('awaiting_amount');

    console.log(
      `Perf sanity: ${ENTRY_COUNT} entries across ${monthKeys().length} months, ${budgetVersionCount} budget versions, seed ${roundMs(seedMs)} ms`,
    );
    for (const result of results) {
      console.log(
        `  ${result.label}: median ${roundMs(result.median)} ms (runs: ${result.timings
          .map(roundMs)
          .join(', ')} ms)`,
      );
    }
  } finally {
    env.close();
  }
}, 120_000);
