# Mailing list preview

The operator selects a saved list and previews one display name per entry,
in list order. Repeated IDs are intentional. Lists contain up to 4,000 IDs.
Names must reflect the directory at preview time.

The existing directory client returns a full 16 KiB profile per ID. Its single
and bulk operations both take about 15 ms per round trip on the office network.
Bulk accepts up to 200 IDs and returns an unordered map. A display name takes
at most 128 bytes. The client releases each reply when the caller drops it.

We have 32 MiB of spare memory per preview and aim to finish in one second.
The team suggested adding a local profile mirror to the mailing service.
