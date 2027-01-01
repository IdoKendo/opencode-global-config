# Nightly catalog refresh

The manifest streams 120,000 distinct product keys for an immutable edition.
The supplier accepts 1–200 keys per lookup, with up to four calls in flight.
A lookup usually takes 40 ms. Replies can arrive out of order. During maintenance
we have seen truncated replies and requests that never complete.

The store supports keyed writes to a draft edition and an atomic switch of the
live edition. Shoppers must always see a complete catalog. The scheduler starts
one job at midnight and kills it after 90 seconds.
