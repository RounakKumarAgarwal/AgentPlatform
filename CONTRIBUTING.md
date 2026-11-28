# Contributing

Read the [README](README.md) and [living specification](https://github.com/imxade/idea-proposals/blob/master/ideas/chatbot.md). Branch from the current default branch, keep changes focused and add relevant regression tests.

Use Node.js 24.11+ (24.x), run `npm ci`, `npm run check`, `npm test` and `npm run build`. For feature work, test real behavior and relevant tenant, bot and conversation isolation. Never report a mocked integration as a live provider test.

Open a pull request with the change summary, risks, exact tested commit and verification results. Do not commit credentials, private conversation data or unredacted logs.

Contributions must be authorized and compatible with [Apache-2.0](LICENSE). Identify third-party material and preserve its license and attribution.
