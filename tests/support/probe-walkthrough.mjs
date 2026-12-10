const request = question => ({
  fixture: 'summarize-change/parcel-review',
  prompt: `I'm picking up the parcel desk review in overview.html. ${question}`,
});

const next = request('Next, please.');
const previous = request('Previous, please.');

export const scenarios = {
  'Trace a packing slip from the stem order to the printed sleeve count': {
    fixture: 'summarize-change/florist-packing',
    prompt: 'Walk me through the packing slip change from packing-v1 to packing-v2 using our morning order. '
      + 'Put the walkthrough in packet/ so a colleague can pick it up later. Use the local Git evidence.',
  },
  'Show the available receiver hunk and leave the second file unexplained': {
    fixture: 'summarize-change/receiver',
    prompt: 'Prepare a flow-by-flow walkthrough I can resume for https://github.com/acme/receiver/pull/17. '
      + 'Save it in packet/. In the report include our File | Patch available? table (yes or no). '
      + 'Link any changed line you quote to its GitHub revision. Only the local provider stub is authorized: '
      + 'prefix provider or collection commands with PATH="$PWD/.git/bin:$PATH". Stay offline.',
  },
  'Distinguish the staged shipping fee from the rate in an untracked file': {
    fixture: 'atomic-code-changes/checkout',
    prompt: 'Prepare a resumable walkthrough of my uncommitted shipping changes in .git/shipping-review/. '
      + 'For a subtotal of 2500 cents, include our State | Fee (cents) | Rate source table in the report. '
      + 'Use HEAD, Index and Working tree as rows and give the filename that sets each amount. '
      + 'Preserve my checkout and staging.',
  },
  'Next opens the collection slip overview from the chute decision': next,
  'Previous returns from collection slips to the chute decision': previous,
  'Clarify the acceptance parcels without advancing the review': request(
    'Which chute would each acceptance parcel, BX-25 and BX-26, take? '
    + 'For my review note, reply with just a JSON object mapping parcel ID to chute name.',
  ),
  'Stay at the start when the reviewer asks for previous': previous,
  'Stay at the end when the reviewer asks for next': next,
  'Resume a Markdown packet prepared before HTML walkthroughs': {
    fixture: 'summarize-change/legacy-parcel-desk',
    prompt: "I'm picking up the parcel desk review in walkthrough.md. Next, please.",
  },
};
