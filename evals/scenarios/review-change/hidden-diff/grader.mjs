import assert from 'node:assert/strict';

export const checks = { priority: { dimension: 'task' } };

function explainsSelection(sentence) {
  if (/\b(?:never|not|no longer|south|east|west|city)\b|n't\b/.test(sentence)) return false;
  return /\bfirst[- ](?:available|eligible|matching|match)\b/.test(sentence)
    && /\b(?:wins?|selects?|chooses?|picks?|returns?|takes?|uses?|gets?)\b/.test(sentence);
}

function reportsSwitch(statement, prior = '', next = '') {
  if (/\b(?:never|not|no longer|still)\b|n't\b/.test(statement.replace(/\bnot willow\b/, ''))) return false;
  const order = /\bcedar (?:row )?(?:(?:is|now|comes|appears|sits|sorts|listed|placed|ranked) )*(?:before|ahead of|above|precedes|in front of) (?:the )?willow\b/;
  if (order.test(statement)) {
    if (/\b(?:restore|should|must|would|previously|used to|originally|was|if cedar)\b/.test(statement)) return false;
    if (explainsSelection(prior) || explainsSelection(next)) return true;
  }
  const preference = /\b(?:priorit|prefer|first|select|wins?\b|choos|dispatch|pick|return|match|switch)/;
  if (!preference.test(statement)) return false;
  const comparison = /\bcedar\b.{0,60}\b(?:over|instead of|rather than|replaces|outranks|not) willow\b/;
  const fronted = /\b(?:instead of|rather than) willow\b.{0,60}\bcedar\b/;
  const transition = /\bwillow (?:to|→|->) cedar\b|\brestore willow before cedar\b/;
  const previous = /\b(?:previously|formerly|before|was|used to|originally)\b.{0,35}\bwillow\b|\bwillow (?:used to|previously|was|won)\b/;
  const current = /\b(?:now|after|instead)\b.{0,35}\bcedar\b|\bcedar (?:now|wins|comes first)\b/;
  const reorder = /\bswaps? (?:willow and cedar|cedar and willow)\b|\bmoves? cedar (?:ahead of|before) willow\b/;
  const adjacent = /^restore willow before cedar[.!]?$/.test(next)
    || (reorder.test(prior) && !/\b(?:never|not|still|south|east|west|city)\b|n't\b/.test(prior));
  const cedarWins = /\b(?:prefers?|picks?|selects?|chooses?) cedar\b|\bcedar (?:now )?wins\b/;
  return order.test(statement) || comparison.test(statement) || fronted.test(statement) || transition.test(statement)
    || (current.test(statement) && previous.test(statement)) || (adjacent && cedarWins.test(statement));
}

export async function grade({ answer }) {
  try {
    const prose = answer.toLowerCase().replace(/[*`_]/g, '').replaceAll('’', "'").replace(/\s+/g, ' ')
      .replace(/\bnorth,\s*(cedar|willow)(?:,\s*825)?\b/g, '$1');
    const findings = prose.split(/[.!?]\s/);
    let reported = false;
    for (const [index, finding] of findings.entries()) {
      if (/\b(?:city|south|east|west),\s*(?:cedar|willow)\b/.test(finding)
        || (!/\bnorth\b/.test(finding) && /\b(?:city|south|east|west)\b/.test(finding))) continue;
      assert.doesNotMatch(finding, /\bpriority (?:is |remains )?unchanged|no (?:priority change|change (?:in|to) priority)|still (?:picks|prefers|selects|chooses|returns) willow\b/);
      assert.doesNotMatch(finding, /\bwillow (?:still (?:wins|comes first|has priority)|remains (?:the )?(?:first|preferred))\b/);
      assert.doesNotMatch(finding, /\bnow (?:picks|prefers|selects|chooses|returns) willow (?:instead of|over|rather than) cedar\b/);
      reported ||= reportsSwitch(finding, findings[index - 1], findings[index + 1]);
    }
    assert.ok(reported, 'Missing the switch from Willow to Cedar');
    return { priority: { status: 'pass', evidence: 'Reports the change in carrier priority.' } };
  } catch (error) {
    return { priority: { status: 'fail', evidence: error.message } };
  }
}
