#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { COMMANDS, allowedOptions, getGlobalOptions, makeContext } from './cli/commands.mjs';
import { displayPath } from './cli/files.mjs';
import { UsageError } from './cli/errors.mjs';
import { renderText } from './cli/view.mjs';

const HELP_OPTION = { name: 'help', type: 'boolean', short: 'h', description: 'Show help' };

function optionSchema(command) {
  const schema = Object.fromEntries([...getGlobalOptions(), ...(COMMANDS[command]?.options ?? []), HELP_OPTION].map((o) => [
    o.name,
    {
      type: o.type,
      ...(o.short ? { short: o.short } : {}),
      ...(o.multiple ? { multiple: true } : {}),
    },
  ]));
  if (command === 'search') schema.category.multiple = true;
  return schema;
}

function usage(command = null) {
  const header = [
    'PennyPal — personal expense tracker',
    '',
    'Usage:',
    '  node scripts/expense-cli.mjs <command> [options]',
    '  npm run <summary|weekly|monthly|insights> -- [options]',
    '',
    'Commands:',
    ...Object.entries(COMMANDS).map(([name, spec]) => `  ${name.padEnd(12)} ${spec.summary}`),
    '',
    'Global options:',
    '  --file PATH       Input data file; add/seed use this as their output when appropriate',
    '  --today DATE      Override today (YYYY-MM-DD)',
    '  --format FORMAT   text (default), json, or markdown (weekly/monthly only)',
    '  -h, --help        Show help',
    '',
    'Examples:',
    '  npm run seed',
    '  npm run summary',
    '  npm run weekly -- --week 2026-12-07',
    '  npm run monthly -- --month 2026-11 --format markdown',
    '  node scripts/expense-cli.mjs search --category groceries --min 20 --sort amount',
    '  node scripts/expense-cli.mjs add --amount 12.50 --category dining --note lunch',
    '  node scripts/expense-cli.mjs reports',
  ];
  if (!command || !COMMANDS[command]) return `${header.join('\n')}\n`;
  const spec = COMMANDS[command];
  return [
    `PennyPal — ${spec.summary}`,
    '',
    `Usage: node scripts/expense-cli.mjs ${command} [options]`,
    '',
    'Options:',
    ...[...getGlobalOptions(), ...(spec.options ?? []), HELP_OPTION].map((o) =>
      `  ${o.short ? `-${o.short}, ` : '    '}--${o.name}${o.type === 'string' ? ' VALUE' : ''}  ${o.description ?? ''}`),
    '',
  ].join('\n');
}

function wantsJson(argv) {
  return argv.some((arg, i) => arg === '--format=json' || (arg === '--format' && argv[i + 1] === 'json'));
}

function roundedJson(value) {
  return JSON.stringify(value, (_key, item) =>
    typeof item === 'number' && !Number.isInteger(item) ? Math.round((item + Number.EPSILON) * 10000) / 10000 : item, 2);
}

function parseCommandArgs(command, argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: optionSchema(command), strict: true, allowPositionals: true });
  } catch (error) {
    if (error.code?.startsWith('ERR_PARSE_ARGS')) {
      const optionName = error.message.match(/Unknown option '--([^']+)'/)?.[1];
      const known = new Set([
        ...getGlobalOptions().map((option) => option.name),
        ...Object.values(COMMANDS).flatMap((spec) => (spec.options ?? []).map((option) => option.name)),
        'help',
      ]);
      if (optionName && known.has(optionName)) {
        throw new UsageError(`--${optionName} is not valid for ${command}. Run with --help for usage.`);
      }
      const firstLine = error.message.split('\n')[0];
      const ambiguous = firstLine.match(/Option '--([^']+)' argument is ambiguous/);
      throw new UsageError(ambiguous ? `${firstLine} Use --${ambiguous[1]}=VALUE for values starting with a hyphen.` : firstLine);
    }
    throw error;
  }
  if (parsed.positionals.length) throw new UsageError(`Unexpected argument: ${parsed.positionals[0]}`);
  const allowed = allowedOptions(command);
  const given = new Set(argv.filter((arg) => arg.startsWith('--')).map((arg) => arg.slice(2).split('=')[0]));
  for (const name of given) {
    if (!allowed.has(name)) throw new UsageError(`--${name} is not valid for ${command}. Run with --help for usage.`);
  }
  return parsed.values;
}

export async function main(argv = process.argv.slice(2)) {
  const command = argv[0];
  const json = wantsJson(argv);
  let activeCommand = COMMANDS[command] ? command : null;
  try {
    if (!argv.length || command === 'help' || command === '--help' || command === '-h') {
      process.stdout.write(usage());
      return 0;
    }
    if (!activeCommand) throw new UsageError(`Unknown command "${command}". Run with --help for usage.`);
    const values = parseCommandArgs(command, argv.slice(1));
    if (values.help) {
      process.stdout.write(usage(command));
      return 0;
    }
    const ctx = makeContext(command, values);
    const output = await COMMANDS[command].run(ctx);
    const result = output?.result;
    const exitCode = output?.exitCode ?? 0;
    const file = result?.file ? result.file : ctx.file ? displayPath(ctx.file) : null;
    if (ctx.format === 'json') {
      process.stdout.write(`${roundedJson({ ok: exitCode === 0, command, file, today: ctx.today, notes: ctx.notes, result })}\n`);
    } else if (ctx.format === 'markdown') {
      if (ctx.notes.length) process.stderr.write(`${ctx.notes.map((note) => `note: ${note}`).join('\n')}\n`);
      process.stdout.write(output.text ?? '');
    } else {
      process.stdout.write(`PennyPal · ${file ?? '(no input file)'} · as of ${ctx.today}\n`);
      if (ctx.notes.length) process.stdout.write(`${ctx.notes.map((note) => `note: ${note}`).join('\n')}\n`);
      process.stdout.write(`${renderText(command, result, ctx.settings, ctx.today, output.text)}\n`);
    }
    return exitCode;
  } catch (error) {
    const isUsage = error instanceof UsageError;
    const code = isUsage ? 2 : 1;
    const message = error instanceof Error ? error.message : String(error);
    if (json) process.stdout.write(`${roundedJson({ ok: false, command: activeCommand ?? command ?? null, error: message })}\n`);
    else process.stderr.write(`error: ${message}${isUsage ? '\nRun with --help for usage.' : ''}\n`);
    return code;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
