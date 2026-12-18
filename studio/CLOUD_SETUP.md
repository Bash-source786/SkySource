# SkySource cloud accounts

SkySource Studio uses the existing Supabase project for email/password authentication and owner-scoped cloud project storage.

## What this enables

- Sign up and sign in from the Studio account button.
- Each named agent has its own workspace, file set, instructions, persistent memory, model preference and conversation.
- Agents, files, configuration and conversations sync to the signed-in account.
- The same account can load those projects from another browser or device.
- Anonymous projects remain in a separate local browser cache; accounts do not share local caches.
- The browser uses the Supabase publishable key only. It never receives the service-role key.

## One-time Supabase setup

1. Apply `supabase/migrations/202612180001_skysource_multitenant.sql` and then `supabase/migrations/202612180002_skysource_restrict_client_grants.sql` to the linked Supabase project. Both have been applied to the connected project.
2. In Supabase Dashboard → Authentication → URL Configuration, add `https://skysource-studio-live.onrender.com/**` to the Redirect URLs allow-list. Do not change the project-wide Site URL because this Supabase project is also used by BasePay. SkySource sends the current site origin as the per-sign-up email confirmation redirect.
3. Keep email confirmation enabled. Users must confirm their email before signing in when the project requires confirmation.
4. Confirm that the `public` schema is exposed through the Data API. The migrations grant only the required authenticated-role table permissions, revoke anonymous access to SkySource tables, and keep RLS enabled.

The Supabase project is also used by BasePay. The migration creates only `skysource_*` tables and does not alter BasePay tables, profiles, or auth settings.

## Current runtime boundary

Cloud sync is not a remote computer. Code generation still runs in the user's browser and calls the model provider selected in Settings. Provider keys remain in session storage and are sent directly from the browser to that provider. This release does not include a hosted terminal, isolated per-agent sandbox, remote browser, durable background execution, or server-side encrypted BYOK. Do not describe those features as available yet.

## Free-use model

Supabase and Render free allowances can change and are subject to provider limits. AI model access may require a provider account/key and can be rate-limited or billed by that provider. SkySource does not promise unlimited free compute or inference and does not silently switch to a paid provider.
