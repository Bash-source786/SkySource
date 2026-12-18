## SkySource Studio

A responsive browser-based coding workspace for desktop, tablet and mobile browsers.

### What works in this build

- Multiple named agents, each with its own project files, conversation, editable role instructions, persistent memory and model preference.
- Email/password accounts through Supabase Auth.
- Signed-in agents, project files, agent settings and conversations sync to the owner's Supabase workspace and can be loaded from another device.
- Row-level security and owner-scoped database relationships protect each account's records.
- AI coding agent uses OpenAI-compatible tool calls to list, read, write and delete project files.
- Model/provider selection and custom OpenAI-compatible endpoint configuration.
- API key stays in the current browser session and is sent directly to the selected model provider. It is not uploaded to SkySource or synchronized.
- Export a project as JSON or download individual files.
- Live HTML/CSS/JavaScript preview runs in a sandboxed iframe.

### Runtime boundary

This release is a cloud-synced browser coding studio, not a remote Linux computer. The editor, agent tool loop and preview run in the user's browser. It does not provide a hosted terminal, Node.js/npm process, isolated per-agent cloud computer, remote browser automation, durable background jobs, or agents that keep working after the tab closes.

Anonymous projects remain in the current browser only. Sign in to synchronize project files, agent configuration and conversations across devices. Email confirmation redirects require the hosted Studio URL to be added to the Supabase Auth Redirect URLs allow-list; see [CLOUD_SETUP.md](./CLOUD_SETUP.md).

### Model access and cost

A model provider API key is required for AI coding. OpenRouter's free model router may offer free models, but it still requires a provider account/key and is subject to provider availability and rate limits. Other providers may charge. SkySource does not silently switch to a paid model. SkySource hosting does not include unlimited AI inference or cloud-compute capacity.

### Deploy on Render

The Render static site serves the Studio directory. It does not run agent code on the server: the user's browser runs the editor and preview. Supabase provides account identity and persistent project data, not a remote computer.

### Local development

Serve the `studio` directory over HTTP with a static server. For AI requests, configure an OpenAI-compatible endpoint and API key in Settings. For cloud account testing, use the Supabase project and Redirect URL setup described in [CLOUD_SETUP.md](./CLOUD_SETUP.md).
