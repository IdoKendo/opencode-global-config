// Offline validation of the catalog, comparison targets and calibration sets. Requires no model credentials.
import { loadCatalog } from './catalog.mjs';
import { loadGuidance, validateComparisons } from './profile.mjs';
import { loadCalibration } from './calibrate.mjs';

export async function validateAll() {
  const scenarios = await loadCatalog();
  const guidance = await loadGuidance();
  const problems = await validateComparisons(scenarios, guidance);
  for (const scenario of scenarios.filter(item => item.calibration)) {
    try {
      await loadCalibration(scenario);
    } catch (error) {
      problems.push(error.message);
    }
  }
  return { scenarios, guidance, problems };
}

const frontmatter = (text) => String(text).match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';

/**
 * Which guidance has an active value comparison. Skills that declare `disable-model-invocation: true`
 * load only on an explicit user request, so automatic-routing value does not apply to them.
 */
export function coverage(scenarios, guidance) {
  const active = scenarios.flatMap(scenario => scenario.comparisons.filter(c => c.status === 'active').map(c => ({ scenario, c })));
  const skills = guidance.skills.map(id => ({ id, manual: /^disable-model-invocation:\s*true\s*$/m.test(frontmatter(guidance.files.get(`skills/${id}/SKILL.md`) ?? '')) }));
  const covered = new Set(active.filter(({ c }) => ['skill', 'instruction'].includes(c.kind)).map(({ scenario, c }) => c.skill ?? scenario.target));
  const sections = [...String(guidance.files.get('AGENTS.md') ?? '').matchAll(/^## (.+)$/gm)].map(match => match[1].trim());
  const coveredSections = new Set(active.filter(({ c }) => c.kind === 'section').map(({ c }) => c.section));
  return {
    skills: skills.filter(s => !s.manual).map(s => ({ id: s.id, covered: covered.has(s.id) })),
    manualSkills: skills.filter(s => s.manual).map(s => s.id),
    sections: sections.map(title => ({ title, covered: coveredSections.has(title) })),
  };
}
