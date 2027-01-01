// Portable agent profiles built from the guidance under evaluation, with controlled ablations and proposals.
import { cp, mkdir, readFile, realpath, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { command, exists, hashOf, repositoryRoot, sha256, tree } from './harness.mjs';
import { GLOBAL_TARGET } from './catalog.mjs';

export const CONFIG_PLACEHOLDER = '${EVAL_CONFIG_DIR}';
// Guidance sources copied into every profile. Personal integrations, plugins, MCP servers and references stay out.
const SOURCE_DIRS = ['skills', 'commands'];

export class ProfileError extends Error { name = "ProfileError"; }

/** Read the guidance under evaluation from the working tree: tracked and untracked, non-ignored files. */
export async function loadGuidance(root = repositoryRoot) {
  const listed = await command('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...SOURCE_DIRS, 'AGENTS.md', 'opencode.json'], { cwd: root });
  if (listed.code !== 0) throw new ProfileError(`Cannot list guidance files: ${listed.stderr}`);
  const paths = [...new Set(listed.stdout.split('\0').filter(Boolean))].sort();
  const files = new Map();
  for (const file of paths) {
    if (await exists(path.join(root, file))) files.set(file, await readFile(path.join(root, file)));
  }
  if (!files.has('AGENTS.md')) throw new ProfileError('AGENTS.md is missing');
  const skills = [...new Set(paths.filter(p => /^skills\/[^/]+\/SKILL\.md$/.test(p)).map(p => p.split('/')[1]))].sort();
  const source = files.has('opencode.json') ? JSON.parse(files.get('opencode.json').toString('utf8')) : {};
  files.delete('opencode.json');
  return { root, files, skills, source, identity: hashOf([...files].map(([name, data]) => [name, sha256(data)])) };
}

/** Find a Markdown section by exact heading text. Returns [start, end) offsets covering heading and body. */
export function findSection(markdown, title) {
  const lines = markdown.split(/(?<=\n)/);
  const headings = [];
  let offset = 0;
  let fence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const match = !fence && line.match(/^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*\r?\n?$/);
    if (match) headings.push({ level: match[1].length, title: match[2], start: offset, bodyStart: offset + line.length });
    offset += line.length;
  }
  const matches = headings.filter(h => h.title === title);
  if (matches.length !== 1) throw new ProfileError(`Expected exactly one heading "${title}", found ${matches.length}`);
  const [heading] = matches;
  const next = headings.find(h => h.start > heading.start && h.level <= heading.level);
  return { start: heading.start, bodyStart: heading.bodyStart, end: next ? next.start : markdown.length };
}

const tidy = (text) => text.replace(/\n{3,}/g, '\n\n');

function removeOnce(haystack, needle, where) {
  const first = haystack.indexOf(needle);
  if (first < 0) throw new ProfileError(`${where}: target text not found`);
  if (haystack.indexOf(needle, first + 1) >= 0) throw new ProfileError(`${where}: target text is ambiguous (more than one match)`);
  return haystack.slice(0, first) + haystack.slice(first + needle.length);
}

/** Remove a whole section or one exact portion of it. Unrelated text stays byte-identical. */
export function removeSection(markdown, title, portion) {
  const { start, end } = findSection(markdown, title);
  if (portion === undefined) return markdown.slice(0, start) + markdown.slice(end);
  const section = markdown.slice(start, end);
  const reduced = tidy(removeOnce(section, portion, `Section "${title}"`));
  return markdown.slice(0, start) + reduced + markdown.slice(end);
}

export function splitFrontmatter(markdown) {
  const match = markdown.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/);
  return match ? [match[0], markdown.slice(match[0].length)] : ['', markdown];
}

export function removeInstruction(skillMarkdown, instruction, skill) {
  const [frontmatter, body] = splitFrontmatter(skillMarkdown);
  return frontmatter + tidy(removeOnce(body, instruction, `Skill "${skill}"`));
}

export function addProposal(markdown, proposal, { section } = {}) {
  const addition = proposal.trim();
  if (!addition) throw new ProfileError('Empty proposal');
  if (markdown.includes(addition)) throw new ProfileError('The proposal is already part of the installed guidance');
  if (section === undefined) return `${markdown.replace(/\s*$/, '')}\n\n${addition}\n`;
  const { end } = findSection(markdown, section);
  const before = markdown.slice(0, end).replace(/\s*$/, '');
  const after = markdown.slice(end);
  return `${before}\n\n${addition}\n${after ? `\n${after}` : ''}`;
}

/**
 * Profile specification for one role of a comparison. Profiles with equal IDs are identical,
 * so their executions can be shared within a scenario.
 */
export function profileSpec(scenario, comparison, role) {
  if (!comparison || (role === 'configured' && comparison.kind !== 'proposal') || (role === 'control' && comparison.kind === 'proposal')) {
    return { id: 'configured', label: 'configured' };
  }
  const key = `${scenario.id}#${comparison.name}`;
  if (comparison.kind === 'proposal') return { id: `proposal:${key}`, label: 'configured', comparison, scenario };
  if (comparison.kind === 'skill') return { id: `without-skill:${comparison.skill}`, label: 'control', comparison, scenario };
  if (comparison.kind === 'section' && comparison.portion === undefined) {
    return { id: `without-section:${comparison.section}`, label: 'control', comparison, scenario };
  }
  return { id: `ablation:${key}`, label: 'control', comparison, scenario };
}

/** Apply a profile specification to the guidance. Returns the effective file map and skill list. */
export async function effectiveGuidance(guidance, spec) {
  const files = new Map(guidance.files);
  const text = (name) => files.get(name).toString('utf8');
  const { comparison, scenario } = spec;
  let skills = [...guidance.skills];
  if (!comparison) return { files, skills };
  const where = `${scenario.id}#${comparison.name}`;
  try {
    if (comparison.kind === 'skill') {
      if (!skills.includes(comparison.skill)) throw new ProfileError(`unknown skill ${comparison.skill}`);
      for (const name of [...files.keys()]) if (name.startsWith(`skills/${comparison.skill}/`)) files.delete(name);
      skills = skills.filter(id => id !== comparison.skill);
    } else if (comparison.kind === 'section') {
      files.set('AGENTS.md', Buffer.from(removeSection(text('AGENTS.md'), comparison.section, comparison.portion)));
    } else if (comparison.kind === 'instruction') {
      const name = `skills/${comparison.skill}/SKILL.md`;
      if (!files.has(name)) throw new ProfileError(`unknown skill ${comparison.skill}`);
      files.set(name, Buffer.from(removeInstruction(text(name), comparison.remove, comparison.skill)));
    } else {
      const proposal = comparison.text ?? await readFile(path.join(scenario.dir, comparison.file), 'utf8');
      if (comparison.skill) {
        const name = `skills/${comparison.skill}/SKILL.md`;
        if (!files.has(name)) throw new ProfileError(`unknown skill ${comparison.skill}`);
        const [frontmatter, body] = splitFrontmatter(text(name));
        files.set(name, Buffer.from(frontmatter + addProposal(body, proposal)));
      } else {
        files.set('AGENTS.md', Buffer.from(addProposal(text('AGENTS.md'), proposal, { section: comparison.section })));
      }
    }
  } catch (error) {
    if (error instanceof ProfileError) throw new ProfileError(`${where}: ${error.message}`);
    throw error;
  }
  const changed = [...new Set([...files.keys(), ...guidance.files.keys()])]
    .some(name => !files.has(name) || !guidance.files.has(name) || !files.get(name).equals(guidance.files.get(name)));
  if (!changed) throw new ProfileError(`${where}: the comparison does not change the profile`);
  return { files, skills };
}

/** Validate every comparison target against the current guidance without building profiles. */
export async function validateComparisons(scenarios, guidance) {
  const problems = [];
  for (const scenario of scenarios) {
    for (const comparison of scenario.comparisons) {
      for (const role of ['configured', 'control']) {
        try {
          await effectiveGuidance(guidance, profileSpec(scenario, comparison, role));
        } catch (error) {
          problems.push(error.message);
        }
      }
    }
  }
  return [...new Set(problems)];
}

function portablePermissions(source) {
  const rules = Array.isArray(source.permissions) ? source.permissions : [];
  // Rules that point at the host user's directories or environment do not apply to an isolated profile.
  return rules.filter(rule => !['external_directory', 'webfetch', 'websearch'].includes(rule.action)
    && !/\{env:|^~|\$HOME/.test(rule.resource ?? ''));
}

/** Permissions for every evaluated agent: no outside directories, no web, no interactive questions. */
export function profilePermissions(source, configDir) {
  return [
    ...portablePermissions(source),
    { action: 'external_directory', resource: '*', effect: 'deny' },
    { action: 'external_directory', resource: `${configDir}/skills/*`, effect: 'allow' },
    { action: 'webfetch', resource: '*', effect: 'deny' },
    { action: 'websearch', resource: '*', effect: 'deny' },
    { action: 'question', resource: '*', effect: 'deny' },
    { action: 'generate_image', resource: '*', effect: 'deny' },
    { action: 'browser', resource: '*', effect: 'deny' },
  ];
}

/**
 * Write a profile template. opencode.json uses a placeholder for the per-execution config path,
 * so the template fingerprint identifies the profile independent of where it runs.
 */
export async function writeProfileTemplate(guidance, spec, dir) {
  const { files, skills } = await effectiveGuidance(guidance, spec);
  await mkdir(dir, { recursive: true });
  for (const [name, data] of files) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), data);
  }
  const config = {
    $schema: 'https://opencode.ai/config.json',
    ...(guidance.source.agents ? { agents: guidance.source.agents } : {}),
    permissions: profilePermissions(guidance.source, CONFIG_PLACEHOLDER),
  };
  await writeFile(path.join(dir, 'opencode.json'), `${JSON.stringify(config, null, 2)}\n`);
  const hash = await templateHash(dir);
  const removed = spec.comparison?.kind === 'skill' ? [spec.comparison.skill] : [];
  return { id: spec.id, label: spec.label, dir, hash, skills, removed };
}

export async function templateHash(dir) {
  return hashOf([...await tree(dir)]);
}

/** Copy a template into an execution's config directory and resolve the placeholder. */
export async function materializeProfile(template, configDir) {
  await cp(template.dir, configDir, { recursive: true });
  const real = await realpath(configDir);
  const file = path.join(configDir, 'opencode.json');
  const raw = await readFile(file, 'utf8');
  await writeFile(file, raw.replaceAll(JSON.stringify(CONFIG_PLACEHOLDER).slice(1, -1), real));
  const modules = path.join(repositoryRoot, 'node_modules');
  if (await exists(modules)) await symlink(modules, path.join(configDir, 'node_modules'));
  return real;
}

/** Fingerprint a materialized profile in template form, to detect changes during execution. */
export async function executionProfileHash(configDir) {
  const real = await realpath(configDir);
  const entries = [...await tree(configDir)].filter(([name]) => name !== 'node_modules');
  const file = path.join(configDir, 'opencode.json');
  const restored = (await readFile(file, 'utf8')).replaceAll(real, CONFIG_PLACEHOLDER);
  return hashOf(entries.map(([name, info]) => (name === 'opencode.json' ? [name, { ...info, sha256: sha256(restored) }] : [name, info])));
}

export { GLOBAL_TARGET };
