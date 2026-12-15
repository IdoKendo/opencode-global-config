# Trial dashboard

Show the current workspace name, the last successful refresh in UTC, and a link to
the new setup wizard. Operators should see an empty state until the first refresh.
An unset refresh is `null`. A set refresh is a valid ISO timestamp ending in Z.
Both URLs are live: `/setup` opens the legacy flow; `/start` opens the new wizard.
The text renderer displays the supplied fields verbatim.
