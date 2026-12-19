import postgres from "npm:postgres@3.4.7";

type Sql = ReturnType<typeof postgres>;
let sqlClient: Sql | null = null;

export function db(): Sql {
  if (sqlClient) return sqlClient;
  const url = Deno.env.get("SUPABASE_DB_URL");
  if (!url) throw new Error("SUPABASE_DB_URL is unavailable in this Edge Function.");
  sqlClient = postgres(url, {
    max: 3,
    idle_timeout: 10,
    connect_timeout: 10,
    prepare: false,
    ssl: "require",
  });
  return sqlClient;
}

export async function vaultSecret(name: string): Promise<string> {
  const rows = await db()`select decrypted_secret from vault.decrypted_secrets where name = ${name} limit 1`;
  if (!rows.length || !rows[0].decrypted_secret) {
    throw new Error(`Required SkySource Vault secret is missing: ${name}`);
  }
  return String(rows[0].decrypted_secret);
}

export function randomToken(bytes = 32): string {
  const value = new Uint8Array(bytes);
  crypto.getRandomValues(value);
  return base64url(value);
}

export function base64url(value: Uint8Array<ArrayBuffer>): string {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64(value: Uint8Array<ArrayBuffer>): string {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function encryptionKey(): Promise<CryptoKey> {
  const encoded = await vaultSecret("skysource_encryption_key");
  const raw: Uint8Array<ArrayBuffer> = encoded.startsWith("hex:")
    ? new Uint8Array(encoded.slice(4).match(/.{1,2}/g)?.map((x) => parseInt(x, 16)) || [])
    : fromBase64(encoded);
  if (raw.length !== 32) throw new Error("SkySource encryption key must contain exactly 32 bytes.");
  return await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptJson(value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await encryptionKey();
  const plaintext = new TextEncoder().encode(JSON.stringify(value));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
  return `v1.${base64url(iv)}.${base64url(new Uint8Array(encrypted))}`;
}

export async function decryptJson<T = Record<string, unknown>>(ciphertext: string): Promise<T> {
  const [version, ivPart, dataPart] = ciphertext.split(".");
  if (version !== "v1" || !ivPart || !dataPart) throw new Error("Unsupported encrypted credential format.");
  const decode = (s: string) => fromBase64(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - s.length % 4) % 4));
  const key = await encryptionKey();
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(ivPart) }, key, decode(dataPart));
  return JSON.parse(new TextDecoder().decode(plaintext)) as T;
}

export async function authenticate(req: Request): Promise<{ id: string; email?: string }> {
  const header = req.headers.get("authorization") || "";
  const token = header.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) throw new Response(JSON.stringify({ error: "Sign in to use cloud compute." }), { status: 401 });
  const url = Deno.env.get("SUPABASE_URL");
  const publishable = Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ||
    (() => {
      const raw = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
      if (!raw) return Deno.env.get("SUPABASE_ANON_KEY") || "";
      try { return JSON.parse(raw).default || ""; } catch { return ""; }
    })();
  if (!url || !publishable) throw new Error("Supabase Auth is not configured for this function.");
  const response = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: publishable, authorization: `Bearer ${token}` },
    redirect: "error",
  });
  if (!response.ok) throw new Response(JSON.stringify({ error: "Your sign-in has expired. Please sign in again." }), { status: 401 });
  const user = await response.json();
  if (!user?.id) throw new Response(JSON.stringify({ error: "Unable to verify your account." }), { status: 401 });
  return { id: String(user.id), email: user.email ? String(user.email) : undefined };
}

export function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

export function allowedOrigin(origin: string | null): string {
  const allowed = new Set([
    "https://skysource-studio-live.onrender.com",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
  ]);
  return origin && allowed.has(origin) ? origin : "https://skysource-studio-live.onrender.com";
}

export function corsHeaders(origin: string | null): HeadersInit {
  return {
    "access-control-allow-origin": allowedOrigin(origin),
    "access-control-allow-headers": "authorization, apikey, content-type, x-skysource-worker-secret",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-max-age": "86400",
    "vary": "Origin",
  };
}

export function safeProjectPath(path: string): string {
  const value = String(path || "").replaceAll("\\", "/").replace(/^\.\//, "");
  if (!value || value.length > 240 || value.startsWith("/") || value.split("/").some((part) => !part || part === "." || part === "..") || /[\u0000-\u001f]/.test(value)) {
    throw new Error("Invalid project file path.");
  }
  return value;
}

export function safeCwd(cwd: string): string {
  const value = String(cwd || "/workspace");
  if (!value.startsWith("/") || value.length > 240 || value.split("/").includes("..") || /[\u0000-\u001f]/.test(value)) {
    throw new Error("Working directory must be an absolute path without parent traversal.");
  }
  return value;
}


export function safeModelEndpoint(input: string): string {
  const value = String(input || "").trim();
  if (!value || value.length > 300) throw new Error("Enter a valid HTTPS model endpoint.");
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw new Error("Enter a valid HTTPS model endpoint."); }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const ipLiteral = host.startsWith("[") || host.includes(":") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
  const localHost = host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
    host.endsWith(".internal") || host.endsWith(".lan") || host.endsWith(".home") || host.endsWith(".home.arpa");
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash ||
      ipLiteral || localHost || !host.includes(".")) {
    throw new Error("Model endpoints must be public HTTPS URLs. Local, private-network, IP-literal and credential-bearing URLs are blocked.");
  }
  return parsed.toString().replace(/\/+$/, "");
}
