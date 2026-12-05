#!/usr/bin/env node
const [command] = process.argv.slice(2);
const commands = ['init', 'hook', 'check', 'report', 'override'];

if (!command || !commands.includes(command)) {
  console.error(`Uso: vigia <${commands.join(' | ')}>`);
  process.exit(command ? 1 : 0);
}
console.error(`vigia ${command}: pendiente de implementar (ver backlog).`);
process.exit(1);
