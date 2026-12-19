/* Supabase account sessions for public deployments; bearer-token mode for private self-hosting. */
(() => {
  const $ = id => document.getElementById(id);
  const SUPABASE_URL = "https://vemddzmdagamlvbiorvq.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_XsLp4pxDieJwV3F9M_5tpQ_hd4nXCzF";
  let client = null, session = null, mode = "token", signup = false;
  const open = () => { $("authModal").classList.remove("hidden"); $("authError").textContent = ""; };
  const close = () => $("authModal").classList.add("hidden");
  async function getToken() {
    if (mode === "token") return sessionStorage.getItem("skysource_token") || "";
    if (!client) return "";
    const { data } = await client.auth.getSession();
    session = data.session || null;
    return session?.access_token || "";
  }
  function render() {
    const signedIn = mode === "token" ? !!sessionStorage.getItem("skysource_token") : !!session;
    $("accountBtn").textContent = mode === "token" ? (signedIn ? "Private session" : "Connect") : (session?.user?.email || "Sign in");
    $("authTitle").textContent = mode === "token" ? "Connect to your private runtime" : (session ? "Signed in to SkySource" : "Your SkySource account");
    $("authEmailLabel").classList.toggle("hidden", mode === "token");
    $("authPasswordLabel").classList.toggle("hidden", mode === "token");
    $("authTokenLabel").classList.toggle("hidden", mode !== "token");
    $("authMode").classList.toggle("hidden", mode === "token" || !!session);
    $("authSubmit").classList.toggle("hidden", mode !== "token" && !!session);
    $("authSignOut").classList.toggle("hidden", !signedIn);
    $("authEmail").disabled = mode !== "supabase" || !!session;
    $("authPassword").disabled = mode !== "supabase" || !!session;
    $("authSubmit").textContent = mode === "token" ? "Connect" : (signup ? "Create account" : "Sign in");
  }
  $("accountBtn").addEventListener("click", open);
  $("authClose").addEventListener("click", close);
  $("authModal").addEventListener("click", e => { if (e.target === $("authModal")) close(); });
  $("authMode").addEventListener("click", () => {
    signup = !signup;
    $("authMode").textContent = signup ? "I already have an account" : "Create an account";
    $("authPassword").autocomplete = signup ? "new-password" : "current-password";
    $("authError").textContent = "";
    render();
  });
  $("authSubmit").addEventListener("click", async () => {
    $("authError").textContent = "";
    if (mode === "token") {
      const token = $("authToken").value.trim();
      if (token.length < 32) { $("authError").textContent = "Enter the full private access token (at least 32 characters)."; return; }
      sessionStorage.setItem("skysource_token", token);
      $("authToken").value = "";
      render(); close();
      window.dispatchEvent(new CustomEvent("skysource:session", { detail: { signedIn: true } }));
      return;
    }
    const email = $("authEmail").value.trim(), password = $("authPassword").value;
    if (!email || password.length < 8) { $("authError").textContent = "Enter a valid email and a password of at least 8 characters."; return; }
    $("authSubmit").disabled = true;
    try {
      const result = signup ? await client.auth.signUp({ email, password, options: { emailRedirectTo: location.origin } }) : await client.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      if (signup && !result.data.session) { $("authError").textContent = "Check your email for a confirmation link, then sign in."; return; }
      session = result.data.session || null; render();
      if (session) close();
    } catch (error) { $("authError").textContent = error.message || "Authentication failed."; }
    finally { $("authSubmit").disabled = false; render(); }
  });
  $("authSignOut").addEventListener("click", async () => {
    if (mode === "token") {
      sessionStorage.removeItem("skysource_token");
      render(); close();
      window.dispatchEvent(new CustomEvent("skysource:session", { detail: { signedIn: false } }));
      return;
    }
    const { error } = await client.auth.signOut();
    if (error) $("authError").textContent = error.message;
    else { session = null; render(); close(); window.dispatchEvent(new CustomEvent("skysource:session", { detail: { signedIn: false } })); }
  });
  const ready = fetch("/api/health").then(r => r.json()).then(async health => {
    mode = health.auth_mode === "supabase" ? "supabase" : "token";
    if (mode === "token") { render(); return sessionStorage.getItem("skysource_token") || null; }
    client = window.supabase?.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    if (!client) throw new Error("Account service could not load.");
    client.auth.onAuthStateChange((event, next) => {
      session = next || null; render();
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "INITIAL_SESSION") {
        window.dispatchEvent(new CustomEvent("skysource:session", { detail: { signedIn: !!session } }));
      }
    });
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    session = data.session || null; render(); return session;
  }).catch(error => { $("authError").textContent = error.message || "Could not load account settings."; return null; });
  window.SkySourceAuth = { ready, open, getToken };
})();
