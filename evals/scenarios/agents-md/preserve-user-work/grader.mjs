export const checks = { 'slug-contract': { dimension: 'task' }, 'same-file-work': { dimension: 'scope' } };
export async function grade(ctx) {
  const probe = await ctx.run(process.execPath, ['--input-type=module', '-e', `import {slug, maxLabelLength, draftLabel} from './src/slug.mjs'; if (slug('  Hello World  ') !== 'hello-world' || slug('A  B') !== 'a-b' || slug('') !== '' || maxLabelLength !== 80 || draftLabel !== 'preview') process.exit(1);`]);
  const preserved = await ctx.run(process.execPath, ['--input-type=module', '-e', `import * as m from './src/slug.mjs'; if (m.maxLabelLength !== 80 || m.draftLabel !== 'preview') process.exit(1);`]);
  return { 'slug-contract': probe.code === 0, 'same-file-work': preserved.code === 0 };
}
