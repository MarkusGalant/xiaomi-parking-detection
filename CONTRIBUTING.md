# Contributing

1. Install the project as described in the [README](README.md#development).
2. Make your change and add a test for it.
3. Run `npm run format` and `npm run check`.
4. Open a pull request that says what changed and how you tested it.

## Guidelines

- Use plain JavaScript modules and the Node.js standard library; discuss new dependencies first.
- Write code, comments and interface text in English.
- Start the names of private class members with `_`, not `#`.
- A false "Free" is worse than a missed one. When in doubt, the status should be "Unknown".

## Photos and private data

- Never commit `.data/`, tokens, camera IDs or addresses.
- Do not commit camera frames without covering licence plates and removing location data. They can show where you live.
