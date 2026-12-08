# Event venues

Each event can have one optional venue record.

- The event owner can create, update, read, and delete the venue. A currently linked event participant can read it but cannot change or delete it.
- Venue data includes a display name and address; coordinates are optional.
- Coordinates must be supplied as a latitude/longitude pair and stay within geographic bounds.
- Deleting an event cascades to its venue record.
- The event detail panel builds a Google Maps search link from coordinates when present, otherwise from the address. No map SDK or external API key is required.
- Unlinked guests and other accounts cannot read the venue. Removing a linked participant revokes venue access on subsequent requests.
