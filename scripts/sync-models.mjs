import assert from 'node:assert/strict';
import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const models = JSON.parse(readFileSync('models.json', 'utf8'));
for (const role of ['groupLead', 'teamLead', 'engineer']) {
  assert.match(models[role], /^[\w.-]+\/[\w.-]+$/, `Expected provider/model for ${role}`);
}

const path = 'opencode.json';
const config = JSON.parse(readFileSync(path, 'utf8'));
const original = JSON.stringify(config);
config.model = models.groupLead;
config.agents ??= {};
for (const role of ['general', 'explore']) {
  config.agents[role] ??= {};
  config.agents[role].model = models.engineer;
}

if (JSON.stringify(config) !== original) {
  const temp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temp, JSON.stringify(config, null, 4) + '\n', { flag: 'wx', mode: statSync(path).mode & 0o777 });
  renameSync(temp, path);
  console.log('Updated OpenCode model settings.');
}
