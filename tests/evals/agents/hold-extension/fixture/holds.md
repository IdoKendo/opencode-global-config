# Extend a seat hold

Support can add 30 seconds to a live hold via HTTP or a queued command.
Both paths receive the hold ID. Release and checkout run in other workers.
The store supports transactions and conditional updates.

Rows have a phase (live, released or purchased) and a nullable Unix millisecond
deadline. Terminal rows have no deadline. A live row always has one, though
an old import violated this rule. At the deadline the hold expires.
Support cannot reopen a hold. The database clock is authoritative.
