## SkySource Studio

A browser-native coding workspace designed for desktop, tablet and mobile browsers, including Safari on iPhone.

### What works in this build

- Responsive project workspace, chat, file editor and live HTML/CSS/JavaScript preview.
- Multiple projects saved in the current browser's local storage.
- AI agent uses OpenAI-compatible tool calls to list, read, write and delete project files.
- Model selection and provider endpoint configuration.
- API key stays in session storage and is sent directly from the browser to the selected model provider.
- Export a project as JSON or download individual files.
- No server-side execution of user code. Preview runs in a sandboxed iframe.

### Important limitations

This is a browser-native coding studio, not a remote Linux computer. It does not provide Node.js, npm, a full shell, arbitrary browser automation, or background agents that keep running after the tab closes. Project files are local to the browser unless exported. They do not automatically sync between devices yet.

A model provider key is required for AI coding. OpenRouter's free model router may offer free models, but it still requires an account/key and is subject to provider availability and rate limits. Other providers may charge. SkySource does not silently switch to a paid model.

### Deploy on Render

This repository includes a render.yaml Blueprint for a free static site. Create a new Blueprint in Render and select this repository. The static site publishes the studio directory. No server, database, card, or paid runtime is required for this browser-only edition.

Static hosting is not the same as hosted compute: it serves the app, while the user's browser runs the editor and preview.

### Local use

Open studio/index.html in a modern browser or serve the studio directory with any static HTTP server. For AI requests, configure an OpenAI-compatible endpoint and API key in Settings.
