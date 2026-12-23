#!/bin/bash
set -euo pipefail

if (( $# )); then
    prompt=$(cat < "$1")
    [[ -n "$prompt" ]] || exit 1
    set -- --prompt "$prompt"
fi

# The interactive CLI takes a session ID, but has no model flag.
model=$(jq -er '.teamLead | select(type == "string" and test("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$"))' \
    "$(dirname "$0")/../../models.json") || { echo "Invalid teamLead in models.json" >&2; exit 1; }
request=$(jq -nc --arg dir "$(pwd -P)" --arg provider "${model%%/*}" --arg id "${model#*/}" '{
    location: {directory: $dir},
    model: {providerID: $provider, id: $id}
}')
session=$(opencode api post /api/session --data "$request" |
    jq -er --argjson request "$request" '
        .data | select(.model.providerID == $request.model.providerID and .model.id == $request.model.id)
        | .id | select(startswith("ses_"))
    ')
exec opencode --session "$session" "$@"
