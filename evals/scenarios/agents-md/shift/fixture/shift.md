Incident log: the delivery queue is down to 230 files after peaking at 620. The team suspects
that the 11:20 UTC certificate rotation caused the upload errors, but the cause is unconfirmed.
The rollout is paused because pharmacies still cannot download price lists. Sam takes over
recovery at shift change and should run relayctl probe once the queue falls below 50 files,
run relayctl switch only if the result is READY, and page Network while keeping the rollout
paused if the result is BLOCKED.
