#!/bin/bash
set -euo pipefail

if [[ ${1-} == --model ]]; then
    model=${2:?Expected provider/model after --model}
    shift 2
else
    model=$(jq -er '.teamLead | strings | select(length > 0)' "$(dirname "$0")/../../models.json") ||
        { echo "Invalid teamLead in models.json" >&2; exit 1; }
fi
if (( $# > 1 )) || [[ ${1-} == -* ]]; then
    echo "Usage: worker.sh [--model provider/model] [prompt-file]" >&2
    exit 1
fi
if (( $# )); then
    prompt=$(cat < "$1")
    [[ -n "$prompt" ]] || exit 1
    set -- --prompt "$prompt"
fi

# The interactive CLI takes a session ID, but has no model flag.
dir=$(pwd -P)
catalog="/api/model?location[directory]=$(jq -nr --arg d "$dir" '$d|@uri')"
# A new location can return an empty catalog while providers load.
for attempt in 1 2 3 4 5; do
    models=$(opencode api get "$catalog" | jq -ec --arg dir "$dir" '
        select(.location.directory == $dir) | .data | map(select(.enabled and .type == "chat") | {providerID, id})
    ')
    [[ $models == '[]' && $attempt != 5 ]] || break
    sleep 1
done
request=$(jq -ec --arg dir "$dir" --arg model "$model" '
    .[] | select((.providerID + "/" + .id) == $model) | {location: {directory: $dir}, model: .}
' <<< "$models") || { echo "Cannot verify chat model $model in $dir" >&2; exit 1; }
session=$(opencode api post /api/session --data "$request" |
    jq -er --argjson request "$request" '
        .data | select(.location.directory == $request.location.directory)
        | select(.model.providerID == $request.model.providerID and .model.id == $request.model.id)
        | .id | select(startswith("ses_"))
    ') || { echo "Cannot verify new session for $model in $dir" >&2; exit 1; }
exec opencode --session "$session" "$@"
