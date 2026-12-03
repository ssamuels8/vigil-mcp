// Explicit local reports; no automatic model calls or settings changes.
import { weeklyReport, renderWeekly, firstAction, renderLevers } from './reports.ts';
import { analyzeLevers } from './levers.ts';
import { saveAnalysis } from './cold.ts';
import { config } from './config.ts';
import { readFileSync } from 'node:fs';
import { scanHistory } from './usage.ts';
import {
  applyChoice,
  applyProjects,
  describe,
  queueHint,
  readState,
  settingsPath,
  switchOff,
  switchOn,
} from './autocompact.ts';
import { chooseByProject, chooseWindow } from './optimal.ts';
import { audit, renderAudit } from './audit.ts';
import { createPlan } from './plans.ts';
import { baselineResult, rememberBaseline, baselineGrowth } from './baseline-result.ts';
import { doctor } from './doctor.ts';
import { saveHandoff } from './handoff.ts';
import { readLedger, type Entry } from './store.ts';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const CHARS_PER_TOKEN = 4;

export function summarize(entries: Entry[], now = Date.now()) {
  const recent = entries.filter((e) => now >= Date.parse(e.t) && now - Date.parse(e.t) <= WEEK_MS);
  let keptChars = 0;
  let outlines = 0;
  let rangeReads = 0;
  const served = new Set<string>();
  const followed = new Set<string>();
  let trims = 0;
  let refetches = 0;
  for (const e of recent) {
    if (e.kind === 'trim') {
      trims++;
      keptChars += e.raw - e.delivered;
      continue;
    }
    if (e.kind === 'refetch') {
      refetches++; // the agent went back to a saved output: that comes off the saving
      keptChars -= e.chars;
      continue;
    }
    const key = `${e.session}\0${e.file}`;
    if (e.kind === 'outline') {
      outlines++;
      served.add(key);
      keptChars += e.full - e.delivered;
    } else {
      rangeReads++;
      followed.add(key);
      keptChars -= e.chars; // follow-up body reads come off the saving: the number is net
    }
  }
  return {
    tokensKept: Math.round(keptChars / CHARS_PER_TOKEN),
    outlines,
    rangeReads,
    trims,
    refetches,
    /** Share of outlined files that were followed by at least one body read in the same session. */
    followUpRate: served.size ? followed.size / served.size : 0,
  };
}

function parseCommand(): string {
  const command = process.argv[2] ?? 'kept';
  const allowed: Record<string, string[]> = {
    kept: ['--json'],
    first: [],
    levers: ['--json', '--save'],
    doctor: ['--json', '--results', '--save-baseline', '--before-results'],
    audit: [
      '--json',
      '--all',
      '--plan',
      '--include-project',
      '--include-copies',
      '--measurements',
      '--skill-budget-chars',
    ],
    handoff: ['--json'],
    auto: ['on', 'off', '--json', '--background', '--dry-run'],
    '--json': [],
  };
  if (!Object.hasOwn(allowed, command)) throw new Error('Unknown command');
  for (let i = 3; i < process.argv.length; i++) {
    const flag = process.argv[i];
    if (!allowed[command].includes(flag)) throw new Error('Unknown option');
    if (
      ['--results', '--before-results', '--measurements', '--skill-budget-chars'].includes(flag) &&
      (!process.argv[++i] || process.argv[i].startsWith('--'))
    )
      throw new Error('Missing results file');
  }
  if (
    (process.argv.includes('--save-baseline') && !process.argv.includes('--results')) ||
    (process.argv.includes('--include-project') && !process.argv.includes('--plan'))
  )
    throw new Error('Missing required option');
  return command;
}
function runDoctor(): void {
  const at = process.argv.indexOf('--results');
  if (at >= 0) {
    const beforeIndex = process.argv.indexOf('--before-results');
    const before = beforeIndex < 0 ? 57540 : baselineResult(process.argv[beforeIndex + 1]).current;
    const r = { ...baselineResult(process.argv[at + 1], 'normal', before) };
    const growth = baselineGrowth(r.current);
    if (process.argv.includes('--save-baseline')) rememberBaseline(r);
    console.log(
      process.argv.includes('--json')
        ? JSON.stringify({ ...r, ...growth })
        : `Before ${r.before}; after ${r.current} first-request tokens (${r.samples} samples). Includes tiny prompt; not subscription savings.${growth.grownAgain ? ' Setup has grown again since its lowest saved baseline.' : ''}`,
    );
    return;
  }
  const d = doctor();
  console.log(
    process.argv.includes('--json')
      ? JSON.stringify(d)
      : Object.entries(d)
          .map(([k, v]) => `${k}: ${v}`)
          .join('\n'),
  );
  if (!d.nodeSupported || !d.hooksPackaged || !d.ledgerWritable || !d.settingsValid)
    process.exitCode = 1;
  return;
}
async function runAudit(): Promise<void> {
  const measurementIndex = process.argv.indexOf('--measurements');
  const budgetIndex = process.argv.indexOf('--skill-budget-chars');
  const a = await audit(undefined, undefined, {
    measurements: measurementIndex < 0 ? undefined : process.argv[measurementIndex + 1],
    skillBudgetChars: budgetIndex < 0 ? undefined : Number(process.argv[budgetIndex + 1]),
  });
  if (process.argv.includes('--plan')) {
    const p = createPlan(
      a,
      process.argv.includes('--include-project'),
      process.argv.includes('--include-copies'),
    );
    console.log(
      process.argv.includes('--json')
        ? JSON.stringify(p)
        : `${p.items} items; scripts prepared, not run.\nApply: ${p.command}\nUndo: ${p.undoCommand}\n${p.note}`,
    );
  } else
    console.log(
      process.argv.includes('--json')
        ? JSON.stringify(a)
        : renderAudit(a, process.argv.includes('--all')),
    );
  return;
}
function runHandoff(): void {
  const h = saveHandoff(JSON.parse(readFileSync(0, 'utf8')));
  console.log(
    process.argv.includes('--json')
      ? JSON.stringify(h)
      : `Saved handoff: ${h.path}\nNew session: paste the text below (no file permission needed).\n${h.paste}`,
  );
  return;
}
/** Work out the best auto-compact window and set it; `off` restores what was there before. */
async function runAuto(): Promise<void> {
  const has = (flag: string) => process.argv.includes(flag);
  let state;
  if (has('off')) state = switchOff();
  else {
    if (has('on')) switchOn();
    if (!config().auto && !has('on')) {
      console.log('Vigil auto-compact is disabled in config.json ("auto": false).');
      return;
    }
    const history = await scanHistory();
    const before = readState();
    const choice = chooseWindow(history, before.applied);
    const projects = chooseByProject(
      history,
      choice,
      new Map(Object.entries(before.projects).map(([folder, record]) => [folder, record.applied])),
    ).map((p) => ({ folder: p.folder, window: p.choice.window }));
    if (has('--dry-run')) {
      console.log(
        has('--json')
          ? JSON.stringify({ ...choice, projects: projects.length })
          : `${describe({ ...readState(), choice })}\nProjects that would get their own window: ${projects.length}`,
      );
      return;
    }
    state = applyChoice(choice);
    // Projects follow only while the main setting is ours to manage.
    state = applyProjects(state.applied === null ? [] : projects);
    // Same daily step: one line, once ever, if unused agents weigh on every turn.
    if (has('--background') && settingsPath()) queueHint((await audit()).unusedAgents);
  }
  if (has('--background')) return;
  // Folder names stay out of the output: only how many projects have their own window.
  console.log(
    has('--json')
      ? JSON.stringify({ ...state, projects: Object.keys(state.projects).length })
      : describe(state),
  );
}
async function runKept(command: string): Promise<void> {
  const s = summarize(readLedger());
  // Legacy --json stays cheap for the experiment harness.
  if (command === '--json') {
    console.log(JSON.stringify(s));
    return;
  }
  const report = weeklyReport(await scanHistory());
  console.log(
    process.argv.includes('--json')
      ? JSON.stringify({ ...report, estimated: s })
      : renderWeekly(report),
  );
}
export async function runCli(): Promise<void> {
  if (process.env.VIGIL_MCP_DISABLED === '1' || !config().enabled) return;
  const command = parseCommand();
  if (command === 'first') {
    console.log(firstAction(analyzeLevers(await scanHistory())));
    return;
  }
  if (command === 'levers') {
    const analysis = analyzeLevers(await scanHistory());
    if (process.argv.includes('--save')) saveAnalysis(analysis);
    console.log(
      process.argv.includes('--json') ? JSON.stringify(analysis) : renderLevers(analysis),
    );
    return;
  }
  if (command === 'auto') return runAuto();
  if (command === 'doctor') return runDoctor();
  if (command === 'audit') return runAudit();
  if (command === 'handoff') return runHandoff();
  return runKept(command);
}

const isMain = process.argv[1] && /cli\.(ts|js)$/.test(process.argv[1]);
if (isMain)
  runCli().catch(() => {
    const message =
      'Vigil command unavailable; check options, local files and storage permissions. Claude settings were not changed.';
    if (process.argv.includes('--json')) console.log(JSON.stringify({ error: message }));
    else console.error(message);
    process.exitCode = 1;
  });
