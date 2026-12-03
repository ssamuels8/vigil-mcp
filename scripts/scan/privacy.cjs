// History scanners must never expose an error path, command word, or custom tool name.
const fail = () => {
  console.error('History scan unavailable; no private content printed.');
  process.exit(1);
};
process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);
const builtins = new Set([
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'Bash',
  'Grep',
  'Glob',
  'Task',
  'Agent',
  'Skill',
  'WebFetch',
  'WebSearch',
  'TodoWrite',
]);
exports.toolCategory = (name) =>
  builtins.has(name)
    ? name
    : typeof name === 'string' && name.startsWith('mcp__')
      ? 'MCP'
      : 'other';
const commands = new Set([
  'cat',
  'sed',
  'git',
  'rg',
  'grep',
  'find',
  'ls',
  'npm',
  'pnpm',
  'yarn',
  'node',
  'python',
  'python3',
  'pytest',
  'cargo',
  'go',
  'pip',
  'curl',
  'head',
  'tail',
  'wc',
]);
exports.commandCategory = (name) => (commands.has(name) ? name : 'other');
