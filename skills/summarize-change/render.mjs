import { randomUUID } from 'node:crypto';
import { closeSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import Handlebars from 'handlebars';

function httpUrl(value, where = 'Evidence link') {
  if (typeof value !== 'string' || !/^https?:\/\/[^/\\?#\s]/i.test(value) || !URL.canParse(value)) {
    throw new Error(`${where} must be an HTTP(S) URL.`);
  }
  return value;
}

const hasText = value => typeof value === 'string' && value.trim().length > 0;

function requireObject(value, where, ...fields) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${where} must be an object.`);
  }
  for (const field of fields) {
    if (!hasText(value[field])) throw new Error(`${where}.${field} must be nonempty text.`);
  }
}

function list(value, where, nonempty = false) {
  if (!Array.isArray(value) || (nonempty && !value.length)) {
    throw new Error(`${where} must be ${nonempty ? 'a nonempty list' : 'a list'}.`);
  }
  return value;
}

function textList(value, where) {
  if (!list(value, where, true).every(hasText)) throw new Error(`${where} must contain nonempty text.`);
  return value;
}

function checkTables(tables) {
  for (const [index, table] of list(tables, 'summary.tables').entries()) {
    const where = `summary.tables[${index}]`;
    requireObject(table, where);
    const headers = textList(table.headers, `${where}.headers`);
    for (const [i, row] of list(table.rows, `${where}.rows`).entries()) {
      if (!Array.isArray(row) || row.length !== headers.length || !row.every(cell => typeof cell === 'string')) {
        throw new Error(`${where}.rows[${i}] needs one text cell per header.`);
      }
    }
  }
}

function prepareSection(section, where, number, first) {
  requireObject(section, where, 'title', 'body');
  if (first && section.title.trim().toLowerCase() !== 'overview') {
    throw new Error(`${where}.title must be Overview.`);
  }
  const { detail = '', excerpts = [], references = [] } = section;
  if (typeof detail !== 'string') throw new Error(`${where}.detail must be text.`);
  for (const [i, ref] of list(references, `${where}.references`).entries()) {
    requireObject(ref, `${where}.references[${i}]`, 'label', 'url');
    httpUrl(ref.url, 'Section reference URL');
  }
  for (const [i, excerpt] of list(excerpts, `${where}.excerpts`).entries()) {
    const location = `${where}.excerpts[${i}]`;
    requireObject(excerpt, location, 'code', 'source');
    excerpt.anchor = `excerpt-${number}-${i + 1}`;
    excerpt.href = excerpt.url == null ? `#${excerpt.anchor}` : httpUrl(excerpt.url, `${location}.url`);
  }
  return { title: section.title, body: section.body, detail, excerpts, references, number, previous: number - 1 };
}

function prepareFlows(source) {
  if (source === undefined) return { flows: [], sectionCount: 0 };
  let sectionCount = 0;
  const flows = list(source, 'summary.flows', true).map((flow, index) => {
    const where = `summary.flows[${index}]`;
    requireObject(flow, where, 'title');
    const sections = list(flow.sections, `${where}.sections`, true).map((section, i) =>
      prepareSection(section, `${where}.sections[${i}]`, ++sectionCount, i === 0));
    return { title: flow.title, number: index + 1, sections };
  });
  for (const flow of flows) {
    for (const section of flow.sections) {
      section.next = section.number < sectionCount ? section.number + 1 : null;
    }
  }
  return { flows, sectionCount };
}

function prepareEvidence(evidence, walkthrough) {
  requireObject(evidence, 'evidence.json', 'title');
  const local = evidence.provider === 'local';
  if (local || walkthrough) requireObject(evidence, 'evidence.json', 'base');
  if (local) {
    requireObject(evidence, 'evidence.json', 'scope');
    if (evidence.url !== null || !Array.isArray(evidence.threads) || evidence.threads.length) {
      throw new Error('Local evidence needs url: null and an empty threads list.');
    }
  } else {
    httpUrl(evidence.url);
  }
  const workingState = local && evidence.head === null;
  if (!workingState && !hasText(evidence.head)) {
    throw new Error('evidence.head must be a revision, or null for a local working state.');
  }
  if (typeof evidence.diff !== 'string') throw new Error('evidence.diff must be text.');
  if (evidence.warning != null && typeof evidence.warning !== 'string') {
    throw new Error('evidence.warning must be text or null.');
  }
  for (const [i, file] of list(evidence.files, 'evidence.files').entries()) {
    requireObject(file, `evidence.files[${i}]`, 'path', ...(local ? ['status'] : []));
    if (!local) httpUrl(file.url);
    file.name = file.oldPath ? `${file.oldPath} → ${file.path}` : file.path;
  }
  for (const [i, thread] of list(evidence.threads, 'evidence.threads').entries()) {
    requireObject(thread, `evidence.threads[${i}]`, 'path', 'side');
    if (typeof thread.body !== 'string') throw new Error(`evidence.threads[${i}].body must be text.`);
    httpUrl(thread.url);
    thread.line ||= '?';
  }
  return { local, workingState, showRevisions: local || walkthrough, shortHead: evidence.head?.slice(0, 12) };
}

function render(evidence, summary) {
  requireObject(summary, 'summary.json', 'overview');
  const lists = [
    { heading: 'What changed', items: textList(summary.changes, 'summary.changes') },
    { heading: 'Test evidence', items: textList(summary.tests, 'summary.tests') },
  ];
  const { tables = [] } = summary;
  checkTables(tables);
  const { flows, sectionCount } = prepareFlows(summary.flows);
  const header = prepareEvidence(evidence, flows.length > 0);
  const template = readFileSync(new URL('./templates/overview.html.hbs', import.meta.url), 'utf8');
  return Handlebars.compile(template, { strict: true })({
    evidence, summary, lists, tables, flows, sectionCount, extended: sectionCount || tables.length, ...header,
  }, { helpers: { equal: (a, b) => a === b } });
}

function sameWalkthrough(file, page) {
  const initial = '<a id="saved-position" href="#section-1">';
  if (!page.includes(initial) || !lstatSync(file, { throwIfNoEntry: false })?.isFile()) return false;
  const previous = readFileSync(file, 'utf8');
  const saved = previous.match(/<a id="saved-position" href="#(section-[1-9]\d*)">/);
  return saved && page.includes(`<section id="${saved[1]}">`) && page.replace(initial, saved[0]) === previous;
}

function writePage(file, page) {
  if (sameWalkthrough(file, page)) return;
  const temporary = `${file}.${randomUUID()}`;
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, page);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

try {
  if (process.argv.length !== 3) throw new Error('Usage: node render.mjs OUT');
  const out = realpathSync(process.argv[2]);
  const load = name => JSON.parse(readFileSync(path.join(out, name), 'utf8'));
  const file = path.join(out, 'overview.html');
  writePage(file, render(load('evidence.json'), load('summary.json')));
  console.log(file);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
